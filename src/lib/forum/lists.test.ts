import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FollowRecord, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: { query: vi.fn(), patch: vi.fn() },
	latestPage: vi.fn(),
	statsByScope: vi.fn(),
	fetchReads: vi.fn(),
	listFollowing: vi.fn(),
	recentByUser: vi.fn()
}));
vi.mock('$lib/dmart/client', () => h.client);
vi.mock('./threads', async (orig) => ({
	...(await orig<typeof import('./threads')>()),
	latestPage: h.latestPage,
	statsByScope: h.statsByScope
}));
vi.mock('./reads', async (orig) => ({
	...(await orig<typeof import('./reads')>()),
	fetchReads: h.fetchReads
}));
vi.mock('./follows', () => ({ listFollowing: h.listFollowing }));
vi.mock('./userPosts', () => ({ recentByUser: h.recentByUser }));

import {
	FOLLOWING_PAGE,
	TOPIC_THREADS_MAX,
	activeToday,
	followingPage,
	followingSlice,
	formatCount,
	listFoot,
	pinnedFirst,
	pinnedLatest,
	topWeekPage,
	topicThreads
} from './lists';

const now = new Date('2026-11-17T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

const KEY = (n: number) => String(n).padStart(32, '0');
function thr(n: number, o: { owner?: string; pinned?: boolean; created?: Date } = {}): Thread {
	return {
		uuid: KEY(n),
		ref: { subpath: '/c/pub/general', shortname: `t${n}` },
		shortname: `t${n}`,
		tier: 'pub',
		category: 'general',
		postType: 'discussion',
		owner: o.owner ?? 'bob',
		createdAt: o.created ?? daysAgo(2),
		updatedAt: new Date(0),
		body: { title: `T${n}`, pinned: o.pinned ?? false, locked: false, deleted: false }
	} as Thread;
}
const threadRecord = (t: Thread) => ({
	resource_type: 'content',
	uuid: t.uuid,
	shortname: t.shortname,
	subpath: t.ref.subpath,
	attributes: {
		owner_shortname: t.owner,
		created_at: t.createdAt.toISOString(),
		payload: { schema_shortname: 'thread_discussion', body: t.body }
	}
});

beforeEach(() => {
	vi.resetAllMocks();
	h.fetchReads.mockResolvedValue(new Map());
	h.listFollowing.mockResolvedValue([]);
	h.recentByUser.mockResolvedValue({ threads: [], replies: [] });
	h.statsByScope.mockResolvedValue(new Map());
	h.client.query.mockResolvedValue({ records: [], total: 0 });
});

const pathOf = (t: Thread) => `${t.ref.subpath}/${t.ref.shortname}`;

describe('formatCount', () => {
	it('caps at 99+', () => {
		expect(formatCount(0)).toBe('0');
		expect(formatCount(99)).toBe('99');
		expect(formatCount(100)).toBe('99+');
	});
});

describe('pinnedFirst', () => {
	it('moves pinned items up and keeps the order inside each group', () => {
		const xs = [thr(1), thr(2, { pinned: true }), thr(3), thr(4, { pinned: true }), thr(5)].map(
			(thread) => ({ thread })
		);
		expect(pinnedFirst(xs).map((x) => x.thread.shortname)).toEqual(['t2', 't4', 't1', 't3', 't5']);
	});
});

describe('followingPage', () => {
	const rec = (t: Thread): FollowRecord => ({
		key: threadKey(t),
		threadSubpath: `${t.ref.subpath}/${t.ref.shortname}`,
		state: 'following',
		since: now
	});
	const threadKey = (t: Thread) => t.uuid;

	/** query answers: follows folder (muted ones), else the category's threads by shortname. */
	function dmart(threads: Thread[], muted: Thread[] = []) {
		h.client.query.mockImplementation(
			async (q: { subpath: string; filter_shortnames?: string[] }) => {
				if (q.subpath.startsWith('/follows/')) {
					return {
						records: muted
							.filter((t) => q.filter_shortnames?.includes(t.uuid))
							.map((t) => ({
								shortname: t.uuid,
								attributes: { payload: { body: { state: 'muted' } } }
							}))
					};
				}
				return {
					records: threads
						.filter((t) => q.filter_shortnames?.includes(t.shortname))
						.filter((t) => t.ref.subpath.startsWith(q.subpath))
						.map(threadRecord)
				};
			}
		);
		h.statsByScope.mockImplementation(async (_s: unknown, ts: Thread[]) => {
			return new Map(ts.map((t, i) => [pathOf(t), { replies: 1, lastActivity: daysAgo(i + 1) }]));
		});
	}

	it('lists followed threads and the ones the member owns', async () => {
		const followed = thr(1, { owner: 'bob' });
		const mine = thr(2, { owner: 'alice' });
		h.listFollowing.mockResolvedValue([rec(followed)]);
		h.recentByUser.mockResolvedValue({ threads: [mine], replies: [] });
		dmart([followed, mine]);
		const items = await followingPage('alice', ['/c/pub']);
		expect(items.map((i) => i.thread.shortname).sort()).toEqual(['t1', 't2']);
		// the owned threads only: their replies would be read and thrown away
		expect(h.recentByUser).toHaveBeenCalledWith('alice', ['/c/pub'], expect.any(Number), {
			replies: false
		});
	});

	it('leaves out an owned thread the member muted', async () => {
		const mine = thr(2, { owner: 'alice' });
		const kept = thr(3, { owner: 'alice' });
		h.recentByUser.mockResolvedValue({ threads: [mine, kept], replies: [] });
		dmart([mine, kept], [mine]);
		const items = await followingPage('alice', ['/c/pub']);
		expect(items.map((i) => i.thread.shortname)).toEqual(['t3']);
	});

	it('lists an owned thread once when it is also followed', async () => {
		const mine = thr(2, { owner: 'alice' });
		h.listFollowing.mockResolvedValue([rec(mine)]);
		h.recentByUser.mockResolvedValue({ threads: [mine], replies: [] });
		dmart([mine]);
		expect(await followingPage('alice', ['/c/pub'])).toHaveLength(1);
	});

	it('skips followed threads in tiers the member cannot read', async () => {
		const t = {
			...thr(1),
			tier: 'staff' as const,
			ref: { subpath: '/c/staff/team', shortname: 't1' }
		};
		h.listFollowing.mockResolvedValue([rec(t)]);
		dmart([t]);
		expect(await followingPage('alice', ['/c/pub'])).toEqual([]);
	});

	it('finds a followed thread that moved category and updates its record', async () => {
		const t = thr(1);
		const stale = rec(t);
		const moved = {
			...t,
			category: 'other',
			ref: { subpath: '/c/pub/other', shortname: 't1' }
		} as Thread;
		h.listFollowing.mockResolvedValue([stale]);
		dmart([moved]);
		const items = await followingPage('alice', ['/c/pub']);
		expect(items.map((i) => i.thread.ref.subpath)).toEqual(['/c/pub/other']);
		await vi.waitFor(() =>
			expect(h.client.patch).toHaveBeenCalledWith(
				'content',
				'/follows/alice',
				t.uuid,
				expect.objectContaining({
					payload: expect.objectContaining({ body: { thread_subpath: '/c/pub/other/t1' } })
				})
			)
		);
	});

	it('ignores a hit whose uuid is not the followed thread, and survives a failed patch', async () => {
		const t = thr(1);
		const stranger = { ...thr(1), uuid: KEY(99) } as Thread;
		h.listFollowing.mockResolvedValue([rec(t)]);
		dmart([stranger]);
		expect(await followingPage('alice', ['/c/pub'])).toEqual([]);

		const moved = { ...t, ref: { subpath: '/c/pub/other', shortname: 't1' } } as Thread;
		h.client.patch.mockRejectedValue(new Error('boom'));
		dmart([moved]);
		expect(await followingPage('alice', ['/c/pub'])).toHaveLength(1);
	});
});

describe('Following with category and tag follows (round 2)', () => {
	const cats = new Map([
		['general', { key: 'general', tier: 'pub' as const }],
		['team', { key: 'team', tier: 'staff' as const }],
		['other', { key: 'other', tier: 'pub' as const }]
	]);
	const since = daysAgo(5);
	const follow = (kind: 'category' | 'tag', target: string, at = since) => ({
		key: `${kind}:${target}`,
		kind,
		target,
		since: at
	});
	const tagged = (n: number, tags: string[], o: { created?: Date; owner?: string } = {}) => {
		const t = thr(n, o);
		return { ...t, body: { ...t.body, tags } } as Thread;
	};

	it('reads each followed category at its folder since the follow, and the tags per scope', async () => {
		h.client.query.mockResolvedValue({ records: [], total: 0 });
		await topicThreads(['/c/pub', '/c/mem'], {
			topics: [
				follow('category', 'general'),
				follow('category', 'team'), // staff: not readable
				follow('category', 'gone'),
				follow('tag', 'news', daysAgo(3)),
				follow('tag', 'c-sharp'),
				follow('tag', 'c++')
			],
			categoryOf: (k) => cats.get(k)
		});
		const qs = h.client.query.mock.calls.map((c) => c[0]);
		expect(qs.map((q) => q.subpath)).toEqual(['/c/pub/general', '/c/pub', '/c/mem']);
		expect(qs[0]).toMatchObject({
			exact_subpath: true,
			sort_by: 'created_at',
			sort_type: 'descending',
			limit: TOPIC_THREADS_MAX
		});
		expect(qs[0].search).toBe(
			`@payload.schema_shortname:thread_* -@payload.body.deleted:true @created_at:[${since.getTime()} 32503679999000]`
		);
		expect(qs[1].search).toBe(
			`@payload.schema_shortname:thread_* -@payload.body.deleted:true @payload.body.tags:news|c-sharp @created_at:[${since.getTime()} 32503679999000]`
		);
	});

	it('keeps a tagged thread only when it started after that tag was followed; mutes apply', async () => {
		const early = tagged(1, ['news'], { created: daysAgo(4) }); // news followed 3 days ago
		const late = tagged(2, ['news'], { created: daysAgo(1) });
		const both = tagged(3, ['news', 'c-sharp'], { created: daysAgo(4) });
		const ignored = tagged(4, ['c-sharp'], { created: daysAgo(1), owner: 'troll' });
		h.client.query.mockResolvedValue({ records: [early, late, both, ignored].map(threadRecord) });
		const out = await topicThreads(['/c/pub'], {
			topics: [follow('tag', 'news', daysAgo(3)), follow('tag', 'c-sharp')],
			categoryOf: (k) => cats.get(k),
			mutes: { members: ['troll'], categories: [] }
		});
		expect(out.map((t) => t.shortname).sort()).toEqual(['t2', 't3']);
		expect(h.client.query.mock.calls[0][0].search).toContain('-@owner_shortname:troll');
	});

	it('skips a muted category, even followed', async () => {
		await topicThreads(['/c/pub'], {
			topics: [follow('category', 'general')],
			categoryOf: (k) => cats.get(k),
			mutes: { members: [], categories: [{ tier: 'pub', key: 'general' }] }
		});
		expect(h.client.query).not.toHaveBeenCalled();
	});

	it('merges them with the followed threads, once each, by last activity', async () => {
		const followed = thr(1);
		const fromCat = thr(2, { created: daysAgo(1) });
		h.listFollowing.mockResolvedValue([
			{ key: followed.uuid, threadSubpath: pathOf(followed), state: 'following', since: now }
		]);
		h.client.query.mockImplementation(
			async (q: { subpath: string; filter_shortnames?: string[]; search?: string }) => {
				if (q.filter_shortnames) return { records: [threadRecord(followed)] };
				if (q.subpath === '/c/pub/general')
					return { records: [threadRecord(followed), threadRecord(fromCat)] };
				return { records: [] };
			}
		);
		h.statsByScope.mockImplementation(
			async (_s: unknown, ts: Thread[]) =>
				new Map(
					ts.map((t) => [
						pathOf(t),
						{
							replies: 0,
							lastActivity: t === fromCat || t.shortname === 't2' ? daysAgo(0) : daysAgo(3)
						}
					])
				)
		);
		const items = await followingPage('alice', ['/c/pub'], {
			topics: [follow('category', 'general')],
			categoryOf: (k) => cats.get(k)
		});
		expect(items.map((i) => i.thread.shortname)).toEqual(['t2', 't1']);
	});

	it('pages the list it read: the first page reads it, later pages slice it', async () => {
		const all = Array.from({ length: FOLLOWING_PAGE + 5 }, (_, i) => ({
			thread: thr(i),
			stats: { replies: 0, lastActivity: now }
		}));
		const read = vi.fn(async () => all);
		const first = await followingSlice('a', 0, read);
		expect(first.items).toHaveLength(FOLLOWING_PAGE);
		expect(first.next).toBe(FOLLOWING_PAGE);
		const second = await followingSlice('a', FOLLOWING_PAGE, read);
		expect(second.items.map((x) => x.thread.shortname)).toEqual(
			all.slice(FOLLOWING_PAGE).map((x) => x.thread.shortname)
		);
		expect(second.next).toBeNull();
		expect(read).toHaveBeenCalledTimes(1);
		// another list (another member, other follows) reads its own
		await followingSlice('b', FOLLOWING_PAGE, read);
		expect(read).toHaveBeenCalledTimes(2);
		// a failed read is not kept
		const failing = vi.fn(async () => {
			throw new Error('down');
		});
		await expect(followingSlice('c', 0, failing)).rejects.toThrow('down');
		await expect(followingSlice('c', FOLLOWING_PAGE, read)).resolves.toMatchObject({ next: null });
	});
});

/**
 * A small dmart behind query(): threads (not replies) and reply groups, answering the queries
 * the counts make (reply aggregation pages, open-thread totals, threads by name, recent threads,
 * threads created today by category).
 */
interface Fx {
	path: string; // '/c/pub/<cat>/<name>'
	uuid: string;
	created: Date;
	deleted?: boolean;
	locked?: boolean;
	replies?: { n: number; last: Date };
}
function fakeDmart(threads: Fx[]) {
	const parts = (t: Fx) => {
		const i = t.path.lastIndexOf('/');
		return { subpath: t.path.slice(1, i), shortname: t.path.slice(i + 1) };
	};
	const rec = (t: Fx) => ({
		...parts(t),
		uuid: t.uuid,
		resource_type: 'content',
		attributes: { created_at: t.created.toISOString() }
	});
	h.client.query.mockImplementation(
		async (q: {
			type?: string;
			subpath: string;
			search?: string;
			filter_schema_names?: string[];
			filter_shortnames?: string[];
			from_date?: string;
			retrieve_total?: boolean;
			limit?: number;
			offset?: number;
		}) => {
			const inTier = threads.filter((t) => t.path.startsWith(q.subpath + '/'));
			// the window comes as an epoch-ms `@created_at:[from to]` term in the search
			expect(q.from_date).toBeUndefined();
			const bound = /@created_at:\[(\d+) \d+\]/.exec(q.search ?? '');
			const from = bound ? new Date(Number(bound[1])) : null;
			if (q.type === 'aggregation' && q.filter_schema_names?.includes('reply')) {
				const rows = inTier
					.filter((t) => t.replies && (!from || t.replies.last >= from))
					.sort((a, b) => a.path.localeCompare(b.path))
					.map((t) => ({
						attributes: {
							subpath: t.path,
							n: t.replies!.n,
							last: t.replies!.last.toISOString()
						}
					}));
				const off = q.offset ?? 0;
				const page = rows.slice(off, off + (q.limit ?? rows.length));
				return { records: page, total: page.length };
			}
			const search = q.search ?? '';
			const live = inTier.filter(
				(t) =>
					!t.deleted &&
					!(search.includes('-@payload.body.locked:true') && t.locked) &&
					(!from || t.created >= from)
			);
			if (q.type === 'aggregation') {
				const byCat = new Map<string, string[]>();
				for (const t of live) {
					const { subpath, shortname } = parts(t);
					byCat.set('/' + subpath, [...(byCat.get('/' + subpath) ?? []), shortname]);
				}
				const records = [...byCat].map(([subpath, names]) => ({
					attributes: { subpath, names: names.join(',') }
				}));
				return { records, total: records.length };
			}
			const hits = q.filter_shortnames
				? live.filter((t) => q.filter_shortnames!.includes(parts(t).shortname))
				: live;
			return { records: hits.slice(0, q.limit ?? hits.length).map(rec), total: hits.length };
		}
	);
}

describe('activeToday (aggregations, review I2)', () => {
	it('counts each thread once per category: created today or replied today', async () => {
		const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 1);
		fakeDmart([
			{ path: '/c/pub/general/a', uuid: KEY(1), created: today },
			{
				path: '/c/pub/general/b',
				uuid: KEY(2),
				created: today,
				replies: { n: 2, last: today }
			},
			{
				path: '/c/pub/general/c',
				uuid: KEY(3),
				created: daysAgo(5),
				replies: { n: 1, last: today }
			},
			{ path: '/c/pub/general/d', uuid: KEY(4), created: daysAgo(5) },
			{ path: '/c/pub/qa/e', uuid: KEY(5), created: today }
		]);
		const active = await activeToday(['/c/pub'], now);
		expect(Object.fromEntries(active)).toEqual({ general: 3, qa: 1 });
		// "today" starts at the reader's local midnight, sent as an absolute instant
		const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
		const searches = h.client.query.mock.calls.map((c) => (c[0] as { search: string }).search);
		expect(searches).toHaveLength(2);
		for (const s of searches) expect(s).toContain(`@created_at:[${midnight} 32503679999000]`);
		// no thread payloads were read
		for (const [q] of h.client.query.mock.calls)
			expect((q as { retrieve_json_payload?: boolean }).retrieve_json_payload).not.toBe(true);
	});
});

describe('category scopes (custom roles)', () => {
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 1);
	const posts: Fx[] = [
		{ path: '/c/pub/general/a', uuid: KEY(1), created: today },
		{ path: '/c/priv/f/b', uuid: KEY(2), created: today },
		{ path: '/c/priv/f/c', uuid: KEY(3), created: daysAgo(5), replies: { n: 1, last: today } },
		// another private category the person can't read: never asked for
		{ path: '/c/priv/g/d', uuid: KEY(4), created: today }
	];
	const scopes = ['/c/pub', '/c/priv/f'];
	const subpaths = () => [
		...new Set(h.client.query.mock.calls.map((c) => (c[0] as { subpath: string }).subpath))
	];

	it('counts and ranks a category scope next to whole tiers, one query per scope', async () => {
		fakeDmart(posts);
		h.statsByScope.mockImplementation(async (_s: unknown, ts: Thread[]) => {
			const c = ts.filter((t) => t.shortname === 'c');
			return new Map(c.map((t) => [pathOf(t), { replies: 1, lastActivity: today }]));
		});
		expect(Object.fromEntries(await activeToday(scopes, now))).toEqual({ general: 1, f: 2 });
		const top = await topWeekPage(scopes, now);
		expect(top.map((i) => i.thread.shortname)).toEqual(['c']);
		// only the scopes, the category folders the thread reads go to, and no other
		expect(subpaths().filter((s) => !['/c/pub', '/c/priv/f'].includes(s))).toEqual([]);
	});
});

describe('reply stats and threads by path, per scope (not per category)', () => {
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 1);
	// three categories of one tier, and a category scope of another
	const posts: Fx[] = [
		{ path: '/c/pub/general/a', uuid: KEY(1), created: today, replies: { n: 2, last: today } },
		{ path: '/c/pub/qa/b', uuid: KEY(2), created: today, replies: { n: 1, last: today } },
		{ path: '/c/pub/news/c', uuid: KEY(3), created: today },
		{ path: '/c/priv/f/d', uuid: KEY(4), created: today, replies: { n: 3, last: today } }
	];
	const scopes = ['/c/pub', '/c/priv/f'];
	const shortnames = (ts: Thread[]) => ts.map((t) => t.shortname).sort();

	it('Top reads its threads in one query per scope by name, and their stats per scope', async () => {
		fakeDmart(posts);
		const top = await topWeekPage(scopes, now);
		expect(shortnames(top.map((i) => i.thread))).toEqual(['a', 'b', 'd']);
		const byName = h.client.query.mock.calls
			.map((c) => c[0])
			.filter((q) => q.filter_shortnames?.length);
		expect(byName.map((q) => q.subpath).sort()).toEqual(['/c/priv/f', '/c/pub']);
		expect(h.statsByScope).toHaveBeenCalledTimes(1);
		expect(h.statsByScope.mock.calls[0][0]).toEqual(scopes);
	});

	it('Top counts replies of the last 7 days as an absolute instant (epoch ms)', async () => {
		fakeDmart(posts);
		await topWeekPage(scopes, now);
		const weekAgo = now.getTime() - 7 * 86_400_000;
		const replyAggs = h.client.query.mock.calls
			.map((c) => c[0])
			.filter((q) => q.type === 'aggregation' && q.filter_schema_names?.includes('reply'));
		expect(replyAggs.map((q) => q.subpath).sort()).toEqual(['/c/priv/f', '/c/pub']);
		for (const q of replyAggs) {
			expect(q.search).toBe(`@created_at:[${weekAgo} 32503679999000]`);
			expect(q.from_date).toBeUndefined();
		}
	});

	it('pinned and Following pass the scopes to statsByScope', async () => {
		const t = thr(1, { pinned: true });
		h.client.query.mockResolvedValue({ records: [threadRecord(t)], total: 1 });
		await pinnedLatest(['/c/pub']);
		expect(h.statsByScope).toHaveBeenLastCalledWith(['/c/pub'], [expect.anything()]);

		h.recentByUser.mockResolvedValue({ threads: [thr(2, { owner: 'alice' })], replies: [] });
		h.client.query.mockResolvedValue({ records: [], total: 0 });
		await followingPage('alice', ['/c/pub', '/c/mem']);
		expect(h.statsByScope).toHaveBeenLastCalledWith(['/c/pub', '/c/mem'], [expect.anything()]);
	});
});

describe('listFoot (Load more)', () => {
	it('offers Load more under items when there is a next page', () => {
		expect(listFoot({ items: 3, next: true })).toBe('more');
		expect(listFoot({ items: 3, next: false })).toBe('none');
	});
	it('never offers it under an empty list', () => {
		expect(listFoot({ items: 0, next: true })).toBe('none');
		expect(listFoot({ items: 0, next: false })).toBe('none');
	});
});

describe('Top this week with mutes', () => {
	it('leaves out muted categories before the cut and ignored members’ threads once read', async () => {
		const hers = thr(1, { owner: 'carol' });
		const his = thr(3);
		const row = (path: string, n: number) => ({
			attributes: { subpath: path, n, last: daysAgo(1).toISOString() }
		});
		h.client.query.mockImplementation(
			async (q: { type?: string; filter_shortnames?: string[] }) => {
				if (q.type === 'aggregation')
					return {
						records: [
							row('/c/pub/general/t1', 5),
							row('/c/pub/quiet/t2', 9),
							row('/c/pub/general/t3', 3)
						],
						total: 3
					};
				if (q.filter_shortnames)
					return {
						records: [hers, his]
							.filter((t) => q.filter_shortnames!.includes(t.shortname))
							.map(threadRecord),
						total: 2
					};
				return { records: [], total: 0 };
			}
		);
		const top = await topWeekPage(['/c/pub', '/c/mem/quiet'], now, {
			members: ['carol'],
			categories: [{ tier: 'pub', key: 'quiet' }]
		});
		expect(top.map((i) => i.thread.shortname)).toEqual(['t3']);
		const qs = h.client.query.mock.calls.map((c) => c[0]);
		// the muted category's own scope is never read; its thread is not asked for by name
		expect(qs.some((q) => q.subpath === '/c/mem/quiet')).toBe(false);
		const byName = qs.filter((q) => q.filter_shortnames?.length);
		expect(byName.flatMap((q) => q.filter_shortnames).sort()).toEqual(['t1', 't3']);
	});
});
