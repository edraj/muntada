// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from 'vitest';
import { CALLBACK_LIMIT } from './protocol.mjs';
import {
	followableTags,
	planTopicRecipients,
	threadAlertShortname,
	titleExcerpt,
	topicRows,
	topicSearch
} from './topics.mjs';
import { SAVED_SEARCHES, SEARCHES_MAX, SEARCH_SLOTS } from './searches.mjs';
import {
	BATCH,
	SEARCHES_TTL_MS,
	alertShortname,
	followRows,
	mutedBy,
	planRecipients,
	plugin,
	resetForTests
} from './follow.mjs';

const THREAD_UUID = '2277b691-331e-45c4-bf29-935e43510acd';
const REPLY_UUID = 'c58b30d5-7f6c-478f-a621-2321e4df9f49';
const KEY = '2277b691331e45c4bf29935e43510acd';

interface World {
	tier?: string;
	settings?: unknown;
	/** the forum's follow_topics_ready marker (default: there) */
	marker?: boolean;
	/** the forum's search_alerts_ready marker (default: there when saved searches are given) */
	searchMarker?: boolean;
	/** saved searches (round 3): their member and body */
	/** saved searches, each in its member's next slot (fs_0, fs_1…) unless `name` says otherwise */
	saved?: { member: string; body: Record<string, unknown>; uuid?: string; name?: string }[];
	follows?: { member: string; state: string }[];
	/** category and tag follows */
	topics?: { member: string; kind: string; target: string }[];
	thread?: Record<string, unknown>;
	mutes?: Record<string, { members?: string[]; categories?: string[] }>;
	readers?: string[];
	reply?: Record<string, unknown>;
	respond?: (record: any) => any;
	/** the bot's token (default: one); null as when the bot can't sign in */
	token?: string | null;
}

/** A forum as the follow plugin sees it through its context, recording what it does. */
function world(w: World = {}) {
	const tier = w.tier ?? 'pub';
	const folder = `/c/${tier}/general`;
	const entries = new Map<string, any>([
		[
			`${folder}/t1`,
			{
				shortname: 't1',
				uuid: THREAD_UUID,
				owner_shortname: 'alice',
				payload: {
					schema_shortname: 'thread_discussion',
					body: { title: 'Plans  for\nthe week', tags: ['plans', 'c++'], ...(w.thread ?? {}) }
				}
			}
		],
		[
			`${folder}/t1/r1`,
			{
				shortname: 'r1',
				uuid: REPLY_UUID,
				owner_shortname: 'carol',
				payload: { body: { body: 'Hi **there**', deleted: false, ...(w.reply ?? {}) } }
			}
		]
	]);
	for (const [m, list] of Object.entries(w.mutes ?? {}))
		entries.set(`/prefs/${m}/mutes`, { shortname: 'mutes', payload: { body: list } });
	const follows = (w.follows ?? []).map((f) => ({
		shortname: KEY,
		subpath: `/follows/${f.member}`,
		attributes: { payload: { body: { state: f.state } } }
	}));
	const topics = (w.topics ?? []).map((f) => ({
		shortname: `fc_${f.member}`,
		subpath: `/follows/${f.member}`,
		attributes: { payload: { body: { kind: f.kind, target: f.target, state: 'following' } } }
	}));
	const slots = new Map<string, number>();
	const allSaved = (w.saved ?? []).map((s, i) => {
		const n = slots.get(s.member) ?? 0;
		slots.set(s.member, n + 1);
		return {
			shortname: s.name ?? `fs_${n}`,
			uuid: s.uuid ?? `u${String(i).padStart(4, '0')}`,
			subpath: `/follows/${s.member}`,
			attributes: { payload: { body: { kind: 'search', state: 'following', ...s.body } } }
		};
	});
	// dmart's filter_shortnames: the names asked for, in every member's folder
	const savedRecords = (names?: string[]) =>
		allSaved.filter((r) => !names || names.includes(r.shortname));
	const calls: string[] = [];
	const writes: any[] = [];
	const saved: any[] = [];
	const searches: string[] = [];
	const searchReads: string[] = [];
	const ctx = {
		space: 'montada',
		conf: { bot: 'montada_notifier' },
		log: () => {},
		now: () => Date.now(),
		settings: async () => w.settings ?? { features: { follow_alerts: true } },
		marker: async (name: string) =>
			name === 'follow_topics_ready'
				? w.marker !== false
				: name === 'search_alerts_ready' && (w.searchMarker ?? !!w.saved),
		token: async () => (w.token === undefined ? 'tok' : w.token),
		loadEntry: async (subpath: string, shortname: string) => {
			calls.push('load_entry');
			return entries.get(`${subpath}/${shortname}`) ?? null;
		},
		callback: async (op: string, args: any) => {
			calls.push(op);
			if (op === 'query')
				return {
					status: 'success',
					attributes: { total: (w.readers ?? []).includes(args.as_actor) ? 1 : 0 }
				};
			if (op === 'save_entry') {
				saved.push(args.entry);
				return { code: 0 };
			}
			return null;
		},
		query: async (q: any) => {
			if (q.search === SAVED_SEARCHES) {
				searchReads.push(q.limit === 1 ? 'look' : `page@${q.offset}`);
				const all = savedRecords(q.filter_shortnames);
				const records =
					q.limit === 1
						? all
								.slice()
								.sort((a, b) => (a.uuid < b.uuid ? 1 : -1))
								.slice(0, 1)
						: all.slice(q.offset, q.offset + q.limit);
				return { status: 'success', records, attributes: { total: all.length } };
			}
			if (q.search) {
				searches.push(q.search);
				return { status: 'success', records: topics.slice(q.offset, q.offset + q.limit) };
			}
			return { status: 'success', records: follows.slice(q.offset, q.offset + q.limit) };
		},
		request: async (_type: string, record: any) => {
			writes.push(record);
			return w.respond?.(record) ?? { status: 'success' };
		}
	};
	const alerts = () =>
		writes
			.filter((r) => r.subpath.startsWith('/notifications/'))
			.map((r) => r.subpath.slice('/notifications/'.length));
	return { ctx, calls, writes, saved, alerts, folder, searches, searchReads, follows, topics };
}

const replyEvent = (folder: string, o: Record<string, unknown> = {}) => ({
	event_id: 'ev1',
	space_name: 'montada',
	subpath: `${folder}/t1`,
	shortname: 'r1',
	action_type: 'create',
	resource_type: 'content',
	schema_shortname: 'reply',
	user_shortname: 'carol',
	...o
});

const hook = (e: unknown, ctx: unknown) => plugin.hook!(e, ctx);

beforeEach(() => resetForTests());

describe('who is told', () => {
	it('followers and the owner without a record, never the replier; the replier follows', () => {
		expect(
			planRecipients({
				records: [
					{ member: 'bob', state: 'following' },
					{ member: 'dan', state: 'muted' },
					{ member: 'carol', state: 'following' }
				],
				owner: 'alice',
				replier: 'carol'
			})
		).toEqual({ recipients: ['alice', 'bob'], autoFollow: false });
		expect(
			planRecipients({
				records: [{ member: 'alice', state: 'muted' }],
				owner: 'alice',
				replier: 'zed'
			})
		).toEqual({ recipients: [], autoFollow: true });
	});

	it('reads follow records and mute lists as stored', () => {
		expect(
			followRows([
				{ subpath: '/follows/bob', attributes: { payload: { body: { state: 'following' } } } },
				{ subpath: '/follows/x/y', attributes: { payload: { body: { state: 'following' } } } },
				{ subpath: '/follows/eve', attributes: { payload: { body: { state: 'odd' } } } }
			])
		).toEqual([{ member: 'bob', state: 'following' }]);
		expect(mutedBy({ members: ['carol'] }, 'carol', 'general')).toBe(true);
		expect(mutedBy({ categories: ['general'] }, 'carol', 'general')).toBe(true);
		expect(mutedBy({ members: ['x'], categories: 'general' }, 'carol', 'general')).toBe(false);
		expect(alertShortname(REPLY_UUID)).toBe('fr_c58b30d57f6c478fa6212321e4df9f49');
	});
});

describe('the follow hook', () => {
	it('does nothing while follow alerts are off', async () => {
		const t = world({ settings: { features: { follow_alerts: false } } });
		expect(await hook(replyEvent(t.folder), t.ctx)).toEqual({ status: 'ok' });
		expect(t.calls).toEqual([]);
		expect(t.writes).toEqual([]);
	});

	it('alerts the followers and the owner, follows for the replier and stamps the status', async () => {
		const t = world({
			follows: [
				{ member: 'bob', state: 'following' },
				{ member: 'dan', state: 'muted' }
			]
		});
		expect(await hook(replyEvent(t.folder), t.ctx)).toEqual({ status: 'ok' });
		expect(t.alerts()).toEqual(['alice', 'bob']);
		const alert = t.writes.find((r) => r.subpath === '/notifications/bob');
		expect(alert.shortname).toBe(alertShortname(REPLY_UUID));
		expect(alert.attributes.payload).toEqual({
			content_type: 'json',
			schema_shortname: 'notification',
			body: {
				kind: 'follow_reply',
				actor: 'carol',
				target: { subpath: '/c/pub/general/t1', shortname: 'r1' },
				excerpt: 'Hi there',
				read: false
			}
		});
		const follow = t.writes.find((r) => r.subpath === '/follows/carol');
		expect(follow.shortname).toBe(KEY);
		expect(follow.attributes.payload.body).toMatchObject({
			thread_subpath: '/c/pub/general/t1',
			state: 'following'
		});
		expect(t.saved[0]).toMatchObject({
			subpath: '/settings',
			shortname: 'follow_status',
			owner_shortname: 'montada_notifier'
		});
		// a public tier needs no read check
		expect(t.calls).not.toContain('query');
	});

	it('leaves out members who ignore the replier or muted the category', async () => {
		const t = world({
			follows: [
				{ member: 'bob', state: 'following' },
				{ member: 'eve', state: 'following' },
				{ member: 'frank', state: 'following' }
			],
			mutes: { eve: { members: ['carol'] }, frank: { categories: ['general'] }, alice: {} }
		});
		await hook(replyEvent(t.folder), t.ctx);
		expect(t.alerts()).toEqual(['alice', 'bob']);
	});

	it('asks dmart, as each follower, whether they can read a thread in a members or staff tier', async () => {
		const t = world({
			tier: 'staff',
			follows: [
				{ member: 'bob', state: 'following' },
				{ member: 'mod', state: 'following' }
			],
			readers: ['mod']
		});
		await hook(replyEvent(t.folder), t.ctx);
		expect(t.alerts()).toEqual(['mod']);
		// staff-tier posts never travel as text
		expect(
			t.writes.find((r) => r.subpath === '/notifications/mod').attributes.payload.body.excerpt
		).toBe('');
	});

	it('counts an alert that exists already as sent, and answers an error when one fails', async () => {
		const exists = world({
			follows: [{ member: 'bob', state: 'following' }],
			respond: () => ({
				status: 'failed',
				error: { info: [{ failed: [{ error: 'entry exists', error_code: 400 }] }] }
			})
		});
		expect(await hook(replyEvent(exists.folder), exists.ctx)).toEqual({ status: 'ok' });

		const failing = world({
			follows: [{ member: 'bob', state: 'following' }],
			respond: (r) =>
				r.subpath === '/notifications/bob'
					? { status: 'failed', error: { code: 500, message: 'down' } }
					: { status: 'success' }
		});
		expect((await hook(replyEvent(failing.folder), failing.ctx)).status).toBe('error');
	});

	it('answers an error when the bot gets no token, so dmart delivers the reply again', async () => {
		const t = world({ follows: [{ member: 'bob', state: 'following' }], token: null });
		const first = await hook(replyEvent(t.folder), t.ctx);
		expect(first.status).toBe('error');
		expect(first.message).toMatch(/no token/);
		expect(t.writes).toEqual([]);
		// the redelivery, once the bot signs in again, tells them
		t.ctx.token = async () => 'tok';
		expect(await hook(replyEvent(t.folder), t.ctx)).toEqual({ status: 'ok' });
		expect(t.alerts()).toEqual(['alice', 'bob']);
	});

	it('works through a long follower list one batch per delivery, under the callback limit', async () => {
		const many = Array.from({ length: BATCH + 5 }, (_, i) => ({
			member: `m${String(i).padStart(3, '0')}`,
			state: 'following'
		}));
		const t = world({
			tier: 'mem',
			follows: many,
			readers: ['alice', ...many.map((m) => m.member)]
		});
		const first = await hook(replyEvent(t.folder), t.ctx);
		expect(first.status).toBe('error');
		expect(first.message).toMatch(new RegExp(`${BATCH} of ${BATCH + 6}`));
		expect(t.alerts()).toHaveLength(BATCH);
		expect(t.calls.length).toBeLessThan(CALLBACK_LIMIT);
		t.writes.length = 0;
		const second = await hook(replyEvent(t.folder), t.ctx);
		expect(second).toEqual({ status: 'ok' });
		// the rest: the owner (alice) sorts first, so the first batch ended at m098
		expect(t.alerts()).toEqual(['m099', 'm100', 'm101', 'm102', 'm103', 'm104']);
	});

	it('goes on after the last follower checked, however the list changed between deliveries', async () => {
		const many = Array.from({ length: BATCH + 5 }, (_, i) => ({
			member: `m${String(i).padStart(3, '0')}`,
			state: 'following'
		}));
		const t = world({ follows: many });
		expect((await hook(replyEvent(t.folder), t.ctx)).status).toBe('error');
		expect(t.alerts().at(-1)).toBe('m098');
		t.writes.length = 0;
		// two of the first batch unfollow, and someone who sorts before the rest follows
		t.follows.splice(0, 2);
		t.follows.push({
			shortname: KEY,
			subpath: '/follows/a000',
			attributes: { payload: { body: { state: 'following' } } }
		});
		expect(await hook(replyEvent(t.folder), t.ctx)).toEqual({ status: 'ok' });
		expect(t.alerts()).toEqual(['m099', 'm100', 'm101', 'm102', 'm103', 'm104']);
	});

	it('checks a batch again after a failed write, from where it began', async () => {
		const many = Array.from({ length: BATCH + 2 }, (_, i) => ({
			member: `m${String(i).padStart(3, '0')}`,
			state: 'following'
		}));
		let down = true;
		const t = world({
			follows: many,
			respond: (r) =>
				down && r.subpath === '/notifications/m050'
					? { status: 'failed', error: { code: 500, message: 'down' } }
					: { status: 'success' }
		});
		expect((await hook(replyEvent(t.folder), t.ctx)).message).toMatch(/failed/);
		down = false;
		t.writes.length = 0;
		expect((await hook(replyEvent(t.folder), t.ctx)).status).toBe('error');
		expect(t.alerts()).toContain('m050');
		expect(t.alerts()[0]).toBe('alice');
		t.writes.length = 0;
		expect(await hook(replyEvent(t.folder), t.ctx)).toEqual({ status: 'ok' });
		expect(t.alerts()).toEqual(['m099', 'm100', 'm101']);
	});

	it('takes a reply approved from the queue (moved in) and tells of its author, not the mover', async () => {
		const t = world({ follows: [{ member: 'bob', state: 'following' }] });
		const moved = replyEvent(t.folder, {
			action_type: 'move',
			user_shortname: 'mod1',
			attributes: { src_subpath: '/pending/carol/general/t1', src_shortname: 'r1' }
		});
		await hook(moved, t.ctx);
		expect(t.alerts()).toEqual(['alice', 'bob']);
		expect(t.writes[1].attributes.payload.body.actor).toBe('carol');
	});

	it('ignores moves inside /c, threads, deleted replies and other spaces', async () => {
		const t = world({ follows: [{ member: 'bob', state: 'following' }] });
		await hook(
			replyEvent(t.folder, { action_type: 'move', attributes: { src_subpath: '/c/pub/old/t1' } }),
			t.ctx
		);
		await hook(
			replyEvent(t.folder, { subpath: t.folder, schema_shortname: 'thread_discussion' }),
			t.ctx
		);
		await hook(replyEvent(t.folder, { space_name: 'other' }), t.ctx);
		expect(t.writes).toEqual([]);
		const d = world({ follows: [{ member: 'bob', state: 'following' }], reply: { deleted: true } });
		await hook(replyEvent(d.folder), d.ctx);
		expect(d.writes).toEqual([]);
	});
});

const threadEvent = (folder: string, o: Record<string, unknown> = {}) => ({
	space_name: 'montada',
	subpath: folder,
	shortname: 't1',
	action_type: 'create',
	resource_type: 'content',
	schema_shortname: 'thread_discussion',
	user_shortname: 'alice',
	...o
});

describe('who is told of a new thread', () => {
	it('members following its category or a followable tag, never its author; the category wins', () => {
		const rows = topicRows([
			{
				subpath: '/follows/bob',
				attributes: {
					payload: { body: { kind: 'category', target: 'general', state: 'following' } }
				}
			},
			{
				subpath: '/follows/bob',
				attributes: { payload: { body: { kind: 'tag', target: 'plans', state: 'following' } } }
			},
			{
				subpath: '/follows/eve',
				attributes: { payload: { body: { kind: 'tag', target: 'plans', state: 'following' } } }
			},
			{
				subpath: '/follows/zed',
				attributes: { payload: { body: { kind: 'tag', target: 'other', state: 'following' } } }
			},
			{
				subpath: '/follows/alice',
				attributes: {
					payload: { body: { kind: 'category', target: 'general', state: 'following' } }
				}
			},
			{
				subpath: '/follows/old',
				attributes: { payload: { body: { kind: 'category', target: 'general', state: 'muted' } } }
			},
			{
				subpath: '/follows/x/y',
				attributes: {
					payload: { body: { kind: 'category', target: 'general', state: 'following' } }
				}
			},
			{
				subpath: '/follows/t',
				attributes: {
					payload: { body: { thread_subpath: '/c/pub/general/t1', state: 'following' } }
				}
			}
		]);
		expect(rows.map((r) => r.member)).toEqual(['bob', 'bob', 'eve', 'zed', 'alice']);
		expect(
			planTopicRecipients({ rows, category: 'general', tags: ['plans'], author: 'alice' })
		).toEqual([
			{ member: 'bob', via: 'category' },
			{ member: 'eve', via: 'tag' }
		]);
	});

	it('looks for followable targets only; the old tag rule never reaches a search', () => {
		expect(followableTags(['plans', 'c++', 'plans', 'null', 'خطط'])).toEqual(['plans', 'خطط']);
		expect(followableTags('plans')).toEqual([]);
		expect(topicSearch('general', ['plans', 'c++'])).toBe(
			'@payload.body.state:following @payload.body.kind:category|tag @payload.body.target:general|plans'
		);
		expect(topicSearch('Bad Key', [])).toBe('');
		expect(threadAlertShortname(THREAD_UUID)).toBe(`ft_${KEY}`);
		expect(titleExcerpt('  A  long\ttitle ')).toBe('A long title');
		expect(titleExcerpt('x'.repeat(200))).toHaveLength(140);
	});
});

describe('the new-thread hook', () => {
	const followers = [
		{ member: 'bob', kind: 'category', target: 'general' },
		{ member: 'eve', kind: 'tag', target: 'plans' },
		{ member: 'alice', kind: 'tag', target: 'plans' }
	];

	it('alerts the category and tag followers once each, naming the author and the title', async () => {
		const t = world({ topics: followers });
		expect(await hook(threadEvent(t.folder), t.ctx)).toEqual({ status: 'ok' });
		expect(t.alerts()).toEqual(['bob', 'eve']);
		const toBob = t.writes.find((r) => r.subpath === '/notifications/bob');
		expect(toBob.shortname).toBe(`ft_${KEY}`);
		expect(toBob.attributes.payload).toEqual({
			content_type: 'json',
			schema_shortname: 'notification',
			body: {
				kind: 'follow_thread',
				actor: 'alice',
				target: { subpath: '/c/pub/general', shortname: 't1' },
				excerpt: 'Plans for the week',
				via: 'category',
				read: false
			}
		});
		expect(
			t.writes.find((r) => r.subpath === '/notifications/eve').attributes.payload.body.via
		).toBe('tag');
		expect(t.searches).toEqual([
			'@payload.body.state:following @payload.body.kind:category|tag @payload.body.target:general|plans'
		]);
		// nobody follows on anyone's behalf for a thread
		expect(t.writes.filter((r) => r.subpath.startsWith('/follows/'))).toEqual([]);
		expect(t.saved[0]).toMatchObject({ shortname: 'follow_status' });
	});

	it('writes nothing before Update forum brought the marker, or while follow alerts are off', async () => {
		const early = world({ topics: followers, marker: false });
		expect(await hook(threadEvent(early.folder), early.ctx)).toEqual({ status: 'ok' });
		expect(early.writes).toEqual([]);
		const off = world({ topics: followers, settings: { features: { follow_alerts: false } } });
		expect(await hook(threadEvent(off.folder), off.ctx)).toEqual({ status: 'ok' });
		expect(off.writes).toEqual([]);
		expect(off.calls).toEqual([]);
	});

	it('leaves out members who ignore the author or muted the category, and readers who can’t read it', async () => {
		const muted = world({
			topics: [...followers, { member: 'frank', kind: 'tag', target: 'plans' }],
			mutes: { bob: { members: ['alice'] }, frank: { categories: ['general'] } }
		});
		await hook(threadEvent(muted.folder), muted.ctx);
		expect(muted.alerts()).toEqual(['eve']);

		const staff = world({ tier: 'staff', topics: followers, readers: ['eve'] });
		await hook(threadEvent(staff.folder), staff.ctx);
		expect(staff.alerts()).toEqual(['eve']);
		// staff-tier titles never travel
		expect(staff.writes[0].attributes.payload.body.excerpt).toBe('');
	});

	it('takes a thread approved from the queue (moved in), naming its author, not the mover', async () => {
		const t = world({ topics: followers });
		await hook(
			threadEvent(t.folder, {
				action_type: 'move',
				user_shortname: 'mod1',
				attributes: { src_subpath: '/pending/alice/general', src_shortname: 't1' }
			}),
			t.ctx
		);
		expect(t.alerts()).toEqual(['bob', 'eve']);
		expect(t.writes[0].attributes.payload.body.actor).toBe('alice');
	});

	it('ignores a thread moved between categories, a deleted one and a record that is no thread', async () => {
		const moved = world({ topics: followers });
		await hook(
			threadEvent(moved.folder, {
				action_type: 'move',
				attributes: { src_subpath: '/c/pub/old', src_shortname: 't1' }
			}),
			moved.ctx
		);
		expect(moved.writes).toEqual([]);
		const deleted = world({ topics: followers, thread: { deleted: true } });
		await hook(threadEvent(deleted.folder), deleted.ctx);
		expect(deleted.writes).toEqual([]);
		const odd = world({ topics: followers });
		await hook(threadEvent(odd.folder, { shortname: 'nothing' }), odd.ctx);
		expect(odd.writes).toEqual([]);
	});

	it('answers an error when the bot gets no token, so dmart delivers the thread again', async () => {
		const t = world({
			topics: [{ member: 'bob', kind: 'category', target: 'general' }],
			token: null
		});
		const first = await hook(threadEvent(t.folder), t.ctx);
		expect(first.status).toBe('error');
		expect(t.writes).toEqual([]);
		t.ctx.token = async () => 'tok';
		expect(await hook(threadEvent(t.folder), t.ctx)).toEqual({ status: 'ok' });
		expect(t.alerts()).toEqual(['bob']);
	});

	it('works through a crowd one batch per delivery, under the callback limit', async () => {
		const many = Array.from({ length: BATCH + 3 }, (_, i) => ({
			member: `m${String(i).padStart(3, '0')}`,
			kind: 'category',
			target: 'general'
		}));
		const t = world({ tier: 'mem', topics: many, readers: many.map((m) => m.member) });
		const first = await hook(threadEvent(t.folder), t.ctx);
		expect(first.status).toBe('error');
		expect(t.alerts()).toHaveLength(BATCH);
		expect(t.calls.length).toBeLessThan(CALLBACK_LIMIT);
		t.writes.length = 0;
		t.calls.length = 0;
		expect(await hook(threadEvent(t.folder), t.ctx)).toEqual({ status: 'ok' });
		expect(t.alerts()).toEqual(['m100', 'm101', 'm102']);
	});
});

describe('the new-thread hook and saved searches (round 3)', () => {
	// the thread: "Plans  for\nthe week", tags plans and c++, in pub/general, by alice
	const searchers = [
		{ member: 'bob', body: { query: 'week PLANS' } },
		{ member: 'eve', body: { query: 'plans', category: 'general' } },
		{ member: 'fay', body: { query: 'plans', category: 'other' } },
		{ member: 'gus', body: { query: 'week', tag: 'plans' } },
		{ member: 'hal', body: { query: 'holiday' } },
		{ member: 'alice', body: { query: 'plans' } }
	];

	it('alerts the members a saved search of theirs matches, naming the author, the title and the words', async () => {
		const t = world({ topics: [], saved: searchers });
		expect(await hook(threadEvent(t.folder), t.ctx)).toEqual({ status: 'ok' });
		expect(t.alerts()).toEqual(['bob', 'eve', 'gus']);
		const toBob = t.writes.find((r) => r.subpath === '/notifications/bob');
		expect(toBob.shortname).toBe(`ft_${KEY}`);
		expect(toBob.attributes.payload.body).toEqual({
			kind: 'follow_search',
			actor: 'alice',
			target: { subpath: '/c/pub/general', shortname: 't1' },
			excerpt: 'Plans for the week',
			query: 'week PLANS',
			read: false
		});
	});

	it('one alert per thread and member: a category or tag follow wins over a search', async () => {
		const t = world({
			topics: [
				{ member: 'bob', kind: 'category', target: 'general' },
				{ member: 'zed', kind: 'tag', target: 'plans' }
			],
			saved: searchers
		});
		await hook(threadEvent(t.folder), t.ctx);
		expect(t.alerts()).toEqual(['bob', 'eve', 'gus', 'zed']);
		const body = (m: string) =>
			t.writes.find((r) => r.subpath === `/notifications/${m}`).attributes.payload.body;
		expect(body('bob')).toMatchObject({ kind: 'follow_thread', via: 'category' });
		expect(body('bob').query).toBeUndefined();
		expect(body('eve')).toMatchObject({ kind: 'follow_search', query: 'plans' });
		// one name for every new-thread alert of this thread
		expect(new Set(t.writes.map((r) => r.shortname))).toEqual(new Set([`ft_${KEY}`]));
	});

	it('leaves out who ignores the author or muted the category, and who can’t read it', async () => {
		const muted = world({
			topics: [],
			saved: searchers,
			mutes: { bob: { members: ['alice'] }, eve: { categories: ['general'] } }
		});
		await hook(threadEvent(muted.folder), muted.ctx);
		expect(muted.alerts()).toEqual(['gus']);
		const staff = world({ tier: 'staff', topics: [], saved: searchers, readers: ['gus'] });
		await hook(threadEvent(staff.folder), staff.ctx);
		expect(staff.alerts()).toEqual(['gus']);
		expect(staff.writes[0].attributes.payload.body.excerpt).toBe('');
	});

	it('each kind waits for its own marker', async () => {
		const early = world({
			topics: [{ member: 'zed', kind: 'tag', target: 'plans' }],
			saved: searchers,
			searchMarker: false
		});
		await hook(threadEvent(early.folder), early.ctx);
		expect(early.alerts()).toEqual(['zed']);
		expect(early.searchReads).toEqual([]);
		const onlySearches = world({
			topics: [{ member: 'zed', kind: 'tag', target: 'plans' }],
			saved: searchers,
			marker: false
		});
		await hook(threadEvent(onlySearches.folder), onlySearches.ctx);
		expect(onlySearches.alerts()).toEqual(['bob', 'eve', 'gus']);
		expect(onlySearches.searches).toEqual([]);
		// a thread without a followable tag still reaches the searchers
		const odd = world({ topics: [], saved: searchers, thread: { tags: ['c++'] } });
		await hook(threadEvent(odd.folder), odd.ctx);
		expect(odd.alerts()).toEqual(['bob', 'eve']);
	});

	it('reads only the slots fs_0 … fs_9: records under other names crowd out no one', async () => {
		const flood = Array.from({ length: 30 }, (_, i) => ({
			member: 'spam',
			name: `fs_x${i}`,
			body: { query: 'plans' }
		}));
		const t = world({
			topics: [],
			saved: [...flood, ...searchers, { member: 'ivy', name: 'fs_10', body: { query: 'week' } }]
		});
		await hook(threadEvent(t.folder), t.ctx);
		expect(t.alerts()).toEqual(['bob', 'eve', 'gus']);
		// the look at what changed asks for the same names
		const looks: any[] = [];
		const q = t.ctx.query;
		(t.ctx as any).query = async (x: any) => {
			if (x.search === SAVED_SEARCHES) looks.push(x);
			return q(x);
		};
		await hook(threadEvent(t.folder, { event_id: 'ev2' }), t.ctx);
		expect(looks[0].filter_shortnames).toEqual(SEARCH_SLOTS);
		expect(SEARCH_SLOTS).toEqual(Array.from({ length: 10 }, (_, i) => `fs_${i}`));
	});

	it('reads the saved searches again only when one was saved or removed, or after a while', async () => {
		const t = world({ topics: [], saved: [...searchers] });
		await hook(threadEvent(t.folder), t.ctx);
		expect(t.searchReads).toEqual(['look', 'page@0']);
		t.searchReads.length = 0;
		await hook(threadEvent(t.folder, { event_id: 'ev2' }), t.ctx);
		expect(t.searchReads).toEqual(['look']); // nothing changed: the list read is used
		// a new saved search is seen at once
		const ivy = { member: 'ivy', body: { query: 'week' } };
		const more = world({ topics: [], saved: [...searchers, ivy] });
		await hook(threadEvent(more.folder, { event_id: 'ev3' }), more.ctx);
		expect(more.searchReads).toEqual(['look', 'page@0']);
		expect(more.alerts()).toContain('ivy');
		// and after SEARCHES_TTL_MS the list is read again anyway
		const late = world({ topics: [], saved: [...searchers, ivy] });
		late.ctx.now = () => Date.now() + SEARCHES_TTL_MS + 1;
		await hook(threadEvent(late.folder, { event_id: 'ev4' }), late.ctx);
		expect(late.searchReads).toEqual(['look', 'page@0']);
	});

	it('works through many matching searchers one batch per delivery, under the callback limit', async () => {
		const many = Array.from({ length: BATCH + 3 }, (_, i) => ({
			member: `m${String(i).padStart(3, '0')}`,
			body: { query: 'plans' }
		}));
		const t = world({ tier: 'mem', topics: [], saved: many, readers: many.map((m) => m.member) });
		const first = await hook(threadEvent(t.folder), t.ctx);
		expect(first.status).toBe('error');
		expect(t.alerts()).toHaveLength(BATCH);
		expect(t.calls.length).toBeLessThan(CALLBACK_LIMIT);
		t.writes.length = 0;
		expect(await hook(threadEvent(t.folder), t.ctx)).toEqual({ status: 'ok' });
		expect(t.alerts()).toEqual(['m100', 'm101', 'm102']);
	});

	it('reads the saved searches page by page, and no more than SEARCHES_MAX of them', async () => {
		const many = (n: number, match: (i: number) => boolean) =>
			Array.from({ length: n }, (_, i) => ({
				member: `m${String(i).padStart(4, '0')}`,
				body: { query: match(i) ? 'plans' : 'holiday' }
			}));
		const paged = world({ topics: [], saved: many(1_200, (i) => i === 1_199) });
		expect(await hook(threadEvent(paged.folder), paged.ctx)).toEqual({ status: 'ok' });
		expect(paged.searchReads).toEqual(['look', 'page@0', 'page@500', 'page@1000']);
		expect(paged.alerts()).toEqual(['m1199']); // found on the last page

		resetForTests();
		const logs: string[] = [];
		const capped = world({ topics: [], saved: many(SEARCHES_MAX + 1, (i) => i === SEARCHES_MAX) });
		(capped.ctx as any).log = (m: string) => logs.push(m);
		expect(await hook(threadEvent(capped.folder, { event_id: 'ev9' }), capped.ctx)).toEqual({
			status: 'ok'
		});
		expect(capped.searchReads).toHaveLength(1 + SEARCHES_MAX / 500);
		expect(capped.searchReads.at(-1)).toBe(`page@${SEARCHES_MAX - 500}`);
		// the one past the cap is never read: nobody is told, and the log says why
		expect(capped.alerts()).toEqual([]);
		expect(logs.some((m) => m.includes(`${SEARCHES_MAX} saved searches`))).toBe(true);
	});

	it('fails the delivery when the saved searches can’t be read, so dmart delivers it again', async () => {
		const t = world({ topics: [], saved: searchers });
		const query = t.ctx.query;
		(t.ctx as any).query = async (q: any) =>
			q.search === SAVED_SEARCHES
				? { status: 'failed', records: [], error: { message: 'down' } }
				: query(q);
		await expect(hook(threadEvent(t.folder), t.ctx)).rejects.toThrow(/saved searches/);
		expect(t.writes).toEqual([]);
	});
});
