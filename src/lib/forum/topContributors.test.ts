import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ client: { query: vi.fn() } }));
vi.mock('$lib/dmart/client', async (orig) => ({
	...(await orig<typeof import('$lib/dmart/client')>()),
	...h.client
}));

import { LIVE_POST } from './postCounts';
import {
	TOP_MAX_PAGES,
	TOP_PAGE,
	TOP_SHOWN,
	fetchTopContributors,
	mergeCounts,
	monthStart
} from './topContributors';

beforeEach(() => {
	vi.clearAllMocks();
	h.client.query.mockReset().mockResolvedValue({ records: [], total: 0 });
});
afterEach(() => {
	vi.useRealTimers();
});

type Q = { subpath: string; offset: number; search: string };
/** `count` aggregation rows of one post each, named `<prefix><index>`. */
const rows = (count: number, prefix = 'u') => ({
	records: Array.from({ length: count }, (_, i) => ({
		attributes: { owner_shortname: `${prefix}${String(i).padStart(4, '0')}`, n: 1 }
	})),
	total: -1
});
const one = (owner: string, n: number) => ({
	records: [{ attributes: { owner_shortname: owner, n } }]
});
const calls = () => h.client.query.mock.calls.map(([q]) => q as Q);

describe('monthStart', () => {
	it('is the 1st of the UTC month at midnight', () => {
		expect(monthStart(new Date('2026-12-31T23:30:00Z')).toISOString()).toBe(
			'2026-12-01T00:00:00.000Z'
		);
		expect(monthStart(new Date('2027-01-01T00:10:00Z')).toISOString()).toBe(
			'2027-01-01T00:00:00.000Z'
		);
	});
});

describe('mergeCounts', () => {
	it('sums per owner and sorts by posts', () => {
		expect(
			mergeCounts(
				[
					[
						{ owner: 'a', n: 2 },
						{ owner: 'b', n: 5 }
					],
					[{ owner: 'a', n: 4 }]
				],
				10
			)
		).toEqual([
			{ user: 'a', posts: 6 },
			{ user: 'b', posts: 5 }
		]);
	});
	it('breaks ties by name and cuts to top', () => {
		const rows = [
			[
				{ owner: 'c', n: 1 },
				{ owner: 'b', n: 1 },
				{ owner: 'a', n: 1 }
			]
		];
		expect(mergeCounts(rows, 2)).toEqual([
			{ user: 'a', posts: 1 },
			{ user: 'b', posts: 1 }
		]);
	});
	it('skips non-shortnames and non-finite counts', () => {
		expect(
			mergeCounts(
				[
					[
						{ owner: 'a b', n: 3 },
						{ owner: 7, n: 3 },
						{ owner: 'ok', n: 'x' },
						{ owner: 'fine', n: '2' }
					]
				],
				10
			)
		).toEqual([{ user: 'fine', posts: 2 }]);
	});
});

describe('fetchTopContributors', () => {
	it('asks each scope for every author since the month began, in epoch milliseconds', async () => {
		h.client.query.mockImplementation(async (q: Q) => one('a', q.subpath === 'c/pub' ? 2 : 1));
		const since = monthStart(new Date('2026-11-30T22:47:17Z'));
		const out = await fetchTopContributors(['c/pub', 'c/mem'], since);
		expect(h.client.query).toHaveBeenCalledTimes(2);
		for (const subpath of ['c/pub', 'c/mem'])
			expect(h.client.query).toHaveBeenCalledWith({
				type: 'aggregation',
				subpath,
				filter_types: ['content'],
				search: `@created_at:[${Date.UTC(2026, 10, 1)} 32503679999000] ${LIVE_POST}`,
				aggregation_data: {
					group_by: ['owner_shortname'],
					reducers: [{ reducer_name: 'count', alias: 'n' }]
				},
				// the group key: dmart drops a sort by the count's alias, and offsets need an order
				sort_by: 'owner_shortname',
				sort_type: 'ascending',
				limit: 1000,
				offset: 0
			});
		expect(out).toEqual([{ user: 'a', posts: 3 }]);
	});
	it('starts at this month by default', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-15T10:00:00Z'));
		await fetchTopContributors(['c/pub']);
		expect(calls()[0].search).toContain(`@created_at:[${Date.UTC(2026, 11, 1)} `);
	});
	it('reads the next page while a page comes back full, and stops at a short one', async () => {
		h.client.query.mockImplementation(async (q: Q) =>
			q.offset === 0 ? rows(TOP_PAGE) : one('z', 5)
		);
		const out = await fetchTopContributors(['c/pub']);
		expect(calls().map((q) => q.offset)).toEqual([0, 1000]);
		expect(out[0]).toEqual({ user: 'z', posts: 5 });
		expect(out).toHaveLength(TOP_SHOWN);
	});
	it('stops after a page that comes back empty', async () => {
		h.client.query.mockImplementation(async (q: Q) => (q.offset === 0 ? rows(TOP_PAGE) : rows(0)));
		await fetchTopContributors(['c/pub']);
		expect(calls().map((q) => q.offset)).toEqual([0, 1000]);
	});
	it('reads at most TOP_MAX_PAGES pages per scope', async () => {
		expect(TOP_PAGE).toBe(1000);
		expect(TOP_MAX_PAGES).toBe(10);
		h.client.query.mockImplementation(async (q: Q) => rows(TOP_PAGE, `p${q.offset / TOP_PAGE}x`));
		const out = await fetchTopContributors(['c/pub']);
		expect(calls().map((q) => q.offset)).toEqual(
			Array.from({ length: TOP_MAX_PAGES }, (_, i) => i * TOP_PAGE)
		);
		expect(out).toHaveLength(TOP_SHOWN);
	});
	it('pages each scope on its own and sums an author across scopes', async () => {
		// keyed on the request: the scopes run concurrently, so call order says nothing
		h.client.query.mockImplementation(async (q: Q) => {
			if (q.subpath === 'c/pub') return q.offset === 0 ? rows(TOP_PAGE) : one('z', 2);
			return one('z', 3);
		});
		const out = await fetchTopContributors(['c/pub', 'c/mem']);
		expect(
			calls()
				.map((q) => `${q.subpath}@${q.offset}`)
				.sort()
		).toEqual(['c/mem@0', 'c/pub@0', 'c/pub@1000']);
		expect(out[0]).toEqual({ user: 'z', posts: 5 });
	});
	it('shows the ten biggest by default', async () => {
		expect(TOP_SHOWN).toBe(10);
		h.client.query.mockResolvedValueOnce(rows(12));
		expect(await fetchTopContributors(['c/pub'])).toHaveLength(10);
	});
	it('asks nothing without scopes', async () => {
		expect(await fetchTopContributors([])).toEqual([]);
		expect(h.client.query).not.toHaveBeenCalled();
	});
});
