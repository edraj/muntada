import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ForumNotification, Reply, Thread, TierKey } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: {
		query: vi.fn(),
		getEntry: vi.fn(),
		create: vi.fn(async () => ({})),
		patch: vi.fn(async () => {}),
		patchMany: vi.fn(async () => {})
	},
	session: { user: { shortname: 'alice' } as { shortname: string } | null },
	forum: { settings: { features: { notifications: true, follow_alerts: false } } as unknown },
	profiles: { getProfile: vi.fn() }
}));

vi.mock('$lib/dmart/client', async (orig) => ({
	...(await orig<typeof import('$lib/dmart/client')>()),
	...h.client
}));
vi.mock('$lib/state/session.svelte', () => ({ session: h.session }));
vi.mock('$lib/state/forum.svelte', () => ({ forum: h.forum }));
vi.mock('$lib/forum/profiles', () => h.profiles);
vi.mock('$lib/config', () => ({ getConfig: () => ({ dmartUrl: 'http://d', space: 'ittest' }) }));

import {
	countUnread,
	listMyNotifications,
	markAllRead,
	markManyRead,
	markRead,
	notificationPath,
	notificationRecipients,
	notifyAccepted,
	notifyForReply,
	notifyMember,
	notifyMentions,
	notifyModeration,
	notifyPublished,
	notifyQuote,
	notifySideReply,
	withoutLeadingQuote
} from './notifications';
import { DmartError } from '$lib/dmart/client';
import { forgetJqRefusal, REPLY_INDEX_JQ } from './replies';

let seq = 0;
/** A fresh thread per test: notifications are deduplicated per target for the whole session. */
function thread(owner = 'bob', tier: TierKey = 'pub'): Thread {
	const shortname = `t${++seq}`;
	return {
		uuid: 'u1',
		ref: { subpath: `/c/${tier}/general`, shortname },
		shortname,
		tier,
		category: 'general',
		postType: 'discussion',
		owner,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		body: {
			title: 'The title',
			body: 'Thread body',
			tags: [],
			pinned: false,
			locked: false,
			deleted: false,
			accepted_reply: null,
			poll: null,
			fields: {}
		}
	};
}

function reply(t: Thread, owner = 'alice', text = 'A **reply**'): Reply {
	const shortname = `r${++seq}`;
	return {
		uuid: '',
		ref: { subpath: `${t.ref.subpath}/${t.shortname}`, shortname },
		shortname,
		thread: t.ref,
		owner,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		body: { body: text, quote_of: null, parent: null, deleted: false }
	};
}

const inboxCreates = (): Record<string, unknown>[] =>
	h.client.create.mock.calls.map((c) => {
		const [rt, subpath, shortname, attrs] = c as unknown as [
			string,
			string,
			string,
			{ payload: { schema_shortname: string; body: Record<string, unknown> } }
		];
		return {
			rt,
			subpath,
			shortname,
			schema: attrs.payload.schema_shortname,
			...attrs.payload.body
		};
	});

beforeEach(() => {
	vi.clearAllMocks();
	forgetJqRefusal(); // a refusal one test provokes is remembered (replies.ts)
	h.session.user = { shortname: 'alice' };
	h.forum.settings = { features: { notifications: true, follow_alerts: false } };
	h.client.query.mockResolvedValue({ records: [], total: 0 });
	h.profiles.getProfile.mockImplementation(async (u: string) => ({
		shortname: u,
		displayname: u,
		bio: '',
		locale: null,
		avatar: null
	}));
});

describe('notifyForReply and the follow plugin', () => {
	it('delivers to the owner while follow_alerts is off', async () => {
		const t = thread('bob');
		await notifyForReply(t, reply(t));
		expect(inboxCreates().map((c) => c.subpath)).toEqual(['/notifications/bob']);
	});
	it('makes no client call when follow_alerts is on (the plugin notifies instead)', async () => {
		h.forum.settings = { features: { notifications: true, follow_alerts: true } };
		const t = thread('bob');
		await notifyForReply(t, reply(t));
		expect(h.client.create).not.toHaveBeenCalled();
		expect(h.client.query).not.toHaveBeenCalled();
		expect(h.client.patch).not.toHaveBeenCalled();
	});
});

describe('notificationRecipients', () => {
	it('dedupes, drops the actor and drops empty names', () => {
		expect(notificationRecipients('mention', 'alice', ['bob', 'alice', 'bob', ''])).toEqual([
			'bob'
		]);
	});
});

// member_notify restricts a top-level `tags` (no member moves into inboxes) and `acl`: a
// notification create carrying either would be refused. Exact keys pin it.
describe('notification creates send exactly is_active + payload (no top-level tags or acl)', () => {
	it('notifyMentions and notifyForReply', async () => {
		const t = thread('dave');
		const r = reply(t, 'alice', 'hi @bob');
		await notifyMentions(r, r.body.body);
		await notifyForReply(t, r);
		expect(h.client.create.mock.calls.length).toBeGreaterThanOrEqual(2);
		for (const c of h.client.create.mock.calls) {
			const attrs = (c as unknown[])[3] as { payload: object };
			expect(Object.keys(attrs).sort()).toEqual(['is_active', 'payload']);
			expect(Object.keys(attrs.payload).sort()).toEqual([
				'body',
				'content_type',
				'schema_shortname'
			]);
		}
	});
});

describe('notifyMentions', () => {
	it('creates one notification per mentioned user at inboxPath(user)', async () => {
		const t = thread('dave');
		const r = reply(t, 'alice', 'hi @bob and @carol, @bob again, and me @alice');
		await notifyMentions(r, r.body.body);
		expect(inboxCreates()).toEqual([
			{
				rt: 'content',
				subpath: '/notifications/bob',
				shortname: 'auto',
				schema: 'notification',
				kind: 'mention',
				actor: 'alice',
				target: r.ref,
				excerpt: 'hi @bob and @carol, @bob again, and me @alice',
				read: false
			},
			expect.objectContaining({ subpath: '/notifications/carol', kind: 'mention' })
		]);
	});

	it('skips names that have no forum profile', async () => {
		h.profiles.getProfile.mockImplementation(async (u: string) =>
			u === 'bob'
				? { shortname: 'bob', displayname: 'Bob', bio: '', locale: null, avatar: null }
				: null
		);
		const t = thread();
		await notifyMentions(t, '@everyone look, @bob');
		expect(inboxCreates().map((n) => n.subpath)).toEqual(['/notifications/bob']);
	});

	it('leaves the excerpt out for posts in the staff tier', async () => {
		const t = thread('dave', 'staff');
		await notifyMentions(t, 'secret plans @bob');
		expect(inboxCreates()).toEqual([expect.objectContaining({ excerpt: '' })]);
	});
});

describe('staff-tier targets (R19: a member-owned thread moved into /c/staff)', () => {
	it('notifyForReply sends an empty excerpt', async () => {
		const t = thread('bob', 'staff');
		const r = reply(t, 'alice', 'staff-only discussion');
		await notifyForReply(t, r);
		expect(inboxCreates()).toEqual([
			expect.objectContaining({ subpath: '/notifications/bob', kind: 'reply', excerpt: '' })
		]);
	});

	it('notifyAccepted sends an empty excerpt', async () => {
		const t = thread('alice', 'staff');
		const r = reply(t, 'bob');
		await notifyAccepted(t, r);
		expect(inboxCreates()).toEqual([
			expect.objectContaining({ subpath: '/notifications/bob', kind: 'accepted', excerpt: '' })
		]);
	});

	it('notifyModeration keeps the excerpt of the recipient’s own post', async () => {
		h.session.user = { shortname: 'mod1' };
		await notifyModeration(thread('bob', 'staff'), 'moved', 'mod1');
		expect(inboxCreates()).toEqual([
			expect.objectContaining({ kind: 'moderation', excerpt: 'The title' })
		]);
	});

	it('a target under c/priv sends no excerpt, as staff; a moderation notice still does', async () => {
		const t = thread('bob', 'priv');
		await notifyForReply(t, reply(t, 'alice', 'private talk'));
		expect(inboxCreates()).toEqual([expect.objectContaining({ kind: 'reply', excerpt: '' })]);
		h.session.user = { shortname: 'mod1' };
		await notifyModeration(thread('bob', 'priv'), 'moved', 'mod1');
		expect(inboxCreates().at(-1)).toEqual(
			expect.objectContaining({ kind: 'moderation', excerpt: 'The title' })
		);
	});

	it('other tiers keep their excerpts', async () => {
		const t = thread('bob', 'mem');
		await notifyForReply(t, reply(t, 'alice', 'members can read this'));
		expect(inboxCreates()).toEqual([expect.objectContaining({ excerpt: 'members can read this' })]);
	});
});

describe('notifyForReply', () => {
	it('notifies the thread owner about the reply', async () => {
		const t = thread('bob');
		const r = reply(t);
		await notifyForReply(t, r);
		expect(inboxCreates()).toEqual([
			expect.objectContaining({
				subpath: '/notifications/bob',
				kind: 'reply',
				actor: 'alice',
				target: r.ref,
				excerpt: 'A reply',
				read: false
			})
		]);
	});

	it('never notifies yourself', async () => {
		const t = thread('alice');
		await notifyForReply(t, reply(t));
		expect(h.client.create).not.toHaveBeenCalled();
	});

	it('sends one notification per user per post (reply wins over a mention of the owner)', async () => {
		const t = thread('bob');
		const r = reply(t, 'alice', 'thanks @bob and @carol');
		await Promise.all([notifyForReply(t, r), notifyMentions(r, r.body.body)]);
		await notifyMentions(r, r.body.body); // e.g. after an edit
		expect(inboxCreates().map((n) => [n.subpath, n.kind])).toEqual([
			['/notifications/bob', 'reply'],
			['/notifications/carol', 'mention']
		]);
	});

	it('does nothing when notifications are turned off', async () => {
		h.forum.settings = { features: { notifications: false } };
		const t = thread('bob');
		await notifyForReply(t, reply(t));
		await notifyMentions(t, '@carol');
		expect(h.client.create).not.toHaveBeenCalled();
	});

	it('never rejects when dmart refuses the notification', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		h.client.create.mockRejectedValueOnce(new Error('no create access'));
		const t = thread('bob');
		await expect(notifyForReply(t, reply(t))).resolves.toBeUndefined();
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});

describe('notifyAccepted / notifyModeration', () => {
	it('notifies the reply author that their answer was accepted', async () => {
		const t = thread('alice');
		const r = reply(t, 'bob');
		await notifyAccepted(t, r);
		expect(inboxCreates()).toEqual([
			expect.objectContaining({
				subpath: '/notifications/bob',
				kind: 'accepted',
				target: r.ref,
				excerpt: 'The title'
			})
		]);
	});

	it('notifies the post author of each distinct moderator action', async () => {
		h.session.user = { shortname: 'mod1' };
		const t = thread('bob');
		await notifyModeration(t, 'pinned', 'mod1');
		await notifyModeration(t, 'locked', 'mod1');
		await notifyModeration(t, 'locked', 'mod1');
		expect(inboxCreates().map((n) => [n.subpath, n.kind, n.action, n.actor])).toEqual([
			['/notifications/bob', 'moderation', 'pinned', 'mod1'],
			['/notifications/bob', 'moderation', 'locked', 'mod1']
		]);
	});

	it('does not notify a moderator acting on their own post', async () => {
		h.session.user = { shortname: 'mod1' };
		await notifyModeration(thread('mod1'), 'pinned', 'mod1');
		expect(h.client.create).not.toHaveBeenCalled();
	});
});

const notifRec = (shortname: string, owner: string, body: Record<string, unknown>) => ({
	resource_type: 'content',
	shortname,
	subpath: 'notifications/alice',
	attributes: {
		owner_shortname: owner,
		created_at: '2026-11-17T10:00:00.123456',
		payload: { content_type: 'json', schema_shortname: 'notification', body }
	}
});

describe('reading the inbox', () => {
	it('lists my notifications newest first, with the actor taken from the record owner', async () => {
		h.client.query.mockResolvedValue({
			records: [
				notifRec('n2', 'mod1', {
					kind: 'moderation',
					action: 'locked',
					actor: 'admin1', // forged in the body: ignored
					target: { subpath: '/c/pub/general', shortname: 't1' },
					excerpt: 'T',
					read: false
				}),
				notifRec('n1', 'bob', {
					kind: 'reply',
					actor: 'bob',
					target: { subpath: '/c/pub/general/t1', shortname: 'r1' },
					excerpt: 'hi',
					read: true
				})
			],
			total: 2
		});
		const items = await listMyNotifications({ offset: 20, limit: 10 });
		expect(items.map((n) => [n.shortname, n.kind, n.actor, n.read])).toEqual([
			['n2', 'moderation', 'mod1', false],
			['n1', 'reply', 'bob', true]
		]);
		expect(items[0]).toMatchObject({ action: 'locked' });
		expect(items[1]).toMatchObject({ action: null });
		expect(h.client.query).toHaveBeenCalledWith(
			expect.objectContaining({
				subpath: '/notifications/alice',
				exact_subpath: true,
				filter_schema_names: ['notification'],
				sort_by: 'created_at',
				sort_type: 'descending',
				offset: 20,
				limit: 10
			})
		);
		// no settings, no clauses
		expect(h.client.query.mock.calls.at(-1)?.[0]).not.toHaveProperty('search');
	});

	it('leaves alerts out in dmart with the clauses of the switched-off groups', async () => {
		h.client.query.mockResolvedValue({ records: [], total: 3 });
		await listMyNotifications({ limit: 20, search: '-@payload.body.kind:reply' });
		expect(h.client.query).toHaveBeenLastCalledWith(
			expect.objectContaining({ search: '-@payload.body.kind:reply', limit: 20 })
		);
		expect(await countUnread(undefined, '-@payload.body.kind:reply')).toBe(3);
		expect(h.client.query).toHaveBeenLastCalledWith(
			expect.objectContaining({
				search: '@payload.body.read:false -@payload.body.kind:reply',
				retrieve_total: true
			})
		);
	});

	it('lists nothing and makes no request when signed out', async () => {
		h.session.user = null;
		expect(await listMyNotifications()).toEqual([]);
		expect(await countUnread()).toBe(0);
		expect(h.client.query).not.toHaveBeenCalled();
	});

	it('counts unread notifications with one query', async () => {
		h.client.query.mockResolvedValue({ records: [], total: 7 });
		expect(await countUnread()).toBe(7);
		expect(h.client.query).toHaveBeenCalledTimes(1);
		expect(h.client.query).toHaveBeenCalledWith(
			expect.objectContaining({
				subpath: '/notifications/alice',
				search: '@payload.body.read:false',
				retrieve_total: true
			})
		);
	});
});

const n = (shortname: string, read = false): ForumNotification => ({
	shortname,
	kind: 'reply',
	actor: 'bob',
	target: { subpath: '/c/pub/general/t1', shortname: 'r1' },
	excerpt: '',
	read,
	createdAt: new Date(0)
});

describe('marking read', () => {
	it('markRead patches only read:true on my own notification', async () => {
		await markRead(n('n1'));
		expect(h.client.patch).toHaveBeenCalledWith('content', '/notifications/alice', 'n1', {
			payload: { content_type: 'json', body: { read: true } }
		});
	});

	it('markManyRead marks a merged row in one request', async () => {
		await markManyRead([n('n1'), n('n2')]);
		expect(h.client.patch).not.toHaveBeenCalled();
		expect(h.client.patchMany).toHaveBeenCalledTimes(1);
		expect(h.client.patchMany).toHaveBeenCalledWith('content', '/notifications/alice', [
			{ shortname: 'n1', attributes: { payload: { content_type: 'json', body: { read: true } } } },
			{ shortname: 'n2', attributes: { payload: { content_type: 'json', body: { read: true } } } }
		]);
	});

	const unread = (...names: string[]) => ({
		records: names.map((s) => notifRec(s, 'bob', { read: false })),
		total: names.length
	});
	const patched = () =>
		h.client.patchMany.mock.calls.map((c) =>
			((c as unknown[])[2] as { shortname: string }[]).map((r) => r.shortname)
		);

	it('markAllRead marks a page of unread notifications in one request', async () => {
		h.client.query.mockResolvedValueOnce(unread('n1', 'n2'));
		await markAllRead();
		expect(h.client.query).toHaveBeenCalledWith(
			expect.objectContaining({
				subpath: '/notifications/alice',
				search: '@payload.body.read:false'
			})
		);
		expect(h.client.patch).not.toHaveBeenCalled();
		expect(patched()).toEqual([['n1', 'n2']]);
		expect(h.client.patchMany.mock.calls[0]).toEqual([
			'content',
			'/notifications/alice',
			[
				{
					shortname: 'n1',
					attributes: { payload: { content_type: 'json', body: { read: true } } }
				},
				{ shortname: 'n2', attributes: { payload: { content_type: 'json', body: { read: true } } } }
			]
		]);
		// a short page was the last one: nothing is queried again
		expect(h.client.query).toHaveBeenCalledTimes(1);
	});

	it('markAllRead sends one request per page of 100', async () => {
		const page = Array.from({ length: 100 }, (_, i) => `a${i}`);
		h.client.query
			.mockResolvedValueOnce(unread(...page))
			.mockResolvedValueOnce(unread('b1', 'b2', 'b3'));
		await markAllRead();
		expect(h.client.query).toHaveBeenCalledTimes(2);
		expect(patched()).toEqual([page, ['b1', 'b2', 'b3']]);
	});

	it('markAllRead re-queries after a refused request, and rejects for what is still unread', async () => {
		// csdmart patches what it can and reports the rest; which ones is read back, not parsed
		h.client.query
			.mockResolvedValueOnce(unread('n1', 'n2', 'n3'))
			.mockResolvedValueOnce(unread('n2', 'n4')) // n2 was refused; n4 arrived meanwhile
			.mockResolvedValue(unread('n2'));
		h.client.patchMany.mockRejectedValueOnce(new DmartError('Something went wrong', 401));
		await expect(markAllRead()).rejects.toThrow('1 notification(s) could not be marked read');
		// n2 is not sent again
		expect(patched()).toEqual([['n1', 'n2', 'n3'], ['n4']]);
		expect(h.client.query).toHaveBeenCalledTimes(2);
	});

	it('markAllRead resolves when a refused request was applied after all', async () => {
		h.client.query.mockResolvedValueOnce(unread('n1', 'n2'));
		h.client.patchMany.mockRejectedValueOnce(new DmartError('timeout', 0, 'network'));
		await markAllRead();
		expect(h.client.query).toHaveBeenCalledTimes(2);
		expect(patched()).toEqual([['n1', 'n2']]);
	});
});

describe('notificationPath', () => {
	it('links a reply target to its thread, and a thread target to itself', () => {
		expect(notificationPath(n('x'))).toBe('/t/general/t1#r1');
		expect(
			notificationPath({ ...n('x'), target: { subpath: '/c/pub/general', shortname: 't1' } })
		).toBe('/t/general/t1');
		expect(notificationPath({ ...n('x'), target: { subpath: '/elsewhere', shortname: 'z' } })).toBe(
			null
		);
	});
});

describe('notifySideReply', () => {
	const row = (shortname: string, owner: string, deleted = false) => ({
		shortname,
		owner,
		created_at: '2026-11-18T09:00:00.000000',
		parent: 'a',
		deleted
	});
	/** A side reply by alice under carol's reply `a` (thread owner bob); erin is in the conversation. */
	function setup(text = 'hi') {
		const t = thread('bob');
		const side = {
			...reply(t, 'alice', text),
			body: { ...reply(t).body, body: text, parent: 'a' }
		};
		h.client.getEntry.mockResolvedValue({
			shortname: 'a',
			uuid: 'a',
			owner_shortname: 'carol',
			created_at: '2026-11-18T08:00:00.000000',
			updated_at: '2026-11-18T08:00:00.000000',
			payload: { body: { body: 'x', parent: null, deleted: false } }
		});
		h.client.query.mockResolvedValue({
			records: [row('s0', 'erin'), row(side.shortname, 'alice')],
			total: 2
		});
		return { t, side };
	}
	const to = () => inboxCreates().map((c) => `${c.subpath}:${c.kind}`);

	it('reads the parent and the conversation, then sends side_reply with the reply excerpt', async () => {
		const { t, side } = setup();
		await notifySideReply(t, side);
		expect(h.client.query.mock.calls[0][0]).toMatchObject({
			search: '@payload.body.parent:a',
			jq_filter: REPLY_INDEX_JQ,
			limit: 1000
		});
		expect(h.client.create).toHaveBeenCalledWith(
			'content',
			'/notifications/carol',
			'auto',
			expect.objectContaining({
				payload: expect.objectContaining({
					body: expect.objectContaining({ kind: 'side_reply', excerpt: 'hi' })
				})
			})
		);
		expect(to().sort()).toEqual([
			'/notifications/carol:side_reply',
			'/notifications/erin:side_reply'
		]);
	});
	it('when dmart refuses the jq filter, the conversation is read again without it and still notified', async () => {
		const { t, side } = setup();
		const full = (shortname: string, owner: string) => ({
			resource_type: 'content',
			uuid: shortname,
			shortname,
			subpath: 'c/pub/general/x',
			attributes: {
				owner_shortname: owner,
				created_at: '2026-11-18T09:00:00',
				payload: { body: { parent: 'a', deleted: false } }
			}
		});
		h.client.query
			.mockRejectedValueOnce(new DmartError('busy', 503, 'http', 503))
			.mockResolvedValueOnce({ records: [full('s0', 'erin')], total: 1 });
		await notifySideReply(t, side);
		expect(h.client.query).toHaveBeenCalledTimes(2);
		expect(h.client.query.mock.calls[1][0]).not.toHaveProperty('jq_filter');
		expect(to().sort()).toEqual([
			'/notifications/carol:side_reply',
			'/notifications/erin:side_reply'
		]);
	});
	it('a participant who is also @mentioned gets one notice', async () => {
		const { t, side } = setup('hi @erin');
		await notifySideReply(t, side);
		await notifyMentions(side, side.body.body);
		expect(to().filter((x) => x.startsWith('/notifications/erin'))).toEqual([
			'/notifications/erin:side_reply'
		]);
	});
	it('a main reply sends no side_reply and reads nothing', async () => {
		const t = thread('bob');
		await notifySideReply(t, reply(t));
		expect(h.client.query).not.toHaveBeenCalled();
		expect(h.client.getEntry).not.toHaveBeenCalled();
		expect(h.client.create).not.toHaveBeenCalled();
	});
	it('with follow alerts on, the thread owner who took part gets side_reply', async () => {
		h.forum.settings = { features: { notifications: true, follow_alerts: true } };
		const { t, side } = setup();
		h.client.query.mockResolvedValue({ records: [row('s0', 'bob')], total: 1 });
		await notifySideReply(t, side);
		expect(to().sort()).toEqual([
			'/notifications/bob:side_reply',
			'/notifications/carol:side_reply'
		]);
	});
	it('does nothing signed out or with notifications off', async () => {
		const { t, side } = setup();
		h.session.user = null;
		await notifySideReply(t, side);
		h.session.user = { shortname: 'alice' };
		h.forum.settings = { features: { notifications: false, follow_alerts: false } };
		await notifySideReply(t, side);
		expect(h.client.create).not.toHaveBeenCalled();
	});
});

describe('notifyQuote', () => {
	/** The quoted reply `q1`, as dmart returns it. */
	const quoted = (owner: string, deleted = false) => ({
		shortname: 'q1',
		uuid: 'q1',
		owner_shortname: owner,
		created_at: '2026-11-18T08:00:00.000000',
		updated_at: '2026-11-18T08:00:00.000000',
		payload: { body: { body: 'x', parent: null, deleted } }
	});
	/** A reply by alice that quotes `quoteOf`. */
	function quoting(t: Thread, body: string, quoteOf = 'q1'): Reply {
		const r = reply(t, 'alice', body);
		return { ...r, body: { ...r.body, body, quote_of: quoteOf } };
	}
	const to = () => inboxCreates().map((c) => `${c.subpath}:${c.kind}`);

	it("notifies the quoted reply's author with kind quote and the text after the quote", async () => {
		const t = thread('bob');
		h.client.getEntry.mockResolvedValue(quoted('carol'));
		const r = quoting(t, '> carol said\n\nI agree');
		await notifyQuote(t, r);
		expect(inboxCreates()).toEqual([
			expect.objectContaining({
				subpath: '/notifications/carol',
				kind: 'quote',
				actor: 'alice',
				target: r.ref,
				excerpt: 'I agree',
				read: false
			})
		]);
	});

	it('sends nothing when you quote yourself', async () => {
		const t = thread('bob');
		h.client.getEntry.mockResolvedValue(quoted('alice'));
		await notifyQuote(t, quoting(t, '> me\n\nagain'));
		expect(h.client.create).not.toHaveBeenCalled();
	});

	it('sends nothing when the quoted reply is deleted or gone', async () => {
		const t = thread('bob');
		h.client.getEntry.mockResolvedValueOnce(quoted('carol', true));
		await notifyQuote(t, quoting(t, '> x\n\ny'));
		h.client.getEntry.mockResolvedValueOnce(null);
		await notifyQuote(t, quoting(t, '> x\n\ny'));
		expect(h.client.create).not.toHaveBeenCalled();
	});

	it('sends nothing for a quote of the opening post', async () => {
		const t = thread('bob');
		await notifyQuote(t, quoting(t, '> the opening\n\nyes', t.shortname));
		expect(h.client.getEntry).not.toHaveBeenCalled();
		expect(h.client.create).not.toHaveBeenCalled();
	});

	it('a quoted thread owner gets one reply notice', async () => {
		const t = thread('bob');
		h.client.getEntry.mockResolvedValue(quoted('bob'));
		const r = quoting(t, '> bob said\n\nindeed');
		await notifyForReply(t, r);
		await notifyQuote(t, r);
		expect(to()).toEqual(['/notifications/bob:reply']);
	});

	it('a quoted person who is also @mentioned gets one notice', async () => {
		const t = thread('bob');
		h.client.getEntry.mockResolvedValue(quoted('carol'));
		const r = quoting(t, '> carol said\n\nright, @carol');
		await notifyMentions(r, r.body.body);
		await notifyQuote(t, r);
		expect(to().filter((x) => x.startsWith('/notifications/carol'))).toHaveLength(1);
	});

	it('staff-tier quotes send no excerpt', async () => {
		const t = thread('bob', 'staff');
		h.client.getEntry.mockResolvedValue(quoted('carol'));
		await notifyQuote(t, quoting(t, '> carol said\n\nsecret'));
		expect(inboxCreates()).toEqual([expect.objectContaining({ kind: 'quote', excerpt: '' })]);
	});
});

describe('withoutLeadingQuote', () => {
	it('drops the quote block at the start, and keeps everything else', () => {
		expect(withoutLeadingQuote('> a\n> b\n\nreply')).toBe('reply');
		expect(withoutLeadingQuote('> only a quote')).toBe('> only a quote');
		expect(withoutLeadingQuote('no quote')).toBe('no quote');
		expect(withoutLeadingQuote('text\n> later quote')).toBe('text\n> later quote');
	});
	it('drops several quoted replies, and blank lines before or between them', () => {
		expect(withoutLeadingQuote('> a\n\n> b\n\nreply')).toBe('reply');
		expect(withoutLeadingQuote('\n> a\n\nreply')).toBe('reply');
		expect(withoutLeadingQuote(' \n\n> a\n>\n> b\n\nreply')).toBe('reply');
	});
	it('leaves indented code that starts with > alone', () => {
		expect(withoutLeadingQuote('    > code\n\nreply')).toBe('    > code\n\nreply');
	});
});

describe('notifyMember (warnings and suspensions)', () => {
	const target = { subpath: '/profiles/bob', shortname: 'profile' };

	it('writes a moderation notice with the action, the reason and the end, each time', async () => {
		h.session.user = { shortname: 'mod1' };
		await notifyMember('bob', 'warned', { target, excerpt: 'Stay on topic' });
		await notifyMember('bob', 'warned', { target, excerpt: 'Stay on topic' });
		await notifyMember('bob', 'suspended', { target, excerpt: 'Spam', until: 123 });
		expect(inboxCreates()).toEqual([
			expect.objectContaining({
				subpath: '/notifications/bob',
				kind: 'moderation',
				action: 'warned',
				excerpt: 'Stay on topic',
				actor: 'mod1',
				read: false
			}),
			expect.objectContaining({ action: 'warned' }),
			expect.objectContaining({ action: 'suspended', excerpt: 'Spam', until: 123 })
		]);
	});

	it('never rejects: a failed write is only logged (the action it tells of is done)', async () => {
		h.session.user = { shortname: 'mod1' };
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		h.client.create.mockRejectedValueOnce(new Error('offline'));
		await expect(notifyMember('bob', 'warned', { target, excerpt: 'x' })).resolves.toBeUndefined();
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});

	it('sends nothing to yourself, nor while notifications are off', async () => {
		h.session.user = { shortname: 'bob' };
		await notifyMember('bob', 'warned', { target, excerpt: 'x' });
		h.session.user = { shortname: 'mod1' };
		h.forum.settings = { features: { notifications: false, follow_alerts: false } };
		await notifyMember('bob', 'warned', { target, excerpt: 'x' });
		expect(h.client.create).not.toHaveBeenCalled();
	});

	it('the inbox reads the new actions back', async () => {
		h.client.query.mockResolvedValue({
			records: [
				{
					resource_type: 'content',
					shortname: 'n1',
					subpath: 'notifications/alice',
					attributes: {
						owner_shortname: 'mod1',
						created_at: '2026-12-03T10:00:00.000000',
						payload: {
							body: {
								kind: 'moderation',
								actor: 'mod1',
								action: 'suspended',
								target,
								excerpt: 'Spam',
								read: false
							}
						}
					}
				}
			],
			total: 1
		});
		const [n] = await listMyNotifications();
		expect(n.action).toBe('suspended');
	});
});

describe('notifyPublished (a post approved from the queue)', () => {
	const ref = { subpath: '/c/pub/general/t1', shortname: 'r1' };

	it('alerts the thread owner, the quoted author and the mentioned, once each, as approvals', async () => {
		h.session.user = { shortname: 'mod1' };
		h.client.query.mockResolvedValue({
			records: [{ shortname: 'q1', attributes: { owner_shortname: 'quinn' } }],
			total: 1
		});
		await notifyPublished({
			ref,
			author: 'nu',
			body: 'hi @olga @mia @nu @mod1',
			threadOwner: 'olga',
			quoteOf: 'q1'
		});
		const sent = inboxCreates().map((c) => [c.subpath, c.kind, c.action, c.excerpt]);
		expect(sent).toEqual([
			['/notifications/olga', 'moderation', 'published_reply', 'hi @olga @mia @nu @mod1'],
			['/notifications/quinn', 'moderation', 'published_quote', 'hi @olga @mia @nu @mod1'],
			['/notifications/mia', 'moderation', 'published_mention', 'hi @olga @mia @nu @mod1']
		]);
	});

	it('leaves the thread owner to the follow plugin while follow alerts are on', async () => {
		h.session.user = { shortname: 'mod1' };
		h.forum.settings = { features: { notifications: true, follow_alerts: true } };
		await notifyPublished({
			ref,
			author: 'nu',
			body: 'hi @mia',
			threadOwner: 'olga',
			quoteOf: null
		});
		const sent = inboxCreates().map((c) => [c.subpath, c.action]);
		expect(sent).toEqual([['/notifications/mia', 'published_mention']]);
	});

	it('never rejects, and sends nothing while notifications are off', async () => {
		h.session.user = { shortname: 'mod1' };
		h.client.create.mockRejectedValue(new Error('offline'));
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await expect(
			notifyPublished({ ref, author: 'nu', body: 'x', threadOwner: 'olga', quoteOf: null })
		).resolves.toBeUndefined();
		warn.mockRestore();
		h.client.create.mockReset();
		h.forum.settings = { features: { notifications: false, follow_alerts: false } };
		await notifyPublished({ ref, author: 'nu', body: 'x', threadOwner: 'olga', quoteOf: null });
		expect(h.client.create).not.toHaveBeenCalled();
	});
});
