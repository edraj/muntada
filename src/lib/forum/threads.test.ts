import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Category, Reply, Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({ query: vi.fn(), getEntry: vi.fn() }));
vi.mock('$lib/dmart/client', () => ({ query: h.query, getEntry: h.getEntry }));

import { parseDmartDate } from '$lib/model/mappers';
import type { TierKey } from '$lib/model/types';
import {
	editedDate,
	latestPage,
	latestThreads,
	listThreads,
	getThread,
	mergeLatest,
	statsByScope,
	THREAD_ONLY,
	threadsByRef,
	threadStats,
	threadTitles,
	toDmartDate
} from './threads';

const cat: Category = {
	key: 'general',
	name: { en: 'General' },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order: 1,
	parent: null,
	post_types: ['discussion'],
	tier: 'pub'
};

function thread(shortname: string, createdAt: Date, category = 'general'): Thread {
	return {
		uuid: 'u1',
		ref: { subpath: `/c/pub/${category}`, shortname },
		shortname,
		tier: 'pub',
		category,
		postType: 'discussion',
		owner: 'alice',
		createdAt,
		updatedAt: createdAt,
		body: {
			title: shortname,
			body: '',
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

function reply(t: Thread, shortname: string, createdAt: Date, owner = 'bob'): Reply {
	return {
		uuid: '',
		ref: { subpath: `${t.ref.subpath}/${t.shortname}`, shortname },
		shortname,
		thread: { ...t.ref },
		owner,
		createdAt,
		updatedAt: createdAt,
		body: { body: 'x', quote_of: null, parent: null, deleted: false }
	};
}

const at = (h: number, m = 0) => new Date(2026, 10, 17, h, m);

function threadRecord(
	shortname: string,
	created: string,
	subpath = 'c/pub/general',
	owner = 'alice'
) {
	return {
		resource_type: 'content',
		uuid: shortname,
		shortname,
		subpath,
		attributes: {
			is_active: true,
			owner_shortname: owner,
			created_at: created,
			updated_at: created,
			payload: {
				content_type: 'json',
				schema_shortname: 'thread_discussion',
				body: { title: shortname, body: 'b', tags: [], fields: {} }
			}
		}
	};
}

function replyRecord(shortname: string, threadSubpath: string, created: string, owner = 'bob') {
	return {
		resource_type: 'content',
		uuid: shortname,
		shortname,
		subpath: threadSubpath,
		attributes: {
			is_active: true,
			owner_shortname: owner,
			created_at: created,
			updated_at: created,
			payload: { content_type: 'json', schema_shortname: 'reply', body: { body: 'r' } }
		}
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	h.query.mockResolvedValue({ records: [], total: 0 });
});

describe('mergeLatest', () => {
	it('orders a thread whose reply is the newest above a newer thread with no replies', () => {
		const old = thread('old', at(9));
		const fresh = thread('fresh', at(11));
		const out = mergeLatest([fresh, old], [reply(old, 'r1', at(12))], 10);
		expect(out.map((t) => t.shortname)).toEqual(['old', 'fresh']);
	});

	it('dedupes a thread that appears through several replies, and respects limit', () => {
		const a = thread('a', at(8));
		const b = thread('b', at(10));
		const c = thread('c', at(9));
		const replies = [reply(a, 'r3', at(13)), reply(a, 'r2', at(12)), reply(a, 'r1', at(11))];
		const out = mergeLatest([b, c, a, a], replies, 2);
		expect(out.map((t) => t.shortname)).toEqual(['a', 'b']);
		expect(mergeLatest([b, c, a], replies, 10).map((t) => t.shortname)).toEqual(['a', 'b', 'c']);
	});

	it('keeps threads of different categories with the same shortname apart', () => {
		const x = thread('same', at(8), 'general');
		const y = thread('same', at(9), 'qa');
		const out = mergeLatest([x, y], [reply(x, 'r', at(12))], 10);
		expect(out.map((t) => t.category)).toEqual(['general', 'qa']);
	});
});

describe('threadStats', () => {
	it('parses the aggregation rows into a map keyed by thread shortname', async () => {
		h.query.mockResolvedValue({
			records: [
				{
					resource_type: 'content',
					shortname: 'aggregation',
					subpath: 'c/pub/general',
					attributes: { subpath: '/c/pub/general/ab12', n: 3, last: '2026-11-17T07:41:09.19' }
				}
			],
			total: 1
		});
		const stats = await threadStats(cat, [thread('ab12', at(6))]);
		expect(stats).toEqual(
			new Map([
				[
					'ab12',
					{
						replies: 3,
						lastActivity: new Date(2026, 10, 17, 7, 41, 9, 190),
						lastReplyRaw: '2026-11-17T07:41:09.19'
					}
				]
			])
		);
	});

	it('runs ONE aggregation grouped by subpath over the reply schema', async () => {
		await threadStats(cat, [thread('ab12', at(6)), thread('cd34', at(7))]);
		expect(h.query).toHaveBeenCalledTimes(1);
		const q = h.query.mock.calls[0][0];
		expect(q).toMatchObject({
			type: 'aggregation',
			subpath: '/c/pub/general',
			filter_schema_names: ['reply']
		});
		expect(q.aggregation_data.group_by).toEqual(['subpath']);
		expect(q.aggregation_data.reducers).toEqual(
			expect.arrayContaining([
				{ reducer_name: 'count', alias: 'n' },
				{ reducer_name: 'max', args: ['created_at'], alias: 'last' }
			])
		);
		expect(q.limit).toBeGreaterThanOrEqual(2);
	});

	it('sorts the aggregation by a grouped column (tsdmart would default to created_at, which dmart refuses)', async () => {
		await threadStats(cat, [thread('ab12', at(6))]);
		const q = h.query.mock.calls[0][0];
		expect(q.sort_by).toBe('subpath');
		expect(q.sort_type).toBe('ascending');
	});

	it('gives threads without replies zero replies and their creation as last activity', async () => {
		const t = thread('quiet', at(6));
		const stats = await threadStats(cat, [t]);
		expect(stats.get('quiet')).toEqual({ replies: 0, lastActivity: at(6) });
	});

	it('reads the distinct reply authors, most recent first (dmart lists them oldest first)', async () => {
		h.query.mockResolvedValue({
			records: [
				{
					resource_type: 'content',
					shortname: 'aggregation',
					subpath: 'c/pub/general',
					attributes: {
						subpath: '/c/pub/general/ab12',
						n: 4,
						last: '2026-11-17T07:41:09',
						posters: 'bob,alice,alice,mod1'
					}
				}
			],
			total: 1
		});
		const stats = await threadStats(cat, [thread('ab12', at(6))]);
		expect(stats.get('ab12')?.posters).toEqual(['mod1', 'alice', 'bob']);
	});

	it('does not query for an empty page', async () => {
		expect((await threadStats(cat, [])).size).toBe(0);
		expect(h.query).not.toHaveBeenCalled();
	});
});

describe('statsByScope (one aggregation per scope, not per category)', () => {
	const priv = (shortname: string): Thread => ({
		...thread(shortname, at(5), 'f'),
		tier: 'priv',
		ref: { subpath: '/c/priv/f', shortname }
	});
	const row = (path: string, n: number, last: string) => ({
		resource_type: 'content',
		shortname: 'aggregation',
		subpath: 'c',
		attributes: { subpath: path, n, last, posters: 'bob' }
	});

	it('reads the threads of several categories of a scope in one aggregation, keyed by thread path', async () => {
		h.query.mockImplementation(async (q: { subpath: string }) =>
			q.subpath === '/c/pub'
				? { records: [row('/c/pub/qa/b', 2, '2026-11-17T08:00:00')], total: 1 }
				: { records: [], total: 0 }
		);
		const a = thread('a', at(6), 'general');
		const b = thread('b', at(6), 'qa');
		const stats = await statsByScope(['/c/pub', '/c/priv/f'], [a, b, priv('s')]);
		const qs = h.query.mock.calls.map((c) => c[0]);
		expect(qs.map((q) => [q.subpath, q.search]).sort()).toEqual([
			['/c/priv/f', '@subpath:/c/priv/f/s'],
			['/c/pub', '@subpath:/c/pub/general/a|/c/pub/qa/b']
		]);
		for (const q of qs) expect(q).toMatchObject({ type: 'aggregation', sort_by: 'subpath' });
		expect(stats.get('/c/pub/qa/b')).toEqual({
			replies: 2,
			lastActivity: new Date(2026, 10, 17, 8, 0),
			lastReplyRaw: '2026-11-17T08:00:00',
			posters: ['bob']
		});
		expect(stats.get('/c/pub/general/a')).toEqual({ replies: 0, lastActivity: at(6) });
		expect(stats.get('/c/priv/f/s')).toEqual({ replies: 0, lastActivity: at(5) });
	});

	it('reads a thread outside every scope over its own category', async () => {
		await statsByScope(['/c/pub'], [priv('s')]);
		expect(h.query.mock.calls.map((c) => c[0].subpath)).toEqual(['/c/priv/f']);
	});

	it('splits a long list into aggregations of at most 100 threads', async () => {
		const many = Array.from({ length: 250 }, (_, i) => thread(`t${i}`, at(6)));
		const stats = await statsByScope(['/c/pub'], many);
		const qs = h.query.mock.calls.map((c) => c[0]);
		const counts = qs.map((q) => q.search.replace('@subpath:', '').split('|').length);
		expect(counts).toEqual([100, 100, 50]);
		expect(qs.map((q) => q.limit)).toEqual([100, 100, 50]);
		expect(new Set(qs.flatMap((q) => q.search.replace('@subpath:', '').split('|'))).size).toBe(250);
		expect(stats.size).toBe(250);
	});

	it('does not query for no threads', async () => {
		expect((await statsByScope(['/c/pub'], [])).size).toBe(0);
		expect(h.query).not.toHaveBeenCalled();
	});
});

describe('threadsByRef (one query per scope)', () => {
	it('reads threads of several categories of a scope in one query by name, keeping only the asked paths', async () => {
		h.query.mockResolvedValue({
			records: [
				threadRecord('x', '2026-11-17T05:00:00', 'c/pub/qa'),
				threadRecord('y', '2026-11-17T05:00:00', 'c/pub/general'),
				// a namesake in another category of the scope: not asked for
				threadRecord('x', '2026-11-17T05:00:00', 'c/pub/other')
			],
			total: 3
		});
		const out = await threadsByRef(
			[
				{ subpath: '/c/pub/qa', shortname: 'x' },
				{ subpath: '/c/pub/general', shortname: 'y' }
			],
			['/c/pub', '/c/mem']
		);
		expect(h.query).toHaveBeenCalledTimes(1);
		const q = h.query.mock.calls[0][0];
		expect(q).toMatchObject({ subpath: '/c/pub', filter_types: ['content'] });
		expect(q.exact_subpath).toBeUndefined();
		expect([...q.filter_shortnames].sort()).toEqual(['x', 'y']);
		expect(q.search).toContain(THREAD_ONLY);
		expect(q.limit).toBeGreaterThanOrEqual(2);
		expect(out.map((t) => t.ref.subpath + '/' + t.shortname).sort()).toEqual([
			'/c/pub/general/y',
			'/c/pub/qa/x'
		]);
	});

	it('reads a thread outside every scope (or without scopes) in its own category, exactly', async () => {
		await threadsByRef([{ subpath: '/c/priv/f', shortname: 'z' }], ['/c/pub']);
		await threadTitles([{ subpath: '/c/pub/general', shortname: 'w' }]);
		expect(h.query.mock.calls.map((c) => [c[0].subpath, c[0].exact_subpath])).toEqual([
			['/c/priv/f', true],
			['/c/pub/general', true]
		]);
	});
});

describe('listThreads', () => {
	it('sends exact_subpath, filter_types content, and a first query for pinned threads', async () => {
		h.query.mockImplementation(async (q: { search: string }) =>
			q.search.startsWith('@payload.body.pinned:true')
				? { records: [threadRecord('pinned1', '2026-11-17T06:00:00')], total: 1 }
				: { records: [threadRecord('t1', '2026-11-17T07:00:00')], total: 41 }
		);
		const out = await listThreads(cat);
		expect(h.query).toHaveBeenCalledTimes(2);
		const [pinnedQ, restQ] = h.query.mock.calls.map((c) => c[0]);
		for (const q of [pinnedQ, restQ]) {
			expect(q).toMatchObject({
				subpath: '/c/pub/general',
				exact_subpath: true,
				filter_types: ['content'],
				retrieve_json_payload: true,
				sort_by: 'created_at',
				sort_type: 'descending'
			});
			expect(q.search).toContain('-@payload.body.deleted:true');
			expect(q.search).toContain(THREAD_ONLY);
		}
		expect(pinnedQ.search).toMatch(/^@payload\.body\.pinned:true/);
		expect(restQ.search).toContain('-@payload.body.pinned:true');
		expect(restQ).toMatchObject({ limit: 30, offset: 0, retrieve_total: true });
		expect(out.pinned.map((t) => t.shortname)).toEqual(['pinned1']);
		expect(out.threads.map((t) => t.shortname)).toEqual(['t1']);
		expect(out.total).toBe(41);
	});

	it('only asks for thread-schema records (any post type, also a deleted one)', async () => {
		expect(THREAD_ONLY).toBe('@payload.schema_shortname:thread_*');
		await listThreads(cat, { offset: 30 });
		expect(h.query.mock.calls[0][0].search).toContain(THREAD_ONLY);
	});

	it('lists pinned threads only on the first page', async () => {
		await listThreads(cat, { offset: 30 });
		expect(h.query).toHaveBeenCalledTimes(1);
		expect(h.query.mock.calls[0][0]).toMatchObject({ offset: 30, limit: 30 });
		expect(h.query.mock.calls[0][0].search).toContain('-@payload.body.pinned:true');
	});

	it('leaves out ignored members’ threads in both queries, and on the client past the search', async () => {
		h.query.mockImplementation(async (q: { search: string }) =>
			q.search.startsWith('@payload.body.pinned:true')
				? {
						records: [threadRecord('p1', '2026-11-17T06:00:00', 'c/pub/general', 'carol')],
						total: 1
					}
				: { records: [threadRecord('t1', '2026-11-17T07:00:00')], total: 1 }
		);
		const out = await listThreads(cat, { mutes: { members: ['carol', 'dan'], categories: [] } });
		for (const c of h.query.mock.calls)
			expect(c[0].search).toMatch(/ -@owner_shortname:carol\|dan$/);
		expect(out.pinned).toEqual([]);
		expect(out.threads.map((t) => t.shortname)).toEqual(['t1']);
	});

	it('sends today’s searches when nothing is muted', async () => {
		await listThreads(cat, { mutes: { members: [], categories: [] } });
		for (const c of h.query.mock.calls) expect(c[0].search).not.toContain('@owner_shortname');
	});
});

describe('latestThreads', () => {
	it('queries each readable tier and resolves threads that only appear through replies', async () => {
		h.query.mockImplementation(
			async (q: {
				type?: string;
				subpath: string;
				filter_schema_names?: string[];
				filter_shortnames?: string[];
			}) => {
				if (q.type === 'aggregation') return { records: [], total: 0 };
				if (q.filter_shortnames?.length)
					return { records: [threadRecord('old', '2026-11-17T05:00:00', 'c/pub/qa')], total: 1 };
				if (q.subpath === '/c/pub' && q.filter_schema_names?.includes('reply'))
					return {
						records: [replyRecord('r1', 'c/pub/qa/old', '2026-11-17T09:00:00')],
						total: 1
					};
				if (q.subpath === '/c/pub')
					return { records: [threadRecord('fresh', '2026-11-17T08:00:00')], total: 1 };
				if (q.subpath === '/c/pubstaff')
					return {
						records: [threadRecord('news', '2026-11-17T07:00:00', 'c/pubstaff/announcements')],
						total: 1
					};
				return { records: [], total: 0 };
			}
		);
		const out = await latestThreads(['/c/pub', '/c/pubstaff'], { limit: 10 });
		expect(out.map((x) => x.thread.shortname)).toEqual(['old', 'fresh', 'news']);
		const subpaths = h.query.mock.calls.map((c) => c[0].subpath);
		expect(subpaths).toContain('/c/pub');
		expect(subpaths).toContain('/c/pubstaff');
		expect(subpaths.every((s: string) => s !== '/c')).toBe(true);
		// read by name in its scope (one query for every category of the tier)
		const resolve = h.query.mock.calls.find((c) => c[0].filter_shortnames?.length)?.[0];
		expect(resolve).toMatchObject({ subpath: '/c/pub', filter_shortnames: ['old'] });
		expect(resolve.exact_subpath).toBeUndefined();
	});

	it('latestPage with a category scope queries that folder and groups stats by it', async () => {
		h.query.mockImplementation(
			async (q: {
				type?: string;
				subpath: string;
				search?: string;
				filter_schema_names?: string[];
			}) => {
				if (q.type === 'aggregation')
					return q.subpath === '/c/priv/f'
						? {
								records: [
									{
										resource_type: 'content',
										shortname: 'aggregation',
										subpath: 'c/priv/f',
										attributes: {
											subpath: '/c/priv/f/secret',
											n: 1,
											last: '2026-11-17T09:00:00',
											posters: 'bob'
										}
									}
								],
								total: 1
							}
						: { records: [], total: 0 };
				const replies = !!q.filter_schema_names?.includes('reply');
				if (q.subpath === '/c/priv/f')
					return replies
						? { records: [replyRecord('r1', 'c/priv/f/secret', '2026-11-17T09:00:00')], total: 1 }
						: { records: [threadRecord('secret', '2026-11-17T06:00:00', 'c/priv/f')], total: 1 };
				if (q.subpath === '/c/pub' && !replies)
					return { records: [threadRecord('fresh', '2026-11-17T08:00:00')], total: 1 };
				return { records: [], total: 0 };
			}
		);
		const page = await latestPage(['/c/pub', '/c/priv/f'], { limit: 10 });
		expect(page.items.map((x) => [x.thread.shortname, x.stats.replies])).toEqual([
			['secret', 1],
			['fresh', 0]
		]);
		const calls = h.query.mock.calls.map((c) => c[0]);
		// the reply windows only date threads: they leave the reply bodies on the server
		const replyWindows = calls.filter(
			(q) => q.type !== 'aggregation' && q.filter_schema_names?.includes('reply')
		);
		expect(replyWindows.length).toBeGreaterThan(0);
		for (const q of replyWindows) expect(q.retrieve_json_payload).toBe(false);
		// one thread window and one reply window per scope, never the private tier as a whole
		expect([...new Set(calls.map((q) => q.subpath))].sort()).toEqual(['/c/priv/f', '/c/pub']);
		const stats = calls.filter((q) => q.type === 'aggregation');
		expect(stats.map((q) => [q.subpath, q.search]).sort()).toEqual([
			['/c/priv/f', '@subpath:/c/priv/f/secret'],
			['/c/pub', '@subpath:/c/pub/general/fresh']
		]);
	});

	it('passes `before` as a to_date covering everything created before it', async () => {
		await latestThreads(['/c/pub'], { limit: 5, before: new Date(2026, 10, 17, 7, 41, 9, 190) });
		const dates = h.query.mock.calls.map((c) => c[0].to_date).filter(Boolean);
		expect(dates.length).toBeGreaterThan(0);
		for (const d of dates) expect(d).toBe('2026-11-17T07:41:09.189999');
	});
});

/** An in-memory dmart for Latest paging: windows honor to_date, sort and limit. */
interface FakePost {
	tier: TierKey;
	cat: string;
	thread: string;
	reply?: string;
	created: Date;
}

function fakeDmart(posts: FakePost[]) {
	const windows: { kind: 'threads' | 'replies'; tier: string; names: string[] }[] = [];
	const str = (p: FakePost) => toDmartDate(p.created);
	const threadPath = (p: FakePost) => `/c/${p.tier}/${p.cat}/${p.thread}`;
	const rec = (p: FakePost) =>
		p.reply
			? replyRecord(p.reply, threadPath(p).slice(1), str(p))
			: threadRecord(p.thread, str(p), `c/${p.tier}/${p.cat}`);
	const query = async (q: {
		type?: string;
		subpath: string;
		search?: string;
		to_date?: string;
		limit?: number;
		filter_schema_names?: string[];
		filter_shortnames?: string[];
	}) => {
		if (q.type === 'aggregation') {
			const paths = (q.search ?? '').replace('@subpath:', '').split('|');
			const records = paths.flatMap((path) => {
				const rs = posts.filter((p) => p.reply && threadPath(p) === path);
				if (!rs.length) return [];
				const last = rs.reduce((a, b) => (a.created > b.created ? a : b));
				return [
					{
						resource_type: 'content',
						shortname: 'aggregation',
						subpath: q.subpath,
						attributes: { subpath: path, n: rs.length, last: str(last), posters: 'bob' }
					}
				];
			});
			return { records, total: records.length };
		}
		if (q.filter_shortnames?.length) {
			const records = posts
				.filter(
					(p) =>
						!p.reply &&
						`/c/${p.tier}/${p.cat}/`.startsWith(q.subpath + '/') &&
						q.filter_shortnames!.includes(p.thread)
				)
				.map(rec);
			return { records, total: records.length };
		}
		const tier = q.subpath.split('/')[2];
		const replies = !!q.filter_schema_names?.includes('reply');
		const until = q.to_date ? parseDmartDate(q.to_date) : null;
		const list = posts
			.filter((p) => p.tier === tier && !!p.reply === replies)
			.filter((p) => !until || p.created <= until)
			.sort((a, b) => b.created.getTime() - a.created.getTime())
			.slice(0, q.limit ?? 10);
		windows.push({
			kind: replies ? 'replies' : 'threads',
			tier,
			names: list.map((p) => p.reply ?? p.thread)
		});
		return { records: list.map(rec), total: list.length };
	};
	return { query, windows };
}

const minute = (m: number) => new Date(2026, 10, 17, 0, m);

/** Every page until `next` is null; fails on a stall. */
async function allPages(scopes: string[], limit: number) {
	const pages: string[][] = [];
	let before: Date | undefined;
	for (let i = 0; i < 100; i++) {
		const page = await latestPage(scopes, { limit, before });
		pages.push(page.items.map((x) => x.thread.shortname));
		if (!page.next) return pages;
		expect(before === undefined || page.next < before).toBe(true); // the cursor always moves back
		before = page.next;
	}
	throw new Error('Latest paging did not end');
}

describe('latestPage with mutes', () => {
	const mutes = {
		members: ['carol'],
		categories: [{ tier: 'pub' as TierKey, key: 'quiet' }]
	};

	it('leaves the mutes out of the thread window, and drops muted threads seen through a reply', async () => {
		h.query.mockImplementation(
			async (q: {
				type?: string;
				subpath: string;
				search?: string;
				filter_schema_names?: string[];
				filter_shortnames?: string[];
			}) => {
				if (q.type === 'aggregation') return { records: [], total: 0 };
				// a thread seen only through a reply: carol's, and one in the muted category
				if (q.filter_shortnames?.length)
					return {
						records: [
							threadRecord('hers', '2026-11-17T05:00:00', 'c/pub/qa', 'carol'),
							threadRecord('hushed', '2026-11-17T05:00:00', 'c/pub/quiet')
						],
						total: 2
					};
				if (q.filter_schema_names?.includes('reply'))
					return {
						records: [
							replyRecord('r1', 'c/pub/qa/hers', '2026-11-17T09:00:00'),
							replyRecord('r2', 'c/pub/quiet/hushed', '2026-11-17T09:30:00')
						],
						total: 2
					};
				return { records: [threadRecord('fresh', '2026-11-17T08:00:00')], total: 1 };
			}
		);
		const page = await latestPage(['/c/pub', '/c/mem/quiet'], { limit: 10, mutes });
		expect(page.items.map((x) => x.thread.shortname)).toEqual(['fresh']);
		const windows = h.query.mock.calls
			.map((c) => c[0])
			.filter((q) => q.type !== 'aggregation' && !q.filter_shortnames && !q.filter_schema_names);
		// the muted category's own scope is not read; the tier's thread window leaves both out
		expect(windows.map((q) => q.subpath)).toEqual(['/c/pub']);
		expect(windows[0].search).toBe(
			`${THREAD_ONLY} -@payload.body.deleted:true -@owner_shortname:carol -@subpath:/c/pub/quiet`
		);
		// the reply window leaves out the muted category's replies, not the ignored member's (their
		// reply still dates someone else's thread)
		const replies = h.query.mock.calls
			.map((c) => c[0])
			.find((q) => q.filter_schema_names?.includes('reply'));
		expect(replies.search).toBe('-@subpath:/c/pub/quiet/*');
	});
});

describe('latestPage (Latest paging by activity watermark)', () => {
	it('reaches threads older than the first window when the newest ones were all bumped', async () => {
		// 35 threads; the 30 newest (t5..t34) each got 3 replies, all later than every thread, so
		// both windows of page 1 are full and page 2's thread window is page 1's again.
		const posts: FakePost[] = [];
		for (let i = 0; i < 35; i++) {
			posts.push({ tier: 'pub', cat: 'general', thread: `t${i}`, created: minute(i) });
			if (i >= 5)
				for (let k = 0; k < 3; k++)
					posts.push({
						tier: 'pub',
						cat: 'general',
						thread: `t${i}`,
						reply: `t${i}_r${k}`,
						created: minute(100 + 3 * i + k)
					});
		}
		const fake = fakeDmart(posts);
		h.query.mockImplementation(fake.query);

		const page1 = await latestPage(['/c/pub'], { limit: 30 });
		expect(page1.items.map((x) => x.thread.shortname)).toEqual(
			Array.from({ length: 30 }, (_, i) => `t${34 - i}`)
		);
		expect(page1.next).not.toBeNull();
		const page1Threads = fake.windows.filter((w) => w.kind === 'threads');
		const seen = fake.windows.length;
		const page2 = await latestPage(['/c/pub'], { limit: 30, before: page1.next! });
		const page2Threads = fake.windows.slice(seen).filter((w) => w.kind === 'threads');
		// The bumped threads were created before the cursor, so they fill page 2's thread window …
		expect(page2Threads[0].names).toEqual(page1Threads[0].names);
		// … yet they are not shown twice, and "load more" reaches the 31st-35th newest.
		expect(page2.items.map((x) => x.thread.shortname)).toEqual(['t4', 't3', 't2', 't1', 't0']);
		expect(page2.next).toBeNull();

		const order = (await allPages(['/c/pub'], 30)).flat();
		expect(new Set(order).size).toBe(35);
		expect(order.slice(-5)).toEqual(['t4', 't3', 't2', 't1', 't0']); // 31st+ newest reached
		expect(order.slice(0, 30)).toEqual(Array.from({ length: 30 }, (_, i) => `t${34 - i}`));
	});

	it('keeps posts that share the timestamp where a window was cut', async () => {
		// 12 threads in the same minute, window of 5: the cut falls inside the tie group.
		const posts: FakePost[] = Array.from({ length: 12 }, (_, i) => ({
			tier: 'pub' as TierKey,
			cat: 'general',
			thread: `same${i}`,
			created: minute(i < 3 ? 50 + i : 40)
		}));
		h.query.mockImplementation(fakeDmart(posts).query);
		const order = (await allPages(['/c/pub'], 5)).flat();
		expect([...order].sort()).toEqual(posts.map((p) => p.thread).sort());
	});

	it('pages through everything exactly once, newest activity first, across tiers', async () => {
		let seed = 7;
		const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
		const posts: FakePost[] = [];
		const activity: Record<string, number> = {};
		for (let i = 0; i < 80; i++) {
			const tier: TierKey = i % 3 === 0 ? 'pubstaff' : 'pub';
			const created = minute(i * 2);
			posts.push({ tier, cat: tier === 'pub' ? 'general' : 'news', thread: `t${i}`, created });
			activity[`t${i}`] = created.getTime();
			const n = Math.floor(rnd() * 4);
			for (let k = 0; k < n; k++) {
				const at = minute(i * 2 + 1 + Math.floor(rnd() * 400));
				posts.push({
					tier,
					cat: tier === 'pub' ? 'general' : 'news',
					thread: `t${i}`,
					reply: `t${i}_r${k}`,
					created: at
				});
				activity[`t${i}`] = Math.max(activity[`t${i}`], at.getTime());
			}
		}
		h.query.mockImplementation(fakeDmart(posts).query);
		for (const limit of [5, 10, 30]) {
			const order = (await allPages(['/c/pub', '/c/pubstaff'], limit)).flat();
			expect(new Set(order).size).toBe(order.length); // no duplicates across pages
			expect([...order].sort()).toEqual(Object.keys(activity).sort()); // nothing skipped
			const acts = order.map((t) => activity[t]);
			expect(acts).toEqual([...acts].sort((a, b) => b - a)); // newest activity first
		}
	});

	it('stops with next = null when no window was full', async () => {
		h.query.mockImplementation(
			fakeDmart([{ tier: 'pub', cat: 'general', thread: 'only', created: minute(1) }]).query
		);
		const page = await latestPage(['/c/pub'], { limit: 30 });
		expect(page.items.map((x) => x.thread.shortname)).toEqual(['only']);
		expect(page.next).toBeNull();
	});
});

describe('editedDate (R21 edited marker)', () => {
	it('is null when only updated_at moved (pin, lock, accept)', () => {
		const t = thread('t', at(6));
		t.updatedAt = at(9);
		expect(editedDate(t)).toBeNull();
	});

	it('is the body.edited_at instant when the posting track stamped one', () => {
		const t = thread('t', at(6));
		t.body.edited_at = '2026-11-17T09:12:00.000Z';
		expect(editedDate(t)).toEqual(new Date('2026-11-17T09:12:00.000Z'));
		const r = reply(t, 'r', at(7));
		expect(editedDate(r)).toBeNull();
		r.body.edited_at = 'not a date';
		expect(editedDate(r)).toBeNull();
	});
});

describe('getThread', () => {
	const entry = (schema?: string) => ({
		uuid: 'u1',
		shortname: 't1',
		owner_shortname: 'alice',
		created_at: '2026-11-17T07:00:00',
		updated_at: '2026-11-17T07:00:00',
		payload: {
			content_type: 'json',
			...(schema ? { schema_shortname: schema } : {}),
			body: { title: 'T', body: 'b', tags: [], fields: {} }
		}
	});

	it('is a Thread for a thread schema, whatever the post type', async () => {
		h.getEntry.mockResolvedValue(entry('thread_discussion'));
		expect((await getThread(cat, 't1'))?.postType).toBe('discussion');
		h.getEntry.mockResolvedValue(entry('thread_gone_type'));
		expect((await getThread(cat, 't1'))?.postType).toBe('gone_type');
	});

	it('is null for a record with no schema, a reply, or any other schema', async () => {
		for (const schema of [undefined, 'reply', 'report', 'thread', 'discussion']) {
			h.getEntry.mockResolvedValue(entry(schema));
			expect(await getThread(cat, 't1'), String(schema)).toBeNull();
		}
	});

	it('is null when there is no such record', async () => {
		h.getEntry.mockResolvedValue(null);
		expect(await getThread(cat, 'nope')).toBeNull();
	});
});

describe('threads read by key', () => {
	it('carry the thread selector, so a junk record is never a title or a thread', async () => {
		h.query.mockResolvedValue({ records: [], total: 0 });
		await threadTitles([{ subpath: '/c/pub/general', shortname: 'x' }]);
		expect(h.query.mock.calls[0][0].search).toContain(THREAD_ONLY);
	});

	it('latest reads only thread-schema records, by tier', async () => {
		h.query.mockResolvedValue({ records: [], total: 0 });
		await latestThreads(['/c/pub']);
		const threadQs = h.query.mock.calls
			.map((c) => c[0])
			.filter((q) => q.type !== 'aggregation' && !q.filter_schema_names);
		expect(threadQs.length).toBeGreaterThan(0);
		for (const q of threadQs) {
			expect(q.search).toContain(THREAD_ONLY);
			expect(q.search).not.toContain('-@payload.schema_shortname:reply');
		}
	});
});
