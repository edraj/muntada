// What you missed's reads (round 3): one search per readable scope per section, the follow group
// naming only what can be in that scope (and no search at all when nothing can), the member's own
// threads, deleted ones and mutes left out, an epoch-ms window, and the ranking by replies +
// reactions (the thread's and its replies'), the newest first among equals, Popular without what
// New in what you follow shows.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Thread, TopicFollow } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: { query: vi.fn() },
	statsByScope: vi.fn()
}));
vi.mock('$lib/dmart/client', () => h.client);
vi.mock('./threads', async (orig) => ({
	...(await orig<typeof import('./threads')>()),
	statsByScope: h.statsByScope
}));

import {
	MISSED_SCAN,
	MISSED_SHOWN,
	followClause,
	followedCount,
	followedKey,
	followedSince,
	missedDigest,
	rankMissed,
	reactionCounts,
	startedSince,
	type MissedInput
} from './missed';
import { NO_LIST_MUTES } from './mutes';

const FROM = new Date('2026-12-08T09:00:00Z');
const CATS: Record<string, { key: string; tier: 'pub' | 'mem' }> = {
	general: { key: 'general', tier: 'pub' },
	news: { key: 'news', tier: 'pub' },
	lounge: { key: 'lounge', tier: 'mem' },
	team: { key: 'team', tier: 'staff' as never }
};
const follow = (kind: 'category' | 'tag', target: string): TopicFollow => ({
	key: `${kind}-${target}`,
	kind,
	target,
	since: new Date('2026-01-01T00:00:00Z')
});

function input(o: Partial<MissedInput> = {}): MissedInput {
	return {
		me: 'bob',
		scopes: ['/c/pub', '/c/mem'],
		from: FROM,
		topics: [follow('category', 'general'), follow('category', 'lounge'), follow('tag', 'trips')],
		categoryOf: (k) => CATS[k],
		mutes: NO_LIST_MUTES,
		...o
	};
}

let n = 0;
function thr(
	cat: string,
	o: { owner?: string; created?: Date; deleted?: boolean; tier?: string } = {}
): Thread {
	n++;
	const tier = o.tier ?? CATS[cat]?.tier ?? 'pub';
	return {
		uuid: `u${n}`,
		ref: { subpath: `/c/${tier}/${cat}`, shortname: `t${n}` },
		shortname: `t${n}`,
		tier,
		category: cat,
		postType: 'discussion',
		owner: o.owner ?? 'ann',
		createdAt: o.created ?? new Date(FROM.getTime() + n * 60_000),
		updatedAt: new Date(0),
		body: { title: `T${n}`, tags: [], pinned: false, locked: false, deleted: !!o.deleted }
	} as unknown as Thread;
}
const record = (t: Thread) => ({
	resource_type: 'content',
	uuid: t.uuid,
	shortname: t.shortname,
	subpath: t.ref.subpath.slice(1),
	attributes: {
		owner_shortname: t.owner,
		created_at: t.createdAt.toISOString(),
		payload: { schema_shortname: 'thread_discussion', body: t.body }
	}
});
const pathOf = (t: Thread) => `${t.ref.subpath}/${t.shortname}`;

type Q = { type?: string; subpath: string; search?: string; limit?: number };
const calls = () => h.client.query.mock.calls.map((c) => c[0] as Q);
const searches = () => calls().filter((q) => (q.type ?? 'search') === 'search');

beforeEach(() => {
	vi.resetAllMocks();
	n = 0;
	h.client.query.mockResolvedValue({ records: [], total: 0 });
	h.statsByScope.mockResolvedValue(new Map());
});

describe('followClause', () => {
	it('names the followed categories of the scope and every followed tag, in one group', () => {
		const i = input();
		expect(followClause('/c/pub', i)).toBe('(@subpath:/c/pub/general or @payload.body.tags:trips)');
		expect(followClause('/c/mem', i)).toBe('(@subpath:/c/mem/lounge or @payload.body.tags:trips)');
	});

	it('is null where nothing followed can be: that scope is not asked at all', () => {
		const i = input({ topics: [follow('category', 'general')] });
		expect(followClause('/c/mem', i)).toBeNull();
		expect(followClause('/c/pub', input({ topics: [] }))).toBeNull();
		expect(followClause('/c/pub', input({ topics: null }))).toBeNull();
	});

	it('names a category where the forum has it now, a custom-role scope too', () => {
		const i = input({
			scopes: ['/c/pub', '/c/staff/team'],
			topics: [follow('category', 'team'), follow('category', 'gone')]
		});
		expect(followClause('/c/staff/team', i)).toBe('(@subpath:/c/staff/team)');
		expect(followClause('/c/pub', i)).toBeNull();
	});

	it('leaves out muted categories and tags the rules refuse', () => {
		const i = input({
			topics: [
				follow('category', 'general'),
				follow('category', 'news'),
				follow('tag', 'c++'),
				follow('tag', 'ok-tag')
			],
			mutes: { members: [], categories: [{ tier: 'pub', key: 'general' }] }
		});
		expect(followClause('/c/pub', i)).toBe('(@subpath:/c/pub/news or @payload.body.tags:ok-tag)');
	});
});

describe('followedSince', () => {
	it('reads one search per scope that can hold a follow, and adds up their totals', async () => {
		const a = thr('general');
		const b = thr('lounge');
		h.client.query.mockImplementation(async (q: Q) =>
			q.subpath === '/c/pub'
				? { records: [record(a)], total: 4 }
				: { records: [record(b)], total: 1 }
		);
		const got = await followedSince(input());
		expect(got.total).toBe(5);
		expect(got.threads.map(pathOf)).toEqual([pathOf(a), pathOf(b)]);
		expect(calls().map((q) => q.subpath)).toEqual(['/c/pub', '/c/mem']);
		const [pub] = calls();
		expect(pub.search).toContain('@payload.schema_shortname:thread_*');
		expect(pub.search).toContain('-@payload.body.deleted:true');
		expect(pub.search).toContain(`@created_at:[${FROM.getTime()} `);
		expect(pub.search).toContain('(@subpath:/c/pub/general or @payload.body.tags:trips)');
		expect(pub.search).toContain('-@owner_shortname:bob');
		expect(pub).toMatchObject({
			retrieve_total: true,
			sort_by: 'created_at',
			sort_type: 'descending',
			limit: MISSED_SCAN
		});
	});

	it('reads nothing without follows', async () => {
		expect(await followedSince(input({ topics: [] }))).toEqual({ threads: [], total: 0 });
		expect(h.client.query).not.toHaveBeenCalled();
	});

	it('leaves out ignored members and muted categories in the search, and the scope of a muted one', async () => {
		await followedSince(
			input({
				scopes: ['/c/pub', '/c/mem/lounge'],
				topics: [follow('tag', 'trips')],
				mutes: { members: ['troll'], categories: [{ tier: 'mem', key: 'lounge' }] }
			})
		);
		expect(calls().map((q) => q.subpath)).toEqual(['/c/pub']);
		expect(calls()[0].search).toContain('-@owner_shortname:troll');
		expect(calls()[0].search).toContain('-@subpath:/c/mem/lounge');
	});

	it('drops what the search let through: deleted, own, ignored', async () => {
		const keep = thr('general');
		h.client.query.mockResolvedValueOnce({
			records: [
				record(keep),
				record(thr('general', { deleted: true })),
				record(thr('general', { owner: 'bob' })),
				record(thr('general', { owner: 'troll' }))
			],
			total: 4
		});
		const got = await followedSince(
			input({
				topics: [follow('category', 'general')],
				mutes: { members: ['troll'], categories: [] }
			})
		);
		expect(got.threads.map(pathOf)).toEqual([pathOf(keep)]);
	});
});

describe('followedCount', () => {
	it('counts the same searches, with no records read', async () => {
		h.client.query.mockImplementation(async (q: Q) => ({
			records: [],
			total: q.subpath === '/c/pub' ? 3 : 2
		}));
		expect(await followedCount(input())).toBe(5);
		expect(calls().map((q) => [q.type, q.subpath])).toEqual([
			['counters', '/c/pub'],
			['counters', '/c/mem']
		]);
		expect(calls()[0].search).toContain('(@subpath:/c/pub/general or @payload.body.tags:trips)');
		expect(calls()[0].search).toContain('-@owner_shortname:bob');
	});

	it('reads nothing without follows', async () => {
		expect(await followedCount(input({ topics: [] }))).toBe(0);
		expect(h.client.query).not.toHaveBeenCalled();
	});
});

describe('startedSince', () => {
	it('reads one search per readable scope, without a follow group', async () => {
		await startedSince(input());
		expect(searches().map((q) => q.subpath)).toEqual(['/c/pub', '/c/mem']);
		for (const q of searches()) {
			expect(q.search).not.toContain(' or ');
			expect(q.search).toContain('-@owner_shortname:bob');
			expect(q.limit).toBe(MISSED_SCAN);
		}
	});
});

describe('reactionCounts', () => {
	it('adds up a thread’s own reactions and its replies’, one aggregation per scope', async () => {
		const a = thr('general');
		const b = thr('lounge');
		h.client.query.mockImplementation(async (q: Q) =>
			q.subpath === '/c/pub'
				? {
						records: [
							{ attributes: { subpath: pathOf(a), n: 2 } },
							{ attributes: { subpath: `${pathOf(a)}/r1`, n: 3 } },
							// a namesake the subtree pattern let through: not asked for
							{ attributes: { subpath: '/c/pub/genxral/t1', n: 9 } }
						]
					}
				: { records: [{ attributes: { subpath: pathOf(b).slice(1), n: 1 } }] }
		);
		const got = await reactionCounts(['/c/pub', '/c/mem'], [a, b]);
		expect(got).toEqual(
			new Map([
				[pathOf(a), 5],
				[pathOf(b), 1]
			])
		);
		expect(calls()).toHaveLength(2);
		expect(calls()[0]).toMatchObject({
			type: 'attachments_aggregation',
			subpath: '/c/pub',
			filter_types: ['reaction'],
			search: `@subpath:${pathOf(a)}|${pathOf(a)}/*`
		});
	});
});

describe('rankMissed', () => {
	it('ranks by score, the newest first among equals, each once, at most the limit', () => {
		const old = thr('general');
		const busy = thr('general');
		const fresh = thr('general');
		const score = (t: Thread) => (t === busy ? 7 : 0);
		const got = rankMissed([old, busy, fresh, busy], score, 10);
		expect(got.map((x) => x.thread)).toEqual([busy, fresh, old]);
		expect(rankMissed([old, busy, fresh], score, 1).map((x) => x.thread)).toEqual([busy]);
		expect(
			rankMissed([old, busy], score, 10, new Set([pathOf(busy)])).map((x) => x.thread)
		).toEqual([old]);
	});
});

describe('missedDigest', () => {
	it('ranks both sections by replies + reactions; Popular leaves out what the first shows', async () => {
		const followedA = thr('general');
		const followedB = thr('general');
		const elsewhere = thr('news');
		const quiet = thr('news');
		h.client.query.mockImplementation(async (q: Q) => {
			if (q.type === 'attachments_aggregation')
				return {
					records:
						q.subpath === '/c/pub' ? [{ attributes: { subpath: pathOf(elsewhere), n: 4 } }] : []
				};
			if (q.subpath !== '/c/pub') return { records: [], total: 0 };
			// the follow search has the group; the other reads every new thread
			return q.search?.includes(' or ') || q.search?.includes('(@')
				? { records: [record(followedB), record(followedA)], total: 2 }
				: {
						records: [quiet, elsewhere, followedB, followedA].map(record),
						total: 4
					};
		});
		h.statsByScope.mockResolvedValue(
			new Map([
				[pathOf(followedA), { replies: 3 }],
				[pathOf(elsewhere), { replies: 1 }]
			])
		);
		const got = await missedDigest(input({ topics: [follow('category', 'general')] }));
		expect(got.followed?.map((x) => x.thread.shortname)).toEqual([
			followedA.shortname,
			followedB.shortname
		]);
		expect(got.popular.map((x) => x.thread.shortname)).toEqual([
			elsewhere.shortname,
			quiet.shortname
		]);
		// one stats read for the threads of both sections
		expect(h.statsByScope).toHaveBeenCalledTimes(1);
		expect(h.statsByScope.mock.calls[0][1]).toHaveLength(4);
		// per scope: the follow search (only where a follow can be) and the new threads' search
		expect(
			searches()
				.map((q) => q.subpath)
				.sort()
		).toEqual(['/c/mem', '/c/pub', '/c/pub']);
	});

	it('has no first section without category and tag follows, and an empty one with none followed', async () => {
		expect((await missedDigest(input({ topics: null }))).followed).toBeNull();
		expect((await missedDigest(input({ topics: [] }))).followed).toEqual([]);
		expect(searches().every((q) => !q.search?.includes('(@'))).toBe(true);
	});

	it('shows at most MISSED_SHOWN in each', async () => {
		const many = Array.from({ length: 25 }, () => thr('news'));
		h.client.query.mockImplementation(async (q: Q) =>
			q.type === 'attachments_aggregation' || q.subpath !== '/c/pub'
				? { records: [], total: 0 }
				: { records: many.map(record), total: 25 }
		);
		const got = await missedDigest(input({ topics: null }));
		expect(got.popular).toHaveLength(MISSED_SHOWN);
	});
});

describe('followedKey', () => {
	it('changes with what the read depends on, not with the follows’ order', () => {
		const a = input();
		const b = input({ topics: [...(a.topics ?? [])].reverse() });
		expect(followedKey(a)).toBe(followedKey(b));
		expect(followedKey(input({ from: new Date(FROM.getTime() + 1) }))).not.toBe(followedKey(a));
		expect(followedKey(input({ scopes: ['/c/pub'] }))).not.toBe(followedKey(a));
		expect(followedKey(input({ mutes: { members: ['troll'], categories: [] } }))).not.toBe(
			followedKey(a)
		);
	});
});
