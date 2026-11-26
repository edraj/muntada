import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Q } from '$lib/dmart/client';

const h = vi.hoisted(() => {
	class DmartError extends Error {
		code: number;
		type: string;
		constructor(message: string, code = 0, type = 'unknown') {
			super(message);
			this.code = code;
			this.type = type;
		}
	}
	return { query: vi.fn(), DmartError };
});

vi.mock('$lib/dmart/client', () => ({ query: h.query, DmartError: h.DmartError }));
vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://dmart.test', space: 'montada' })
}));

import {
	SERIES_JQ,
	dmartDate,
	openReports,
	recentReplies,
	topCategories,
	totals,
	weekBuckets,
	weeklySeries
} from './analytics';

type Opts = { space?: string } | undefined;
const kind = (q: Q, opts: Opts): string => {
	if (opts?.space === 'management') return 'members';
	if (q.subpath === '/reports') return 'reports';
	if (q.filter_schema_names?.includes('reply')) return 'replies';
	if (q.search?.includes('thread_')) return 'threads';
	return 'other';
};

beforeEach(() => {
	vi.clearAllMocks();
});

describe('weekBuckets', () => {
	it('returns n contiguous 7-day windows, oldest first, the last ending at now', () => {
		const now = new Date('2026-11-17T12:00:00');
		const b = weekBuckets(now, 2);
		expect(b).toHaveLength(2);
		expect(b[1].to.getTime()).toBe(now.getTime());
		expect(b[0].to.getTime()).toBe(b[1].from.getTime());
		expect(b[0].from.getTime()).toBeLessThan(b[1].from.getTime());
		expect(b[1].from).toEqual(new Date('2026-11-10T12:00:00'));
		expect(b[0].from).toEqual(new Date('2026-11-03T12:00:00'));
	});

	it('does not mutate now', () => {
		const now = new Date('2026-11-17T12:00:00');
		weekBuckets(now, 12);
		expect(now).toEqual(new Date('2026-11-17T12:00:00'));
	});
});

describe('dmartDate', () => {
	it('formats local wall-clock time, as dmart stores it', () => {
		expect(dmartDate(new Date(2026, 10, 3, 9, 5, 7, 42))).toBe('2026-11-03T09:05:07.042');
	});
});

describe('totals', () => {
	it('counts members, threads and replies with counters queries', async () => {
		const n: Record<string, number> = { members: 4, threads: 6, replies: 20, reports: 1 };
		h.query.mockImplementation(async (q: Q, opts: Opts) => ({
			records: [],
			total: n[kind(q, opts)] ?? 0
		}));
		expect(await totals()).toEqual({ members: 4, threads: 6, replies: 20 });
		expect(h.query).toHaveBeenCalledTimes(3);
		for (const [q] of h.query.mock.calls) expect(q.type).toBe('counters');
		const members = h.query.mock.calls.find(([, o]) => o?.space === 'management')!;
		expect(members[0]).toMatchObject({ subpath: '/users', search: '@roles:montada_member' });
	});

	it('counts the open reports on their own (one counters query)', async () => {
		h.query.mockResolvedValue({ records: [], total: 2 });
		expect(await openReports()).toBe(2);
		expect(h.query).toHaveBeenCalledTimes(1);
		expect(h.query.mock.calls[0][0]).toMatchObject({
			type: 'counters',
			subpath: '/reports',
			filter_schema_names: ['report'],
			search: '-@payload.body.status:resolved'
		});
	});
});

/** The trimmed series reads (jq searches); the rest are counters. */
const isTrimmed = (q: Q) => q.type === 'search' && q.jq_filter !== undefined;
/** A dmart without jq (503): every trimmed read is refused. */
const noJq = (): never => {
	throw new h.DmartError('jq is not available', 503, 'request');
};
/** A trimmed row as dmart's jq filter builds it. */
const row = (shortname: string, created_at: string, subpath = 'c/pub/general') => ({
	shortname,
	subpath,
	created_at
});

describe('weeklySeries', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-17T12:00:00'));
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('reads each series with one trimmed search over the whole window, and buckets it by created_at', async () => {
		const rows: Record<string, unknown[]> = {
			threads: [
				// the oldest week starts here (inclusive)
				row('t1', '2026-10-27T12:00:00'),
				// a microsecond before the second week starts: still the first
				row('t2', '2026-11-03T11:59:59.999999'),
				// the second week starts here (inclusive)
				row('t3', '2026-11-03T12:00:00.000123'),
				row('t4', '2026-11-17T11:59:59.5')
			],
			replies: [row('r1', '2026-11-10T12:00:00.1', 'c/pub/general/t1')],
			members: [
				row('m1', '2026-11-04T08:00:00', 'users'),
				row('m2', '2026-11-16T23:00:00', 'users')
			]
		};
		h.query.mockImplementation(async (q: Q, opts: Opts) => {
			const r = rows[kind(q, opts)] ?? [];
			return { records: r, total: r.length };
		});
		expect(await weeklySeries(3)).toEqual([
			{ week: new Date('2026-10-27T12:00:00'), threads: 2, replies: 0, members: 0 },
			{ week: new Date('2026-11-03T12:00:00'), threads: 1, replies: 0, members: 1 },
			{ week: new Date('2026-11-10T12:00:00'), threads: 1, replies: 1, members: 1 }
		]);
		expect(h.query).toHaveBeenCalledTimes(3);
		for (const [q] of h.query.mock.calls)
			expect(q).toMatchObject({
				type: 'search',
				jq_filter: SERIES_JQ,
				from_date: '2026-10-27T12:00:00.000',
				to_date: '2026-11-17T11:59:59.999',
				sort_by: 'created_at',
				sort_type: 'ascending',
				retrieve_json_payload: false,
				retrieve_total: true,
				limit: 1000,
				offset: 0
			});
		const members = h.query.mock.calls.find(([, o]) => o?.space === 'management')!;
		expect(members[0]).toMatchObject({ subpath: '/users', search: '@roles:montada_member' });
		const threads = h.query.mock.calls.find(([q, o]) => kind(q, o) === 'threads')!;
		expect(threads[0]).toMatchObject({
			subpath: '/c',
			filter_types: ['content'],
			search: '@payload.schema_shortname:thread_*'
		});
		const replies = h.query.mock.calls.find(([q, o]) => kind(q, o) === 'replies')!;
		expect(replies[0]).toMatchObject({ subpath: '/c', filter_schema_names: ['reply'] });
	});

	it('the trimmed filter keeps only which record and when it was created', () => {
		expect(SERIES_JQ).toBe('{shortname, subpath, created_at: .attributes.created_at}');
	});

	it('also reads full records (a dmart that sent them untrimmed)', async () => {
		h.query.mockImplementation(async (q: Q, opts: Opts) => {
			const r =
				kind(q, opts) === 'threads'
					? [
							{
								shortname: 't1',
								subpath: 'c/pub/general',
								attributes: { created_at: '2026-11-12T09:00:00' }
							}
						]
					: [];
			return { records: r, total: r.length };
		});
		expect((await weeklySeries(2)).map((p) => p.threads)).toEqual([0, 1]);
		expect(h.query).toHaveBeenCalledTimes(3);
	});

	it('pages with offset until the total is read', async () => {
		const all = Array.from({ length: 2500 }, (_, i) =>
			row(`r${i}`, i < 1200 ? '2026-11-04T10:00:00' : '2026-11-11T10:00:00')
		);
		h.query.mockImplementation(async (q: Q, opts: Opts) => {
			if (kind(q, opts) !== 'replies') return { records: [], total: 0 };
			const at = q.offset ?? 0;
			return { records: all.slice(at, at + (q.limit ?? 0)), total: q.retrieve_total ? 2500 : -1 };
		});
		const s = await weeklySeries(2);
		expect(s.map((p) => p.replies)).toEqual([1200, 1300]);
		const replies = h.query.mock.calls.filter(([q, o]) => kind(q, o) === 'replies');
		expect(replies.map(([q]) => q.offset)).toEqual([0, 1000, 2000]);
		expect(h.query).toHaveBeenCalledTimes(5);
	});

	it('follows what each page brings back when dmart caps the page lower', async () => {
		const all = Array.from({ length: 450 }, (_, i) => row(`t${i}`, '2026-11-12T10:00:00'));
		h.query.mockImplementation(async (q: Q, opts: Opts) => {
			if (kind(q, opts) !== 'threads') return { records: [], total: 0 };
			const at = q.offset ?? 0;
			return { records: all.slice(at, at + 200), total: 450 };
		});
		expect((await weeklySeries(2)).map((p) => p.threads)).toEqual([0, 450]);
		const threads = h.query.mock.calls.filter(([q, o]) => kind(q, o) === 'threads');
		expect(threads.map(([q]) => q.offset)).toEqual([0, 200, 400]);
	});

	it('counts a series with more than 5 pages in the window with counters; the others stay trimmed', async () => {
		h.query.mockImplementation(async (q: Q, opts: Opts) => {
			const k = kind(q, opts);
			if (q.type === 'counters') return { records: [], total: k === 'replies' ? 7 : -99 };
			if (k === 'replies') return { records: [row('r1', '2026-11-12T10:00:00')], total: 5001 };
			return { records: [row('x', '2026-11-12T10:00:00')], total: 1 };
		});
		const s = await weeklySeries(2);
		expect(s.map((p) => [p.threads, p.replies, p.members])).toEqual([
			[0, 7, 0],
			[1, 7, 1]
		]);
		const counters = h.query.mock.calls.filter(([q]) => q.type === 'counters');
		expect(counters).toHaveLength(2);
		for (const [q, o] of counters) expect(kind(q, o)).toBe('replies');
		// the first page's total was enough to know: no more trimmed reads of the replies
		expect(
			h.query.mock.calls.filter(([q, o]) => isTrimmed(q) && kind(q, o) === 'replies')
		).toHaveLength(1);
	});

	it('falls back to counters when the rows read are not the total dmart counted', async () => {
		h.query.mockImplementation(async (q: Q, opts: Opts) => {
			const k = kind(q, opts);
			if (q.type === 'counters') return { records: [], total: 3 };
			if (k === 'members')
				return { records: [row('m1', '2026-11-12T10:00:00', 'users')], total: 2 };
			return { records: [], total: 0 };
		});
		const s = await weeklySeries(2);
		expect(s.map((p) => p.members)).toEqual([3, 3]);
		expect(s.map((p) => p.threads)).toEqual([0, 0]);
		const counters = h.query.mock.calls.filter(([q]) => q.type === 'counters');
		expect(counters.map(([, o]) => o?.space)).toEqual(['management', 'management']);
	});

	it('falls back to counters for a row it cannot date', async () => {
		h.query.mockImplementation(async (q: Q, opts: Opts) => {
			const k = kind(q, opts);
			if (q.type === 'counters') return { records: [], total: 4 };
			if (k === 'threads')
				return { records: [{ shortname: 't1', subpath: 'c/pub/a', created_at: null }], total: 1 };
			return { records: [], total: 0 };
		});
		expect((await weeklySeries(2)).map((p) => p.threads)).toEqual([4, 4]);
	});

	it('without jq on the server, returns one point per week from dated counters queries', async () => {
		h.query.mockImplementation(async (q: Q, opts: Opts) => {
			if (isTrimmed(q)) noJq();
			const k = kind(q, opts);
			const day = Number(q.from_date?.slice(8, 10));
			return { records: [], total: k === 'threads' ? day : k === 'replies' ? 2 : 1 };
		});
		const s = await weeklySeries(3);
		expect(s).toHaveLength(3);
		const counters = h.query.mock.calls.filter(([q]) => !isTrimmed(q));
		expect(counters).toHaveLength(9);
		for (const [q] of counters) {
			expect(q.type).toBe('counters');
			expect(q.from_date).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}$/);
			expect(q.to_date).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}$/);
		}
		expect(s[0].week.getTime()).toBeLessThan(s[2].week.getTime());
		expect(s.map((p) => p.threads)).toEqual(s.map((p) => p.week.getDate()));
		expect(s[1]).toMatchObject({ replies: 2, members: 1 });
	});

	it('an expired session is not retried as counters', async () => {
		h.query.mockImplementation(async (q: Q) => {
			if (isTrimmed(q)) throw new h.DmartError('expired', 401, 'jwtauth');
			return { records: [], total: 1 };
		});
		await expect(weeklySeries(3)).rejects.toThrow('expired');
		expect(h.query.mock.calls.filter(([q]) => !isTrimmed(q))).toHaveLength(0);
	});
});

describe('weeklySeries after a failed request', () => {
	it('rejects and stops sending the counters still waiting', async () => {
		let calls = 0;
		h.query.mockImplementation(async (q: Q) => {
			if (isTrimmed(q)) noJq();
			const n = ++calls;
			await Promise.resolve();
			if (n === 2) throw new Error('boom');
			return { records: [], total: 1 };
		});
		await expect(weeklySeries(12)).rejects.toThrow('boom');
		await new Promise((r) => setTimeout(r, 0));
		// the six counters already in flight finish; none of the other 30 starts
		expect(h.query.mock.calls.filter(([q]) => !isTrimmed(q)).length).toBeLessThanOrEqual(7);
	});
});

describe('topCategories', () => {
	it('aggregates threads by category subpath and sorts by count', async () => {
		h.query.mockResolvedValue({
			records: [
				{ shortname: 'aggregation', subpath: 'c', attributes: { subpath: '/c/pub/qa', n: 2 } },
				{
					shortname: 'aggregation',
					subpath: 'c',
					attributes: { subpath: '/c/pub/general', n: '3' }
				},
				{
					shortname: 'aggregation',
					subpath: 'c',
					attributes: { subpath: '/c/pubstaff/announcements', n: 1 }
				}
			],
			total: 3
		});
		expect(await topCategories(2)).toEqual([
			{ category: 'general', threads: 3 },
			{ category: 'qa', threads: 2 }
		]);
		const [q] = h.query.mock.calls[0];
		expect(q).toMatchObject({
			type: 'aggregation',
			subpath: '/c',
			aggregation_data: { group_by: ['subpath'] },
			// tsdmart defaults sort_by to created_at, which dmart can't sort a GROUP BY on (db error)
			sort_by: 'subpath'
		});
	});
});

describe('recentReplies', () => {
	it('counts replies created in the last N days', async () => {
		h.query.mockResolvedValue({ records: [], total: 4 });
		const now = new Date('2026-11-17T12:00:00');
		expect(await recentReplies(7, now)).toBe(4);
		const [q] = h.query.mock.calls[0];
		// absolute instants (epoch ms), not wall-clock strings dmart would read in its own zone
		const from = new Date('2026-11-10T12:00:00').getTime();
		expect(q).toMatchObject({
			type: 'counters',
			subpath: '/c',
			filter_schema_names: ['reply'],
			search: `@created_at:[${from} ${now.getTime()}]`
		});
		expect(q.from_date).toBeUndefined();
		expect(q.to_date).toBeUndefined();
	});
});
