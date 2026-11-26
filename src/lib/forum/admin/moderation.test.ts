import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Category, Reply, Report, Thread } from '$lib/model/types';

const h = vi.hoisted(() => {
	class DmartError extends Error {
		code: number;
		type: string;
		status: number | null;
		constructor(message: string, code = 0, type = 'unknown', status: number | null = null) {
			super(message);
			this.code = code;
			this.type = type;
			this.status = status;
		}
	}
	return {
		DmartError,
		query: vi.fn(),
		getEntry: vi.fn(),
		update: vi.fn(),
		patch: vi.fn(),
		remove: vi.fn(),
		deleteThreadTree: vi.fn(),
		moveThreadTree: vi.fn(),
		notifyModeration: vi.fn(),
		logAction: vi.fn(),
		invalidate: vi.fn(),
		session: {
			user: { shortname: 'mod1', roles: ['montada_moderator'], email: null },
			access: { canModerate: (() => true) as (c: { key: string }) => boolean }
		}
	};
});

vi.mock('$lib/dmart/client', () => ({
	DmartError: h.DmartError,
	query: h.query,
	getEntry: h.getEntry,
	update: h.update,
	patch: h.patch,
	remove: h.remove
}));
vi.mock('$lib/dmart/tree', () => ({
	deleteThreadTree: h.deleteThreadTree,
	moveThreadTree: h.moveThreadTree
}));
vi.mock('$lib/forum/notifications', () => ({ notifyModeration: h.notifyModeration }));
vi.mock('$lib/forum/modlog', async (orig) => ({
	...(await orig<typeof import('$lib/forum/modlog')>()),
	logAction: h.logAction
}));
vi.mock('$lib/state/cache.svelte', () => ({ invalidate: h.invalidate }));
vi.mock('$lib/state/session.svelte', () => ({ session: h.session }));

import {
	canMoveTo,
	hardDelete,
	isAboutThread,
	categoryReports,
	reportsAbout,
	rerouteReports,
	listReports,
	loadReportTarget,
	moveThread,
	releaseSideReplies,
	resolveReport,
	setLocked,
	setPinned
} from './moderation';

const thread = (over: Partial<Thread> = {}): Thread => ({
	uuid: 'u1',
	ref: { subpath: '/c/pub/general', shortname: 't1' },
	shortname: 't1',
	tier: 'pub',
	category: 'general',
	postType: 'discussion',
	owner: 'alice',
	createdAt: new Date(2026, 10, 1),
	updatedAt: new Date(2026, 10, 1),
	body: {
		title: 'Hello',
		body: 'Hi',
		tags: [],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: null,
		poll: null,
		fields: {}
	},
	...over
});

const reply = (): Reply => ({
	uuid: '',
	ref: { subpath: '/c/pub/general/t1', shortname: 'r1' },
	shortname: 'r1',
	thread: { subpath: '/c/pub/general', shortname: 't1' },
	owner: 'bob',
	createdAt: new Date(2026, 10, 2),
	updatedAt: new Date(2026, 10, 2),
	body: { body: 'spam', quote_of: null, parent: null, deleted: false }
});

const category = (over: Partial<Category> = {}): Category => ({
	key: 'qa',
	name: { en: 'Q&A' },
	description: {},
	icon: '',
	color: '',
	order: 2,
	parent: null,
	post_types: [],
	tier: 'pub',
	...over
});

/** The thread entry as dmart stores it, including a key the mapper does not know. */
const storedBody = {
	title: 'Hello (edited)',
	body: 'Hi',
	tags: ['x'],
	deleted: false,
	accepted_reply: null,
	poll: null,
	fields: { version: '1.2' },
	extra_key: 'kept'
};
/**
 * What a staff update sends: the stored body without its nulls. dmart's update merges bodies
 * and drops a key sent as null, so sending them would only delete keys implicitly.
 */
const sentBody = Object.fromEntries(
	Object.entries(storedBody).filter(([k]) => k !== 'accepted_reply' && k !== 'poll')
);

beforeEach(() => {
	vi.clearAllMocks();
	h.getEntry.mockResolvedValue({
		shortname: 't1',
		subpath: 'c/pub/general',
		is_active: true,
		payload: { content_type: 'json', schema_shortname: 'thread_discussion', body: storedBody }
	});
	h.update.mockResolvedValue(undefined);
	h.remove.mockResolvedValue(undefined);
	h.deleteThreadTree.mockResolvedValue(undefined);
	h.moveThreadTree.mockResolvedValue(undefined);
	h.notifyModeration.mockResolvedValue(undefined);
	h.query.mockResolvedValue({ records: [], total: 0 });
});

describe('hardDelete', () => {
	it("thread: calls deleteThreadTree with the thread's ThreadLoc, then notifyModeration('deleted')", async () => {
		const t = thread();
		await hardDelete(t);
		expect(h.deleteThreadTree).toHaveBeenCalledWith({
			tier: 'pub',
			category: 'general',
			thread: 't1'
		});
		expect(h.notifyModeration).toHaveBeenCalledWith(t, 'deleted', 'mod1');
		expect(h.deleteThreadTree.mock.invocationCallOrder[0]).toBeLessThan(
			h.notifyModeration.mock.invocationCallOrder[0]
		);
		expect(h.remove).not.toHaveBeenCalled();
		expect(h.patch).not.toHaveBeenCalled();
	});

	it('reply: removes that one entry, then notifies', async () => {
		const r = reply();
		await hardDelete(r);
		// a staff delete goes through a lock the author may hold on their reply (review A-C1)
		expect(h.remove).toHaveBeenCalledWith('content', '/c/pub/general/t1', 'r1', { force: true });
		expect(h.deleteThreadTree).not.toHaveBeenCalled();
		expect(h.notifyModeration).toHaveBeenCalledWith(r, 'deleted', 'mod1');
	});

	it('does not notify when the delete fails', async () => {
		h.deleteThreadTree.mockRejectedValue(new h.DmartError('no delete access'));
		await expect(hardDelete(thread())).rejects.toThrow('no delete access');
		expect(h.notifyModeration).not.toHaveBeenCalled();
	});

	it('a failed notification does not fail the delete', async () => {
		h.notifyModeration.mockRejectedValue(new Error('inbox down'));
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await expect(hardDelete(thread())).resolves.toBeUndefined();
		warn.mockRestore();
	});
});

/** A side reply of r1 as a query with `retrieve_json_payload` returns it (a stored null too). */
const side = (shortname: string, parent = 'r1', active = true) => ({
	resource_type: 'content',
	shortname,
	subpath: '/c/pub/general/t1',
	attributes: {
		is_active: active,
		owner_shortname: 'carol',
		payload: {
			content_type: 'json',
			schema_shortname: 'reply',
			body: { body: 'x', quote_of: null, deleted: false, parent }
		}
	}
});
const sentBodies = () => h.update.mock.calls.map(([, , sn, a, o]) => [sn, a.payload.body, o]);

describe('releaseSideReplies', () => {
	it('hardDelete of a reply releases its side replies before removing it', async () => {
		h.query
			.mockResolvedValueOnce({ records: [side('s1'), side('s2')], total: 2 })
			.mockResolvedValueOnce({ records: [], total: 0 });
		await hardDelete(reply());
		expect(h.query.mock.calls[0][0]).toMatchObject({
			subpath: '/c/pub/general/t1',
			exact_subpath: true,
			filter_types: ['content'],
			filter_schema_names: ['reply'],
			search: '@payload.body.parent:r1',
			retrieve_json_payload: true,
			limit: 100
		});
		expect(sentBodies()).toEqual([
			['s1', { body: 'x', deleted: false, parent: null }, { force: true }],
			['s2', { body: 'x', deleted: false, parent: null }, { force: true }]
		]);
		expect(h.update.mock.calls[0].slice(0, 2)).toEqual(['content', '/c/pub/general/t1']);
		expect(h.update.mock.calls[0][3]).toMatchObject({
			is_active: true,
			payload: { content_type: 'json', schema_shortname: 'reply' }
		});
		expect(h.remove.mock.invocationCallOrder[0]).toBeGreaterThan(
			h.update.mock.invocationCallOrder[1]
		);
	});

	it('keeps is_active false on a released reply', async () => {
		h.query
			.mockResolvedValueOnce({ records: [side('s1', 'r1', false)], total: 1 })
			.mockResolvedValueOnce({ records: [], total: 0 });
		await releaseSideReplies(reply());
		expect(h.update.mock.calls[0][3].is_active).toBe(false);
	});

	it('a released reply goes to the main list; when the deleted reply was itself a side reply of h1, its children move to h1', async () => {
		const chained = { ...reply(), body: { ...reply().body, parent: 'h1' } };
		h.query
			.mockResolvedValueOnce({ records: [side('c1')], total: 1 })
			.mockResolvedValueOnce({ records: [], total: 0 });
		expect(await releaseSideReplies(chained)).toBe(1);
		expect(sentBodies()).toEqual([
			['c1', { body: 'x', deleted: false, parent: 'h1' }, { force: true }]
		]);
	});

	it('runs rounds until one finds nothing and returns the count', async () => {
		h.query
			.mockResolvedValueOnce({ records: [side('s1')], total: 1 })
			.mockResolvedValueOnce({ records: [side('s2')], total: 1 })
			.mockResolvedValueOnce({ records: [], total: 0 });
		expect(await releaseSideReplies(reply())).toBe(2);
		expect(h.query).toHaveBeenCalledTimes(3);
	});

	it('a release that fails part-way leaves the reply in place; hardDelete again releases the rest, then removes it', async () => {
		h.query.mockResolvedValueOnce({ records: [side('s1'), side('s2')], total: 2 });
		h.update.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new h.DmartError('boom'));
		await expect(hardDelete(reply())).rejects.toThrow('boom');
		expect(h.remove).not.toHaveBeenCalled();
		expect(h.notifyModeration).not.toHaveBeenCalled();

		h.update.mockClear();
		h.query
			.mockResolvedValueOnce({ records: [side('s2')], total: 1 })
			.mockResolvedValueOnce({ records: [], total: 0 });
		await hardDelete(reply());
		expect(sentBodies().map(([sn]) => sn)).toEqual(['s2']);
		expect(h.remove).toHaveBeenCalledTimes(1);
	});

	it('a side reply the query returns again after its update throws instead of looping', async () => {
		h.query.mockResolvedValue({ records: [side('s1')], total: 1 });
		await expect(hardDelete(reply())).rejects.toBeInstanceOf(h.DmartError);
		expect(h.update).toHaveBeenCalledTimes(1);
		expect(h.query).toHaveBeenCalledTimes(2);
		expect(h.remove).not.toHaveBeenCalled();
	});

	it('a record without a body throws, sends no update for it, and the reply is not removed', async () => {
		const bare = side('s1');
		delete (bare.attributes.payload as { body?: unknown }).body;
		h.query.mockResolvedValueOnce({ records: [bare], total: 1 });
		await expect(hardDelete(reply())).rejects.toBeInstanceOf(h.DmartError);
		expect(h.update).not.toHaveBeenCalled();
		expect(h.remove).not.toHaveBeenCalled();
	});

	it('a shortname that is not a shortname returns 0 without querying', async () => {
		const bad = {
			...reply(),
			shortname: 'a or b',
			ref: { subpath: '/c/pub/general/t1', shortname: 'a or b' }
		};
		expect(await releaseSideReplies(bad)).toBe(0);
		expect(h.query).not.toHaveBeenCalled();
	});

	it('hardDelete of a thread never looks for side replies', async () => {
		await hardDelete(thread());
		expect(h.query).not.toHaveBeenCalled();
		expect(h.update).not.toHaveBeenCalled();
	});
});

describe('setPinned / setLocked', () => {
	it('setPinned uses update, not patch, and sends the full stored body', async () => {
		const t = thread();
		await setPinned(t, true);
		expect(h.patch).not.toHaveBeenCalled();
		expect(h.update).toHaveBeenCalledTimes(1);
		const [rt, subpath, shortname, attrs] = h.update.mock.calls[0];
		expect([rt, subpath, shortname]).toEqual(['content', '/c/pub/general', 't1']);
		expect(attrs).toEqual({
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'thread_discussion',
				body: { ...sentBody, pinned: true }
			}
		});
		expect(h.notifyModeration).toHaveBeenCalledWith(t, 'pinned', 'mod1');
		expect(h.invalidate).toHaveBeenCalledWith('/c/pub/general');
	});

	it('pin and lock force past a lock the author holds on their own thread (review A-C1)', async () => {
		await setPinned(thread(), true);
		await setLocked(thread(), true);
		expect(h.update.mock.calls.map((call) => call[4])).toEqual([{ force: true }, { force: true }]);
	});

	it('setLocked writes locked with the full body; unlocking notifies nobody', async () => {
		await setLocked(thread(), true);
		expect(h.update.mock.calls[0][3].payload.body).toEqual({ ...sentBody, locked: true });
		expect(h.notifyModeration).toHaveBeenCalledWith(expect.anything(), 'locked', 'mod1');

		h.notifyModeration.mockClear();
		await setLocked(thread(), false);
		expect(h.update.mock.calls[1][3].payload.body).toEqual({ ...sentBody, locked: false });
		expect(h.notifyModeration).not.toHaveBeenCalled();
		expect(h.patch).not.toHaveBeenCalled();
	});

	it('reopening a thread auto-close closed takes the mark away (a pin keeps it)', async () => {
		const marked = { ...storedBody, locked: true, closed_reason: 'auto', closed_days: 30 };
		h.getEntry.mockResolvedValue({
			is_active: true,
			payload: { content_type: 'json', schema_shortname: 'thread_discussion', body: marked }
		});
		await setLocked(thread(), false);
		expect(h.update.mock.calls[0][3].payload.body).toEqual({
			...sentBody,
			locked: false,
			closed_reason: null,
			closed_days: null
		});
		await setPinned(thread(), true);
		expect(h.update.mock.calls[1][3].payload.body).toMatchObject({
			closed_reason: 'auto',
			closed_days: 30,
			pinned: true
		});
	});

	it('fails without writing when the thread is gone', async () => {
		h.getEntry.mockResolvedValue(null);
		await expect(setPinned(thread(), true)).rejects.toBeInstanceOf(h.DmartError);
		expect(h.update).not.toHaveBeenCalled();
	});
});

describe('moveThread', () => {
	it('runs moveThreadTree from the thread to the category, then notifies about the moved thread', async () => {
		const t = thread();
		const progress = vi.fn();
		await moveThread(t, category({ key: 'team', tier: 'staff' }), progress);
		expect(h.moveThreadTree).toHaveBeenCalledWith(
			{ tier: 'pub', category: 'general', thread: 't1' },
			{ tier: 'staff', category: 'team' },
			progress
		);
		// the notice links to where the thread is now
		expect(h.notifyModeration).toHaveBeenCalledWith(
			expect.objectContaining({
				shortname: 't1',
				tier: 'staff',
				category: 'team',
				ref: { subpath: '/c/staff/team', shortname: 't1' }
			}),
			'moved',
			'mod1'
		);
		expect(h.moveThreadTree.mock.invocationCallOrder[0]).toBeLessThan(
			h.notifyModeration.mock.invocationCallOrder[0]
		);
	});

	it('a failed move does not notify, and running it again resumes the same move', async () => {
		const t = thread();
		const to = category({ key: 'team', tier: 'staff' });
		h.moveThreadTree.mockRejectedValueOnce(new h.DmartError('timeout'));
		await expect(moveThread(t, to)).rejects.toThrow('timeout');
		expect(h.notifyModeration).not.toHaveBeenCalled();
		await moveThread(t, to);
		expect(h.moveThreadTree.mock.calls[1].slice(0, 2)).toEqual(
			h.moveThreadTree.mock.calls[0].slice(0, 2)
		);
		expect(h.notifyModeration).toHaveBeenCalledTimes(1);
	});

	it('moveThread refuses a target the person does not moderate before any write', async () => {
		h.session.access.canModerate = (c: unknown) => (c as { key: string }).key !== 'team';
		try {
			const err = await moveThread(thread(), category({ key: 'team', tier: 'priv' })).catch(
				(e) => e
			);
			expect(err).toBeInstanceOf(h.DmartError);
			expect(err.type).toBe('forbidden');
			expect(h.moveThreadTree).not.toHaveBeenCalled();
			expect(h.update).not.toHaveBeenCalled();
			expect(h.query).not.toHaveBeenCalled();
			expect(h.notifyModeration).not.toHaveBeenCalled();
		} finally {
			h.session.access.canModerate = () => true;
		}
	});

	it("refuses the thread's own category: no move, no spurious 'moved' notice", async () => {
		const err = await moveThread(thread(), category({ key: 'general' })).catch((e) => e);
		expect(err).toBeInstanceOf(h.DmartError);
		expect(err.type).toBe('same_category');
		expect(h.moveThreadTree).not.toHaveBeenCalled();
		expect(h.notifyModeration).not.toHaveBeenCalled();
	});

	it('refuses a category that does not accept the post type', async () => {
		await expect(
			moveThread(thread(), category({ key: 'news', post_types: ['announcement'] }))
		).rejects.toBeInstanceOf(h.DmartError);
		expect(h.moveThreadTree).not.toHaveBeenCalled();
	});

	it('canMoveTo offers only categories the person moderates that accept the post type', () => {
		const t = thread();
		const all = () => true;
		expect(canMoveTo(t, category({ key: 'general' }), all)).toBe(false);
		expect(canMoveTo(t, category({ post_types: [] }), all)).toBe(true);
		expect(canMoveTo(t, category({ post_types: ['question', 'discussion'] }), all)).toBe(true);
		expect(canMoveTo(t, category({ post_types: ['announcement'] }), all)).toBe(false);
		const onlyQa = (c: { key: string }) => c.key === 'qa';
		expect(canMoveTo(t, category({ key: 'qa' }), onlyQa)).toBe(true);
		expect(canMoveTo(t, category({ key: 'news' }), onlyQa)).toBe(false);
	});
});

describe('reports', () => {
	it('listReports(open) also matches reports without a status', async () => {
		await listReports('open', { offset: 20 });
		const [q] = h.query.mock.calls[0];
		expect(q).toMatchObject({
			subpath: '/reports',
			filter_schema_names: ['report'],
			retrieve_json_payload: true,
			offset: 20,
			search: '-@payload.body.status:resolved'
		});
		await listReports('resolved');
		expect(h.query.mock.calls[1][0].search).toBe('@payload.body.status:resolved');
	});

	it('resolveReport keeps category and private in the body it rewrites; updates status and resolution', async () => {
		const r: Report = {
			shortname: 'rep1',
			target: { subpath: '/c/pub/general', shortname: 't1' },
			reason: 'spam',
			note: 'ads',
			category: 'general',
			private: false,
			status: 'open',
			resolution: null,
			reporter: 'alice',
			createdAt: new Date()
		};
		await resolveReport(r, 'removed');
		expect(h.patch).not.toHaveBeenCalled();
		expect(h.update).toHaveBeenCalledWith('content', '/reports', 'rep1', {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'report',
				body: {
					target: r.target,
					reason: 'spam',
					note: 'ads',
					category: 'general',
					private: false,
					status: 'resolved',
					resolution: 'removed'
				}
			}
		});
	});
});

describe('loadReportTarget', () => {
	const report = (subpath: string, shortname: string): Report => ({
		shortname: 'rep1',
		target: { subpath, shortname },
		reason: 'spam',
		note: '',
		category: 'general',
		private: false,
		status: 'open',
		resolution: null,
		reporter: 'alice',
		createdAt: new Date()
	});
	const rec = (subpath: string, shortname: string, schema: string, body: object) => ({
		resource_type: 'content',
		shortname,
		subpath,
		attributes: {
			owner_shortname: 'bob',
			payload: { content_type: 'json', schema_shortname: schema, body }
		}
	});

	it('a reply target comes with its thread', async () => {
		h.query.mockImplementation(async (q: { subpath: string; filter_shortnames: string[] }) => {
			if (q.subpath === '/c/pub/general/t1')
				return { records: [rec('c/pub/general/t1', 'r1', 'reply', { body: 'x' })], total: 1 };
			if (q.subpath === '/c/pub/general')
				return {
					records: [rec('c/pub/general', 't1', 'thread_discussion', { title: 'T' })],
					total: 1
				};
			return { records: [], total: 0 };
		});
		const got = await loadReportTarget(report('/c/pub/general/t1', 'r1'), ['/c/pub']);
		expect(got?.reply?.ref).toEqual({ subpath: '/c/pub/general/t1', shortname: 'r1' });
		expect(got?.thread.ref).toEqual({ subpath: '/c/pub/general', shortname: 't1' });
		expect(got?.thread.body.title).toBe('T');
	});

	it('finds a thread that was moved after it was reported', async () => {
		h.query.mockImplementation(async (q: { subpath: string }) =>
			q.subpath === '/c/staff'
				? { records: [rec('c/staff/team', 't1', 'thread_discussion', { title: 'T' })], total: 1 }
				: { records: [], total: 0 }
		);
		const got = await loadReportTarget(report('/c/pub/general', 't1'), ['/c/pub', '/c/staff']);
		expect(got?.thread.category).toBe('team');
		expect(got?.reply).toBeNull();
	});

	it('loadReportTarget looks for a moved post in each given scope (one query each), never in /c', async () => {
		h.query.mockResolvedValue({ records: [], total: 0 });
		const scopes = ['/c/pub', '/c/mem'];
		expect(await loadReportTarget(report('/c/pub/general', 'gone'), scopes)).toBeNull();
		const subpaths = h.query.mock.calls.map(
			(c: unknown[]) => (c[0] as { subpath: string }).subpath
		);
		expect(subpaths).toEqual(['/c/pub/general', '/c/pub', '/c/mem']);
		expect(subpaths).not.toContain('/c');
	});

	it('is null when the post is gone', async () => {
		expect(await loadReportTarget(report('/c/pub/general', 'gone'), ['/c/pub'])).toBeNull();
	});
});

/* ---------------------------------------------------------------- reports follow moves */

const repRec = (
	shortname: string,
	body: { subpath: string; shortname?: string; category: string; private: boolean; status?: string }
) => ({
	shortname,
	resource_type: 'content',
	subpath: '/reports',
	attributes: {
		created_at: '2026-11-01T00:00:00Z',
		owner_shortname: 'bob',
		payload: {
			body: {
				target: { subpath: body.subpath, shortname: body.shortname ?? 't1' },
				reason: 'spam',
				note: '',
				category: body.category,
				private: body.private,
				status: body.status ?? 'open',
				resolution: body.status === 'resolved' ? 'done' : null
			}
		}
	}
});

const asReport = (o: Partial<Report> = {}): Report => ({
	shortname: 'r',
	target: { subpath: '/c/pub/general', shortname: 't1' },
	reason: 'spam',
	note: '',
	category: 'general',
	private: false,
	status: 'open',
	resolution: null,
	reporter: 'bob',
	createdAt: new Date(2026, 10, 1),
	...o
});

describe('isAboutThread', () => {
	const t = { category: 'general', shortname: 't1' };
	it('the thread and its replies, by shortname, whatever tier the stored target names', () => {
		expect(isAboutThread(asReport(), t)).toBe(true);
		expect(
			isAboutThread(asReport({ target: { subpath: '/c/priv/general', shortname: 't1' } }), t)
		).toBe(true);
		expect(
			isAboutThread(asReport({ target: { subpath: '/c/mem/general/t1', shortname: 'r9' } }), t)
		).toBe(true);
		expect(
			isAboutThread(asReport({ target: { subpath: '/c/pub/general/t2', shortname: 'r9' } }), t)
		).toBe(false);
		expect(
			isAboutThread(asReport({ target: { subpath: '/c/pub/general', shortname: 't2' } }), t)
		).toBe(false);
		expect(isAboutThread(asReport({ category: 'other' }), t)).toBe(false);
		expect(
			isAboutThread(asReport({ target: { subpath: '/profiles/x', shortname: 't1' } }), t)
		).toBe(true);
	});
});

describe('categoryReports / reportsAbout', () => {
	it('pages by shortname through every report of the category, open and resolved', async () => {
		h.query
			.mockResolvedValueOnce({
				records: [
					repRec('r1', { subpath: '/c/pub/general', category: 'general', private: false }),
					repRec('r2', {
						subpath: '/c/pub/general/t1',
						shortname: 'x',
						category: 'general',
						private: false,
						status: 'resolved'
					})
				],
				total: 3
			})
			.mockResolvedValueOnce({
				records: [
					repRec('r3', {
						subpath: '/c/pub/general',
						shortname: 't2',
						category: 'general',
						private: false
					})
				],
				total: 3
			});
		const all = await categoryReports('general');
		expect(all.map((r) => r.shortname)).toEqual(['r1', 'r2', 'r3']);
		expect(h.query.mock.calls[0][0]).toMatchObject({
			subpath: '/reports',
			search: '@payload.body.category:general',
			sort_by: 'shortname',
			limit: 1000,
			offset: 0
		});
		h.query.mockClear();
		h.query.mockResolvedValueOnce({
			records: [
				repRec('r1', { subpath: '/c/pub/general', category: 'general', private: false }),
				repRec('r3', {
					subpath: '/c/pub/general',
					shortname: 't2',
					category: 'general',
					private: false
				})
			],
			total: 2
		});
		expect((await reportsAbout(thread())).map((r) => r.shortname)).toEqual(['r1']);
	});
});

describe('rerouteReports', () => {
	/** Each update takes a few ticks; records how many were in flight at once. */
	const slowUpdates = (fail?: (shortname: string) => boolean) => {
		const seen = { now: 0, max: 0 };
		h.update.mockImplementation(async (_rt: string, _sp: string, sn: string) => {
			seen.max = Math.max(seen.max, ++seen.now);
			for (let i = 0; i < 3; i++) await Promise.resolve();
			seen.now--;
			if (fail?.(sn)) throw new Error(`refused ${sn}`);
		});
		return seen;
	};
	const many = (n: number) =>
		Array.from({ length: n }, (_, i) => asReport({ shortname: `r${i}`, category: 'general' }));

	it('rewrites up to 4 reports at once, each of them', async () => {
		const seen = slowUpdates();
		await rerouteReports(many(10), { category: 'qa', private: true });
		expect(h.update).toHaveBeenCalledTimes(10);
		expect(new Set(h.update.mock.calls.map(([, , sn]) => sn)).size).toBe(10);
		expect(seen.max).toBe(4);
		expect(h.invalidate).toHaveBeenCalledWith('/reports');
	});

	it('a refused write fails the call once those in flight are done, and starts no more', async () => {
		const seen = slowUpdates((sn) => sn === 'r1');
		await expect(rerouteReports(many(20), { category: 'qa', private: true })).rejects.toThrow(
			'refused r1'
		);
		expect(seen.now).toBe(0);
		expect(h.update.mock.calls.length).toBeLessThan(20);
		expect(h.invalidate).not.toHaveBeenCalled();
	});

	it('rewrites the full body of reports that differ; skips those already right', async () => {
		const a = asReport({ shortname: 'a', status: 'resolved', resolution: 'done' });
		const b = asReport({ shortname: 'b', category: 'qa', private: true });
		await rerouteReports([a, b], { category: 'qa', private: true });
		expect(h.update).toHaveBeenCalledTimes(1);
		const [rt, sp, sn, attrs] = h.update.mock.calls[0];
		expect([rt, sp, sn]).toEqual(['content', '/reports', 'a']);
		expect(attrs.payload.body).toEqual({
			target: a.target,
			reason: 'spam',
			note: '',
			category: 'qa',
			private: true,
			status: 'resolved',
			resolution: 'done'
		});
	});
});

describe('moveThread and reports', () => {
	const rows = [
		repRec('open', { subpath: '/c/pub/general', category: 'general', private: false }),
		repRec('done', {
			subpath: '/c/pub/general/t1',
			shortname: 'r1',
			category: 'general',
			private: false,
			status: 'resolved'
		}),
		repRec('other', {
			subpath: '/c/pub/general',
			shortname: 't9',
			category: 'general',
			private: false
		})
	];
	const bodiesWritten = () =>
		Object.fromEntries(h.update.mock.calls.map(([, , sn, a]) => [sn, a.payload.body]));

	it('moving into a private category marks its reports private before anything moves', async () => {
		h.query.mockResolvedValue({ records: rows, total: 3 });
		const order: string[] = [];
		h.update.mockImplementation(async () => void order.push('update'));
		h.moveThreadTree.mockImplementation(async () => void order.push('move'));
		await moveThread(thread(), category({ key: 'vip', tier: 'priv' }));
		expect(order.indexOf('update')).toBeLessThan(order.indexOf('move'));
		expect(order.slice(0, 2)).toEqual(['update', 'update']);
		const first = bodiesWritten();
		expect(Object.keys(first).sort()).toEqual(['done', 'open']);
		expect(first.open).toMatchObject({ category: 'vip', private: true });
		expect(first.done).toMatchObject({ category: 'vip', private: true, status: 'resolved' });
	});

	it('moving out of a private category marks its reports public only after the move', async () => {
		const priv = rows.map((r) => {
			const b = structuredClone(r);
			b.attributes.payload.body.private = true;
			return b;
		});
		h.query.mockResolvedValue({ records: priv, total: 3 });
		const order: string[] = [];
		h.update.mockImplementation(async () => void order.push('update'));
		h.moveThreadTree.mockImplementation(async () => void order.push('move'));
		await moveThread(thread({ tier: 'priv' }), category({ key: 'qa', tier: 'pub' }));
		expect(order[0]).toBe('move');
		expect(order.slice(1)).toEqual(['update', 'update']);
		expect(bodiesWritten().open).toMatchObject({ category: 'qa', private: false });
	});

	it('a failed move leaves reports private; running again finishes both', async () => {
		h.query.mockResolvedValue({ records: rows, total: 3 });
		h.moveThreadTree.mockRejectedValueOnce(new Error('boom'));
		await expect(moveThread(thread(), category({ key: 'vip', tier: 'priv' }))).rejects.toThrow(
			'boom'
		);
		expect(h.update).toHaveBeenCalledTimes(2);
		await moveThread(thread(), category({ key: 'vip', tier: 'priv' }));
		expect(h.moveThreadTree).toHaveBeenCalledTimes(2);
	});

	it('the pre-move sweep alone makes them private: a move into priv that fails at once leaves them private:true', async () => {
		// the sweep after the move never runs here, so only the one before it can have written
		h.query.mockResolvedValue({ records: rows, total: 3 });
		const order: string[] = [];
		h.update.mockImplementation(async () => void order.push('update'));
		h.moveThreadTree.mockImplementationOnce(async () => {
			order.push('move');
			throw new Error('boom');
		});
		await expect(moveThread(thread(), category({ key: 'vip', tier: 'priv' }))).rejects.toThrow(
			'boom'
		);
		expect(order).toEqual(['update', 'update', 'move']);
		const written = bodiesWritten();
		expect(Object.keys(written).sort()).toEqual(['done', 'open']);
		for (const b of Object.values(written))
			expect(b).toMatchObject({ category: 'vip', private: true });
	});

	it('reports already right are not rewritten', async () => {
		h.query.mockResolvedValue({
			records: [repRec('ok', { subpath: '/c/pub/general', category: 'general', private: false })],
			total: 1
		});
		await moveThread(thread(), category({ key: 'general2', tier: 'pub' }));
		// category differs (general → general2): rewritten once, after the move
		expect(h.update).toHaveBeenCalledTimes(1);
		h.update.mockClear();
		h.query.mockResolvedValue({
			records: [repRec('ok', { subpath: '/c/pub/general', category: 'general', private: false })],
			total: 1
		});
		await rerouteReports(await reportsAbout(thread()), { category: 'general', private: false });
		expect(h.update).not.toHaveBeenCalled();
	});
});

describe('the moderation log', () => {
	it('pin, unpin, lock and unlock each add one entry about the thread and its author', async () => {
		const t = thread();
		await setPinned(t, true);
		await setPinned(t, false);
		await setLocked(t, true);
		await setLocked(t, false);
		expect(h.logAction.mock.calls.map(([e]) => e.action)).toEqual([
			'pin',
			'unpin',
			'lock',
			'unlock'
		]);
		expect(h.logAction).toHaveBeenCalledWith({
			action: 'pin',
			member: 'alice',
			target: t.ref,
			title: 'Hello',
			category: 'general'
		});
	});

	it('a delete is logged after it, with what the post was (title, author, kind)', async () => {
		await hardDelete(reply());
		expect(h.logAction).toHaveBeenCalledWith({
			action: 'delete',
			member: 'bob',
			target: { subpath: '/c/pub/general/t1', shortname: 'r1' },
			title: 'spam',
			category: 'general',
			detail: { kind: 'reply' }
		});
		expect(h.remove.mock.invocationCallOrder[0]).toBeLessThan(
			h.logAction.mock.invocationCallOrder[0]
		);
		h.logAction.mockClear();
		await hardDelete(thread());
		expect(h.logAction.mock.calls[0][0]).toMatchObject({
			action: 'delete',
			title: 'Hello',
			detail: { kind: 'thread' }
		});
	});

	it('a failed action logs nothing; a move logs once, when it is complete', async () => {
		h.remove.mockRejectedValueOnce(new h.DmartError('refused'));
		await expect(hardDelete(reply())).rejects.toThrow('refused');
		const t = thread();
		const to = category({ key: 'team', tier: 'staff' });
		h.moveThreadTree.mockRejectedValueOnce(new h.DmartError('timeout'));
		await expect(moveThread(t, to)).rejects.toThrow('timeout');
		expect(h.logAction).not.toHaveBeenCalled();
		await moveThread(t, to);
		expect(h.logAction).toHaveBeenCalledTimes(1);
		expect(h.logAction).toHaveBeenCalledWith({
			action: 'move',
			member: 'alice',
			target: { subpath: '/c/staff/team', shortname: 't1' },
			title: 'Hello',
			category: 'team',
			detail: { from: 'general', to: 'team' }
		});
	});

	it('resolving a report logs it, private when the report is', async () => {
		const r: Report = {
			shortname: 'rep1',
			target: { subpath: '/c/priv/vault', shortname: 't1' },
			reason: 'spam',
			note: '',
			category: 'vault',
			private: true,
			status: 'open',
			resolution: null,
			reporter: 'alice',
			createdAt: new Date()
		};
		await resolveReport(r, 'removed the ads');
		expect(h.logAction).toHaveBeenCalledWith({
			action: 'report_resolved',
			target: r.target,
			category: 'vault',
			private: true,
			reason: 'removed the ads',
			detail: { report: 'rep1', reason: 'spam' }
		});
	});
});
