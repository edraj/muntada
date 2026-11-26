import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { defaultSettings, DEFAULT_POST_TYPES, starterCategories } from '$lib/model/defaults';
import type { ForumRole, ForumSettings, PostType, Reply, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: {
		create: vi.fn(),
		patch: vi.fn(),
		upload: vi.fn(),
		query: vi.fn(),
		// reportPost's fresh read of the reported post: it is where the page says
		getEntry: vi.fn(async () => ({ shortname: 'x' })),
		payloadUrl: vi.fn(
			(rt: string, subpath: string, shortname: string, ext: string) =>
				`http://d:8383/managed/payload/${rt}/montada${subpath}/${shortname}.${ext}`
		)
	},
	notifications: {
		notifyForReply: vi.fn(async () => {}),
		notifyMentions: vi.fn(async () => {}),
		notifySideReply: vi.fn(async () => {}),
		notifyQuote: vi.fn(async () => {}),
		notifyAccepted: vi.fn(async () => {})
	},
	follows: { ensureFollowing: vi.fn(async () => {}) },
	forum: { settings: null as ForumSettings | null },
	session: {
		user: { shortname: 'alice', roles: ['montada_member'], email: null } as {
			shortname: string;
			roles: string[];
			email: string | null;
		} | null,
		role: 'member' as ForumRole,
		isModerator: false,
		access: { canModerate: (): boolean => false }
	},
	invalidate: vi.fn()
}));

vi.mock('$lib/dmart/client', () => h.client);
vi.mock('$lib/forum/notifications', () => h.notifications);
vi.mock('$lib/forum/follows', () => h.follows);
vi.mock('$lib/forum/settings', () => ({
	fetchCategories: async () => [{ key: 'general', tier: 'pub' }]
}));
vi.mock('$lib/state/forum.svelte', () => ({ forum: h.forum }));
vi.mock('$lib/state/session.svelte', () => ({ session: h.session }));
vi.mock('$lib/state/cache.svelte', () => ({ invalidate: h.invalidate }));

import {
	acceptAnswer,
	canAccept,
	canReplyTo,
	cleanFields,
	cleanPoll,
	createReply,
	createThread,
	editPost,
	editPostWithUploads,
	normalizeTags,
	softDeletePost,
	suggestUsers
} from './posting';
import { MAX_REVISIONS } from '$lib/model/revisions';
import { placeholder, pendingId } from './media';
import { reportPost } from './reports';

const general = starterCategories()[0];
const question = DEFAULT_POST_TYPES[1];

const thread = (over: Partial<Thread['body']> = {}): Thread => ({
	uuid: 'u1',
	ref: { subpath: '/c/pub/general', shortname: 'ab12' },
	shortname: 'ab12',
	tier: 'pub',
	category: 'general',
	postType: 'question',
	owner: 'alice',
	createdAt: new Date(),
	updatedAt: new Date(),
	body: {
		title: 'T',
		body: 'B',
		tags: [],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: null,
		poll: null,
		fields: {},
		...over
	}
});

const reply = (): Reply => ({
	uuid: '',
	ref: { subpath: '/c/pub/general/ab12', shortname: 'r1' },
	shortname: 'r1',
	thread: { subpath: '/c/pub/general', shortname: 'ab12' },
	owner: 'bob',
	createdAt: new Date(),
	updatedAt: new Date(),
	body: { body: 'answer', quote_of: null, parent: null, deleted: false }
});

const png = (name: string) => new File([new Uint8Array(8)], name, { type: 'image/png' });
const bodyOf = (attrs: unknown) =>
	(attrs as { payload: { body: Record<string, unknown> } }).payload.body;

beforeEach(() => {
	vi.clearAllMocks();
	h.forum.settings = defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'ocean' });
	h.session.user = { shortname: 'alice', roles: ['montada_member'], email: null };
	h.client.create.mockImplementation(async (_rt: string, subpath: string) => ({
		resource_type: 'content',
		subpath,
		shortname: 'new1',
		attributes: {}
	}));
	h.client.patch.mockResolvedValue(undefined);
});

describe('normalizeTags', () => {
	it('applies the tag rule, drops what is left empty or reserved, and dedupes', () => {
		expect(normalizeTags(['C++', 'web dev', 'null', 'برمجة', 'web-dev'])).toEqual([
			'c',
			'web-dev',
			'برمجة'
		]);
	});

	it('keeps at most five', () => {
		expect(normalizeTags(['a', 'b', 'c', 'd', 'e', 'f'])).toEqual(['a', 'b', 'c', 'd', 'e']);
	});
});

describe('editPost', () => {
	const NOW = '2026-11-17T08:30:00.000Z';
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date(NOW));
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('issues exactly one patch whose body is the changed keys plus edited_at, never pinned or locked', async () => {
		await editPost(thread(), { title: 'x' });
		expect(h.client.patch).toHaveBeenCalledTimes(1);
		const [rt, subpath, shortname, attrs] = h.client.patch.mock.calls[0];
		expect([rt, subpath, shortname]).toEqual(['content', '/c/pub/general', 'ab12']);
		expect(bodyOf(attrs)).toEqual({
			title: 'x',
			edited_at: NOW,
			revisions: [{ at: NOW, title: 'T', body: 'B' }]
		});
		expect(JSON.stringify(attrs)).not.toMatch(/pinned|locked/);
	});

	it('drops unchanged and non-editable keys (even pinned/locked smuggled in at runtime)', async () => {
		const sneaky = { title: 'T', body: 'new', pinned: true, locked: true } as never;
		await editPost(thread(), sneaky);
		expect(bodyOf(h.client.patch.mock.calls[0][3])).toEqual({
			body: 'new',
			edited_at: NOW,
			revisions: [{ at: NOW, title: 'T', body: 'B' }]
		});

		h.client.patch.mockClear();
		await editPost(thread(), { title: 'T' });
		expect(h.client.patch).not.toHaveBeenCalled();
	});

	it('normalises edited tags, and sends nothing when they match the stored ones', async () => {
		await editPost(thread(), { tags: ['A B'] });
		expect(bodyOf(h.client.patch.mock.calls[0][3]).tags).toEqual(['a-b']);

		h.client.patch.mockClear();
		await editPost(thread({ tags: ['a-b'] }), { tags: ['A B'] });
		expect(h.client.patch).not.toHaveBeenCalled();
	});

	it('patches a reply with its body only', async () => {
		await editPost(reply(), { body: 'better' });
		const [, subpath, shortname, attrs] = h.client.patch.mock.calls[0];
		expect([subpath, shortname]).toEqual(['/c/pub/general/ab12', 'r1']);
		expect(attrs).toEqual({
			payload: {
				content_type: 'json',
				body: { body: 'better', edited_at: NOW, revisions: [{ at: NOW, body: 'answer' }] }
			}
		});
	});

	describe('keeps the version an edit of the title or text replaces', () => {
		const EARLIER = '2026-11-10T09:00:00.000Z';
		const kept = (n: number) =>
			Array.from({ length: n }, (_, i) => ({
				at: `2026-11-0${(i % 9) + 1}T00:00:00.000Z`,
				title: `T${i}`,
				body: `B${i}`
			}));
		const sent = () => bodyOf(h.client.patch.mock.calls[0][3]).revisions;

		it('appends it to the kept ones, dated by the last edit', async () => {
			await editPost(thread({ edited_at: EARLIER, revisions: kept(2) }), { body: 'new' });
			expect(sent()).toEqual([...kept(2), { at: EARLIER, title: 'T', body: 'B' }]);
		});

		it('dates a never-edited post by its creation, and one with a broken edited_at too', async () => {
			const t = thread({ edited_at: 'yesterday' });
			t.createdAt = new Date(EARLIER);
			await editPost(t, { title: 'New' });
			expect(sent()).toEqual([{ at: EARLIER, title: 'T', body: 'B' }]);
		});

		it(`keeps the newest ${MAX_REVISIONS}, dropping the oldest`, async () => {
			await editPost(thread({ edited_at: EARLIER, revisions: kept(MAX_REVISIONS) }), {
				body: 'new'
			});
			expect(sent()).toEqual([
				...kept(MAX_REVISIONS).slice(1),
				{ at: EARLIER, title: 'T', body: 'B' }
			]);
		});

		it('writes back only the well-formed kept versions', async () => {
			const junk = [null, 'x', { at: 'soon', body: 'b' }, { at: EARLIER, body: 7 }];
			const good = { at: EARLIER, title: 'Old', body: 'old' };
			await editPost(thread({ revisions: [...junk, good] as never }), { body: 'new' });
			expect(sent()).toEqual([good, { at: NOW, title: 'T', body: 'B' }]);
		});

		it('a tags, fields or poll edit keeps no version', async () => {
			await editPost(thread({ revisions: kept(1) }), { tags: ['a'], fields: { x: 1 } });
			const body = bodyOf(h.client.patch.mock.calls[0][3]);
			expect(Object.keys(body).sort()).toEqual(['edited_at', 'fields', 'tags']);
		});
	});
});

// A member's own update is allowed only with schema `reply` sent or none (member_own), so a
// thread's patch must not send its `thread_*` schema. dmart keeps the
// stored schema on a patch without one and validates the merged entry against it: every member
// patch sends exactly content_type and body.
describe('member patches send the body only, never a schema', () => {
	const shapes = () =>
		h.client.patch.mock.calls.map(([, , , a]) => {
			const attrs = a as { payload: Record<string, unknown> };
			return [
				Object.keys(attrs).sort(),
				Object.keys(attrs.payload).sort(),
				attrs.payload.content_type
			];
		});
	const BODY_ONLY = [['payload'], ['body', 'content_type'], 'json'];

	it('editPost, of a thread and of a reply', async () => {
		await editPost(thread(), { title: 'x' });
		await editPost(reply(), { body: 'better' });
		expect(shapes()).toEqual([BODY_ONLY, BODY_ONLY]);
	});

	it('softDeletePost, of a thread and of a reply', async () => {
		await softDeletePost(thread());
		await softDeletePost(reply());
		expect(shapes()).toEqual([BODY_ONLY, BODY_ONLY]);
	});

	it('acceptAnswer and unaccepting', async () => {
		await acceptAnswer(thread(), reply());
		await acceptAnswer(thread({ accepted_reply: 'r1' }), null);
		expect(shapes()).toEqual([BODY_ONLY, BODY_ONLY]);
	});

	it('the patch linking the images of a new thread and of a new reply', async () => {
		const media = { resource_type: 'media', shortname: 'm1', subpath: '' };
		h.client.upload.mockResolvedValueOnce(media).mockResolvedValueOnce(media);
		const md = `look ${placeholder(pendingId(0), 'a.png')}`;
		await createThread(
			{
				category: general,
				postType: question,
				title: 'T',
				body: md,
				tags: [],
				fields: {},
				poll: null
			},
			[png('a.png')]
		);
		await createReply(thread(), { body: md, quoteOf: null }, [png('a.png')]);
		expect(shapes()).toEqual([BODY_ONLY, BODY_ONLY]);
	});
});

describe('editPostWithUploads', () => {
	it('uploads to the post, drops failed placeholders to alt text, and stamps edited_at', async () => {
		h.client.upload
			.mockResolvedValueOnce({ resource_type: 'media', shortname: 'm1', subpath: '' })
			.mockRejectedValueOnce(new Error('boom'));
		const md = `x ${placeholder(pendingId(0), 'a.png')} y ${placeholder(pendingId(1), 'b.png')}`;
		const failed = await editPostWithUploads(reply(), { body: md }, [png('a.png'), png('b.png')]);
		expect(failed).toEqual(['b.png']);
		expect(h.client.upload.mock.calls[0].slice(0, 3)).toEqual([
			'media',
			'/c/pub/general/ab12/r1',
			'auto'
		]);
		expect(h.client.patch).toHaveBeenCalledTimes(1);
		const body = bodyOf(h.client.patch.mock.calls[0][3]);
		expect(Object.keys(body).sort()).toEqual(['body', 'edited_at', 'revisions']);
		expect(body.body).toContain('/m1.png)');
		expect(body.body).not.toContain('pending:');
		expect(body.body).toMatch(/y b$/);
		expect(body.edited_at).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
	});
});

describe('softDeletePost', () => {
	it('patches {deleted:true, body:"", revisions:null, previews:null}: versions and link previews go with the text', async () => {
		await softDeletePost(thread({ revisions: [{ at: '2026-11-10T09:00:00.000Z', body: 'old' }] }));
		expect(h.client.patch).toHaveBeenCalledTimes(1);
		expect(bodyOf(h.client.patch.mock.calls[0][3])).toEqual({
			deleted: true,
			body: '',
			revisions: null,
			previews: null
		});
		expect(JSON.stringify(h.client.patch.mock.calls[0][3])).not.toContain('edited_at');
		expect(h.client.create).not.toHaveBeenCalled();
	});
});

describe('createThread', () => {
	const input = (pt: PostType = question) => ({
		category: general,
		postType: pt,
		title: '  Hello  ',
		body: 'hi @bob',
		tags: ['Svelte', ' svelte ', ''],
		fields: {},
		poll: null
	});

	it('creates "auto" under the category with schema thread_<type>, fields, and no pinned/locked', async () => {
		const { post, failedUploads } = await createThread(input());
		expect(h.client.create).toHaveBeenCalledTimes(1);
		const [rt, subpath, shortname, attrs] = h.client.create.mock.calls[0];
		expect([rt, subpath, shortname]).toEqual(['content', '/c/pub/general', 'auto']);
		expect(attrs).toMatchObject({ payload: { schema_shortname: 'thread_question' } });
		const body = bodyOf(attrs);
		expect(body).not.toHaveProperty('pinned');
		expect(body).not.toHaveProperty('locked');
		expect(body.fields).toEqual({});
		expect(body.title).toBe('Hello');
		expect(body.tags).toEqual(['svelte']);
		expect(post.ref).toEqual({ subpath: '/c/pub/general', shortname: 'new1' });
		expect(post.owner).toBe('alice');
		expect(failedUploads).toEqual([]);
		expect(h.client.patch).not.toHaveBeenCalled();
		expect(h.notifications.notifyMentions).toHaveBeenCalledTimes(1);
		expect(h.notifications.notifyForReply).not.toHaveBeenCalled();
	});

	it('follows the new thread for its author, and a failing follow never fails the post', async () => {
		const { post } = await createThread(input());
		expect(h.follows.ensureFollowing).toHaveBeenCalledWith('alice', post);
		h.follows.ensureFollowing.mockRejectedValueOnce(new Error('nope'));
		await expect(createThread(input())).resolves.toMatchObject({ post: { shortname: 'new1' } });
	});

	it('when the upload of file 2 of 2 throws, the post still exists and names the failed file', async () => {
		h.client.upload
			.mockResolvedValueOnce({ resource_type: 'media', shortname: 'm1', subpath: '' })
			.mockRejectedValueOnce(new Error('boom'));
		const md = `one ${placeholder(pendingId(0), 'a.png')} two ${placeholder(pendingId(1), 'b.png')}`;
		const res = await createThread({ ...input(), body: md }, [png('a.png'), png('b.png')]);

		expect(res.failedUploads).toEqual(['b.png']);
		expect(res.post.shortname).toBe('new1');
		expect(h.client.create).toHaveBeenCalledTimes(1);
		// The entry is created text-only: placeholders never reach dmart.
		expect(bodyOf(h.client.create.mock.calls[0][3]).body).toBe('one a two b');
		// Uploaded as media attachments on the new post.
		expect(h.client.upload.mock.calls[0].slice(0, 3)).toEqual([
			'media',
			'/c/pub/general/new1',
			'auto'
		]);
		// One patch, of the body only: file 1's URL kept, file 2's placeholder dropped.
		expect(h.client.patch).toHaveBeenCalledTimes(1);
		const body = bodyOf(h.client.patch.mock.calls[0][3]);
		expect(Object.keys(body)).toEqual(['body']);
		expect(body.body).toContain(
			'(http://d:8383/managed/payload/media/montada/c/pub/general/new1/m1.png)'
		);
		expect(body.body).not.toContain('pending:');
		expect(body.body).toMatch(/two b$/);
		expect(res.post.body.body).toBe(body.body);
	});

	it('when the body patch fails after an upload, the stored text-only post stands and the file is named', async () => {
		h.client.upload.mockResolvedValueOnce({ resource_type: 'media', shortname: 'm1', subpath: '' });
		h.client.patch.mockRejectedValueOnce(new Error('offline'));
		const md = `look ${placeholder(pendingId(0), 'a.png')}`;
		const res = await createThread({ ...input(), body: md }, [png('a.png')]);

		const created = bodyOf(h.client.create.mock.calls[0][3]).body as string;
		expect(created).not.toContain('pending:');
		expect(created).toBe('look a');
		expect(h.client.patch).toHaveBeenCalledTimes(1);
		expect(res.failedUploads).toEqual(['a.png']);
		expect(res.post.body.body).toBe(created);
	});

	it('refreshes the lists after the images are linked, not before the uploads', async () => {
		const order: string[] = [];
		h.invalidate.mockImplementation((p: string) => order.push(`invalidate ${p}`));
		h.client.upload.mockImplementationOnce(async () => {
			order.push('upload');
			return { resource_type: 'media', shortname: 'm1', subpath: '' };
		});
		h.client.patch.mockImplementationOnce(async () => void order.push('patch'));
		const md = `look ${placeholder(pendingId(0), 'a.png')}`;
		await createThread({ ...input(), body: md }, [png('a.png')]);
		expect(order[0]).toBe('upload');
		expect(order.slice(1)).toContain('patch');
		expect(order.filter((x) => x.startsWith('invalidate'))).not.toHaveLength(0);
		for (const x of order.filter((x) => x.startsWith('invalidate')))
			expect(x).toBe('invalidate /c/pub/general');
	});

	it('refreshes the lists once for a thread without images', async () => {
		await createThread(input());
		expect(h.invalidate).toHaveBeenCalledTimes(1);
		expect(h.invalidate).toHaveBeenCalledWith('/c/pub/general');
	});

	it('creates without a patch when the body has no images', async () => {
		await createThread(input(), [png('unused.png')]);
		expect(h.client.upload).not.toHaveBeenCalled();
		expect(h.client.patch).not.toHaveBeenCalled();
	});

	it('sends poll: null when polls are off, still without pinned/locked', async () => {
		h.forum.settings!.features.polls = false;
		const poll = { question: 'Q', options: [], multiple: false, closes_at: null };
		await createThread({ ...input(DEFAULT_POST_TYPES[2]), poll });
		const body = bodyOf(h.client.create.mock.calls[0][3]);
		expect(body.poll).toBeNull();
		expect(JSON.stringify(body)).not.toMatch(/pinned|locked/);
	});
});

describe('createReply with a parent', () => {
	it('createReply with a parent sends reply to the thread owner and side_reply to the conversation', async () => {
		const t = thread();
		const { post } = await createReply(t, { body: 'x', quoteOf: null, parent: 'host1' });
		expect(bodyOf(h.client.create.mock.calls[0][3]).parent).toBe('host1');
		expect(h.notifications.notifyForReply).toHaveBeenCalledWith(t, post);
		expect(h.notifications.notifySideReply).toHaveBeenCalledWith(t, post);
	});
	it('a top-level reply sends no side_reply', async () => {
		await createReply(thread(), { body: 'x', quoteOf: null });
		expect(h.notifications.notifySideReply).not.toHaveBeenCalled();
	});
});

describe('createReply and quotes', () => {
	it('a reply that quotes another post tells notifyQuote', async () => {
		const t = thread();
		const { post } = await createReply(t, { body: '> x\n\ny', quoteOf: 'r0' });
		expect(h.notifications.notifyQuote).toHaveBeenCalledWith(t, post);
	});
	it('a reply without a quote does not', async () => {
		await createReply(thread(), { body: 'x', quoteOf: null });
		expect(h.notifications.notifyQuote).not.toHaveBeenCalled();
	});
});

describe('canAccept', () => {
	const side = (): Reply => ({ ...reply(), body: { ...reply().body, parent: 'host1' } });
	it('canAccept: the thread author on a Q&A thread, top-level replies only', () => {
		expect(canAccept(thread(), reply(), 'alice')).toBe(true);
		expect(canAccept(thread(), side(), 'alice')).toBe(false);
		expect(canAccept(thread(), reply(), 'bob')).toBe(false);
		expect(canAccept(thread(), reply(), null)).toBe(false);
		expect(canAccept(thread({ deleted: true }), reply(), 'alice')).toBe(false);
		expect(
			canAccept(thread(), { ...reply(), body: { ...reply().body, deleted: true } }, 'alice')
		).toBe(false);
	});
});

describe('createReply', () => {
	it('creates a reply entry under the thread and notifies the owner and mentions once each', async () => {
		h.session.user = { shortname: 'bob', roles: ['montada_member'], email: null };
		const { post } = await createReply(thread(), { body: 'thanks @alice', quoteOf: null });
		const [rt, subpath, shortname, attrs] = h.client.create.mock.calls[0];
		expect([rt, subpath, shortname]).toEqual(['content', '/c/pub/general/ab12', 'auto']);
		expect(attrs).toMatchObject({
			payload: { schema_shortname: 'reply', body: { body: 'thanks @alice', quote_of: null } }
		});
		expect(post.thread).toEqual({ subpath: '/c/pub/general', shortname: 'ab12' });
		expect(h.notifications.notifyForReply).toHaveBeenCalledTimes(1);
		expect(h.notifications.notifyForReply).toHaveBeenCalledWith(
			expect.objectContaining({ shortname: 'ab12' }),
			post
		);
		expect(h.notifications.notifyMentions).toHaveBeenCalledTimes(1);
		expect(h.notifications.notifyMentions).toHaveBeenCalledWith(post, 'thanks @alice');
	});

	it('creates the reply text-only and links the uploaded image in the follow-up patch (no edited_at)', async () => {
		h.client.upload.mockResolvedValueOnce({ resource_type: 'media', shortname: 'm1', subpath: '' });
		const md = `see ${placeholder(pendingId(0), 'shot.png')}`;
		const { post, failedUploads } = await createReply(thread(), { body: md, quoteOf: null }, [
			png('shot.png')
		]);
		expect(bodyOf(h.client.create.mock.calls[0][3]).body).toBe('see shot');
		expect(failedUploads).toEqual([]);
		const patched = bodyOf(h.client.patch.mock.calls[0][3]);
		expect(patched).toEqual({ body: expect.stringContaining('/new1/m1.png)') });
		expect(post.body.body).toBe(patched.body);
		expect(h.notifications.notifyMentions).toHaveBeenCalledWith(post, patched.body);
	});

	it('refreshes the thread after its images are linked, not before the uploads', async () => {
		const order: string[] = [];
		h.invalidate.mockImplementation((p: string) => order.push(`invalidate ${p}`));
		h.client.upload.mockImplementationOnce(async () => {
			order.push('upload');
			return { resource_type: 'media', shortname: 'm1', subpath: '' };
		});
		const md = `see ${placeholder(pendingId(0), 'shot.png')}`;
		await createReply(thread(), { body: md, quoteOf: null }, [png('shot.png')]);
		expect(order[0]).toBe('upload');
		expect(order.length).toBeGreaterThan(1);
		for (const x of order.slice(1)) expect(x).toBe('invalidate /c/pub/general/ab12');
	});

	it('refreshes the thread once for a reply without images', async () => {
		await createReply(thread(), { body: 'x', quoteOf: null });
		expect(h.invalidate).toHaveBeenCalledTimes(1);
		expect(h.invalidate).toHaveBeenCalledWith('/c/pub/general/ab12');
	});

	it('follows the thread for its author, after the post exists', async () => {
		const t = thread();
		const { post } = await createReply(t, { body: 'x', quoteOf: null });
		expect(h.follows.ensureFollowing).toHaveBeenCalledWith('alice', t);
		expect(post.shortname).toBe('new1');
	});

	it('follows while the notifications are still being sent (not after them)', async () => {
		let release!: () => void;
		h.notifications.notifyForReply.mockImplementationOnce(
			() => new Promise<void>((r) => (release = r))
		);
		const t = thread();
		const done = createReply(t, { body: 'x', quoteOf: null });
		await vi.waitFor(() => expect(h.follows.ensureFollowing).toHaveBeenCalledWith('alice', t));
		release();
		expect((await done).post.shortname).toBe('new1');
	});

	it('still resolves when auto-follow fails (the reply exists)', async () => {
		h.follows.ensureFollowing.mockRejectedValueOnce(new Error('nope'));
		const { post } = await createReply(thread(), { body: 'x', quoteOf: null });
		expect(post.shortname).toBe('new1');
	});

	it('still resolves when a notification fails (the reply exists)', async () => {
		h.notifications.notifyForReply.mockRejectedValueOnce(new Error('nope'));
		const { post } = await createReply(thread(), { body: 'x', quoteOf: null });
		expect(post.shortname).toBe('new1');
	});

	it('refuses a locked thread for members without a network call', async () => {
		await expect(
			createReply(thread({ locked: true }), { body: 'x', quoteOf: null })
		).rejects.toThrow();
		expect(h.client.create).not.toHaveBeenCalled();
	});
});

describe('canReplyTo', () => {
	it('a moderator of the category replies under a locked thread; others cannot', () => {
		expect(canReplyTo(thread({ locked: true }), true)).toBe(true);
		expect(canReplyTo(thread({ locked: true }), false)).toBe(false);
		expect(canReplyTo(thread(), false)).toBe(true);
		expect(canReplyTo(thread({ deleted: true }), false)).toBe(false);
		expect(canReplyTo(thread({ deleted: true }), true)).toBe(true);
	});
});

describe('acceptAnswer', () => {
	it('patches accepted_reply and notifies the reply author', async () => {
		const r = reply();
		await acceptAnswer(thread(), r);
		expect(bodyOf(h.client.patch.mock.calls[0][3])).toEqual({ accepted_reply: 'r1' });
		expect(h.notifications.notifyAccepted).toHaveBeenCalledWith(expect.anything(), r);
	});

	it('unaccepts with accepted_reply: null and no notification', async () => {
		await acceptAnswer(thread({ accepted_reply: 'r1' }), null);
		expect(bodyOf(h.client.patch.mock.calls[0][3])).toEqual({ accepted_reply: null });
		expect(h.notifications.notifyAccepted).not.toHaveBeenCalled();
	});
});

describe('reportPost', () => {
	it('files an open report at /reports pointing at the post', async () => {
		await reportPost(reply(), 'spam', ' buy now ');
		const [rt, subpath, shortname, attrs] = h.client.create.mock.calls[0];
		expect([rt, subpath, shortname]).toEqual(['content', '/reports', 'auto']);
		expect(attrs).toMatchObject({
			payload: {
				schema_shortname: 'report',
				body: {
					target: { subpath: '/c/pub/general/ab12', shortname: 'r1' },
					reason: 'spam',
					note: 'buy now',
					category: 'general',
					private: false,
					status: 'open'
				}
			}
		});
	});
});

// dmart refuses a member move by restricting a top-level `tags` key on every member create
// grant, and a member ACL by restricting `acl` (permissions.ts, spec §19): a member create that
// sent either key would itself be refused. Exact keys, so a refactor that adds one (e.g. moving
// thread tags to dmart's own `tags`) fails here rather than breaking posting in production.
describe('member creates send exactly is_active + payload (no top-level tags or acl)', () => {
	const keysOf = (o: unknown) => Object.keys(o as object).sort();
	const payloadOf = (attrs: unknown) => (attrs as { payload: object }).payload;

	it('createThread, even with tags (they live in payload.body.tags)', async () => {
		await createThread({
			category: general,
			postType: question,
			title: 'T',
			body: 'B',
			tags: ['svelte', 'dmart'],
			fields: {},
			poll: null
		});
		const attrs = h.client.create.mock.calls[0][3];
		expect(keysOf(attrs)).toEqual(['is_active', 'payload']);
		expect(keysOf(payloadOf(attrs))).toEqual(['body', 'content_type', 'schema_shortname']);
		expect(bodyOf(attrs).tags).toEqual(['svelte', 'dmart']);
	});

	it('createReply stores parent: null for a main reply and the host for a side reply', async () => {
		// $lib/forum/notifications is mocked above, so only the reply write reaches the client
		await createReply(thread(), { body: 'hi', quoteOf: null });
		await createReply(thread(), { body: 'hi', quoteOf: null, parent: 'r1' });
		expect(
			h.client.create.mock.calls.map(
				([, , , a]) => (a as { payload: { body: { parent: unknown } } }).payload.body.parent
			)
		).toEqual([null, 'r1']);
	});

	it('createReply refuses a parent that is not a shortname, before writing', async () => {
		await expect(
			createReply(thread(), { body: 'hi', quoteOf: null, parent: 'a b' })
		).rejects.toThrow('Not a reply of this thread');
		expect(h.client.create).not.toHaveBeenCalled();
	});

	it('createReply', async () => {
		await createReply(thread(), { body: 'x', quoteOf: 'r0' });
		const attrs = h.client.create.mock.calls[0][3];
		expect(keysOf(attrs)).toEqual(['is_active', 'payload']);
		expect(keysOf(payloadOf(attrs))).toEqual(['body', 'content_type', 'schema_shortname']);
		expect(keysOf(bodyOf(attrs))).toEqual(['body', 'deleted', 'parent', 'quote_of']);
	});

	it('reportPost', async () => {
		await reportPost(thread(), 'abuse', 'note');
		const attrs = h.client.create.mock.calls[0][3];
		expect(keysOf(attrs)).toEqual(['is_active', 'payload']);
		expect(keysOf(payloadOf(attrs))).toEqual(['body', 'content_type', 'schema_shortname']);
	});
});

describe('cleanFields', () => {
	it('coerces values to the field types, drops empties and reports bad or missing ones', () => {
		const fields: PostType['fields'] = [
			{ key: 'n', label: { en: 'N' }, type: 'number', required: true },
			{ key: 'u', label: { en: 'U' }, type: 'url', required: false },
			{ key: 'b', label: { en: 'B' }, type: 'boolean', required: false },
			{ key: 't', label: { en: 'T' }, type: 'text', required: false },
			{
				key: 's',
				label: { en: 'S' },
				type: 'select',
				required: true,
				options: [{ value: 'a', label: { en: 'A' } }]
			}
		];
		const ok = cleanFields(fields, { n: '42', u: 'https://x.io', b: true, t: '  ', s: 'a' });
		expect(ok).toEqual({ values: { n: 42, u: 'https://x.io', b: true, s: 'a' }, errors: {} });
		const bad = cleanFields(fields, { n: '', u: 'javascript:alert(1)', s: 'zzz' });
		expect(Object.keys(bad.errors).sort()).toEqual(['n', 's', 'u']);
	});
});

describe('suggestUsers', () => {
	it('searches /profiles by username prefix or display name, minus yourself', async () => {
		const rec = (u: string) => ({
			resource_type: 'content',
			subpath: `profiles/${u}`,
			shortname: 'profile',
			attributes: { payload: { body: { displayname: u.toUpperCase() } } }
		});
		h.client.query.mockResolvedValue({ records: [rec('alice'), rec('alina')], total: 2 });
		const out = await suggestUsers('al"i*');
		const q = h.client.query.mock.calls[0][0];
		expect(q).toMatchObject({ subpath: '/profiles', filter_schema_names: ['profile'] });
		expect(q.search).toBe(
			'(@owner_shortname:ali* or @payload.body.displayname:*ali*) -@is_active:false'
		);
		expect(out.map((p) => p.shortname)).toEqual(['alina']);
	});
});

describe('cleanPoll', () => {
	const now = new Date('2026-11-17T10:00:00Z');
	it('trims, drops empty options and stores closes_at as UTC ISO', () => {
		const { poll, errors } = cleanPoll(
			{
				question: ' Pick ',
				options: [
					{ key: 'o1', label: ' A ' },
					{ key: 'o2', label: '' },
					{ key: 'o3', label: 'B' }
				],
				multiple: true,
				closes_at: '2026-11-18T10:00:00Z'
			},
			now
		);
		expect(errors).toEqual({});
		expect(poll).toEqual({
			question: 'Pick',
			options: [
				{ key: 'o1', label: 'A' },
				{ key: 'o3', label: 'B' }
			],
			multiple: true,
			closes_at: '2026-11-18T10:00:00.000Z'
		});
	});

	it('needs a question, two options and a future closing time', () => {
		const { errors } = cleanPoll(
			{
				question: ' ',
				options: [{ key: 'o1', label: 'A' }],
				multiple: false,
				closes_at: '2026-11-17T09:00:00Z'
			},
			now
		);
		expect(errors).toEqual({ question: 'required', options: 'count', closes_at: 'past' });
	});
});

describe('the approval queue (feature 8)', () => {
	vi.mock('$lib/config', () => ({ getConfig: () => ({ dmartUrl: 'http://d', space: 'montada' }) }));
	const general = starterCategories().find((c) => c.key === 'general')!;
	const input = {
		category: general,
		postType: DEFAULT_POST_TYPES[0],
		title: 'Waiting',
		body: 'hi @bob',
		tags: [],
		fields: {},
		poll: null
	};
	const queueOn = () => {
		h.forum.settings!.features.review_new = true;
		(h.session as unknown as { access: unknown }).access = {
			canModerate: () => false,
			level: () => null
		};
	};
	afterEach(() => {
		(h.session as unknown as { access: unknown }).access = { canModerate: () => false };
	});

	it('with the queue off, a member’s thread goes to its category, as before', async () => {
		const res = await createThread(input);
		expect(h.client.create.mock.calls[0][1]).toBe('/c/pub/general');
		expect(res.waiting).toBeUndefined();
	});

	it('with it on, a newcomer’s thread waits in its folder, tells nobody and is not followed', async () => {
		queueOn();
		const res = await createThread(input);
		expect(h.client.create.mock.calls[0][1]).toBe('/pending/alice/general');
		expect(res.waiting).toBe(true);
		expect(h.notifications.notifyMentions).not.toHaveBeenCalled();
		expect(h.follows.ensureFollowing).not.toHaveBeenCalled();
	});

	it('a waiting reply goes under the thread in the folder and notifies no one', async () => {
		queueOn();
		const t = thread();
		const res = await createReply(t, { body: 'hello @bob', quoteOf: null });
		expect(h.client.create.mock.calls[0][1]).toBe(`/pending/alice/${t.category}/${t.shortname}`);
		expect(res.waiting).toBe(true);
		for (const f of Object.values(h.notifications)) expect(f).not.toHaveBeenCalled();
	});

	it('a trusted member posts directly with the queue on', async () => {
		queueOn();
		h.session.user = {
			shortname: 'alice',
			roles: ['montada_member', 'montada_trusted'],
			email: null
		};
		await createThread(input);
		expect(h.client.create.mock.calls[0][1]).toBe('/c/pub/general');
	});
});
