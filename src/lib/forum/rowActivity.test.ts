// Halqa's row reads (rowActivity.ts) through the cache, one entry per row: a page's rows go out in
// one query, "Load more" asks only for the rows it adds, and a row refetched alone goes out alone.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Thread } from '$lib/model/types';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('$lib/dmart/client', async (actual) => ({
	...(await actual<typeof import('$lib/dmart/client')>()),
	query: h.query
}));

import { invalidate, invalidateAll } from '$lib/state/cache.svelte';
import { cachedLastReply, cachedRepliesToday, todayStart, type ActivityItem } from './rowActivity';

const SCOPES = ['/c/pub'];
const AT = '2026-12-03T10:00:00.000000';
const path = (n: string) => `/c/pub/general/${n}`;
const thread = (n: string) =>
	({
		ref: { subpath: '/c/pub/general', shortname: n },
		shortname: n,
		owner: 'starter',
		createdAt: new Date('2026-12-01T10:00:00Z'),
		body: { title: n, body: '', deleted: false }
	}) as unknown as Thread;
const item = (n: string): ActivityItem => ({
	thread: thread(n),
	stats: { replies: 2, lastActivity: new Date('2026-12-03T10:00:00Z'), lastReplyRaw: AT }
});
const names = (p: string, from: number, n: number) =>
	Array.from({ length: n }, (_, i) => `${p}${from + i}`);

/** The thread paths one recorded query asked for (its `@subpath:` list). */
const asked = (call: unknown[]) =>
	((call[0] as { search: string }).search.match(/@subpath:(\S+)/)?.[1] ?? '').split('|');

/** Lets the entries' fetches (microtasks, then the loader's turn) settle. */
const settle = async () => {
	for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(async () => {
	h.query.mockReset();
	// a reply at each asked path, posted at AT, by `writer`; an aggregation counts 1 for each
	h.query.mockImplementation(async (q: { type?: string; search: string }) => {
		const paths = asked([q]);
		if (q.type === 'aggregation')
			return { records: paths.map((p) => ({ attributes: { subpath: p.slice(1), n: 1 } })) };
		return {
			records: paths.map((p) => ({
				resource_type: 'content',
				subpath: p,
				shortname: `r_${p.split('/').pop()}`,
				attributes: {
					created_at: AT,
					owner_shortname: 'writer',
					payload: { body: { body: `In ${p}`, deleted: false } }
				}
			}))
		};
	});
	// the earlier tests' entries, still counted in use, refetch once on the reset: let them, then
	// count from zero
	invalidateAll();
	await new Promise((r) => setTimeout(r, 400));
	await settle();
	h.query.mockClear();
});

describe('the newest replies, one cache entry per row', () => {
	it('asks once for a page, then only for the rows each "Load more" adds', async () => {
		const pages = [names('a', 0, 3), names('b', 0, 3), names('c', 0, 3)];
		let shown: string[] = [];
		for (const page of pages) {
			shown = [...shown, ...page];
			const entries = shown.map((n) => cachedLastReply(item(n), SCOPES));
			await settle();
			expect(entries.map((e) => e.data?.owner)).toEqual(shown.map(() => 'writer'));
		}
		expect(h.query).toHaveBeenCalledTimes(3);
		expect(h.query.mock.calls.map((c) => asked(c).sort())).toEqual(
			pages.map((p) => p.map(path).sort())
		);
		expect(cachedLastReply(item('b1'), SCOPES).data).toEqual({
			owner: 'writer',
			body: `In ${path('b1')}`,
			deleted: false
		});
	});

	it('refetches only the row whose thread changed', async () => {
		const shown = names('d', 0, 4);
		shown.forEach((n) => cachedLastReply(item(n), SCOPES));
		await settle();
		expect(h.query).toHaveBeenCalledTimes(1);
		invalidate(path('d2'));
		await new Promise((r) => setTimeout(r, 400));
		shown.forEach((n) => cachedLastReply(item(n), SCOPES));
		await settle();
		expect(h.query).toHaveBeenCalledTimes(2);
		expect(asked(h.query.mock.calls[1])).toEqual([path('d2')]);
	});

	it('takes a new entry when a newer reply comes (its time is in the key)', async () => {
		cachedLastReply(item('e0'), SCOPES);
		await settle();
		const later = item('e0');
		later.stats = { ...later.stats, lastReplyRaw: '2026-12-03T11:00:00.000000' };
		cachedLastReply(later, SCOPES);
		await settle();
		expect(h.query).toHaveBeenCalledTimes(2);
	});
});

describe("today's replies, one cache entry per row", () => {
	const now = new Date(2026, 11, 3, 15, 0);

	it('asks once for a page, then only for the rows each "Load more" adds', async () => {
		const pages = [names('f', 0, 2), names('g', 0, 2), names('h', 0, 2)];
		let shown: string[] = [];
		for (const page of pages) {
			shown = [...shown, ...page];
			const entries = shown.map((n) => cachedRepliesToday(thread(n), SCOPES, now));
			await settle();
			expect(entries.map((e) => e.data)).toEqual(shown.map(() => 1));
		}
		expect(h.query).toHaveBeenCalledTimes(3);
		expect(h.query.mock.calls.map((c) => asked(c).sort())).toEqual(
			pages.map((p) => p.map(path).sort())
		);
	});

	it('counts 0 for a row the aggregation has no group for', async () => {
		h.query.mockResolvedValueOnce({ records: [] });
		const e = cachedRepliesToday(thread('i0'), SCOPES, now);
		await settle();
		expect(e.data).toBe(0);
	});

	it('keeps its entries all day and starts afresh at local midnight', async () => {
		cachedRepliesToday(thread('j0'), SCOPES, now);
		await settle();
		cachedRepliesToday(thread('j0'), SCOPES, new Date(2026, 11, 3, 23, 59));
		await settle();
		expect(h.query).toHaveBeenCalledTimes(1);
		cachedRepliesToday(thread('j0'), SCOPES, new Date(2026, 11, 4, 0, 1));
		await settle();
		expect(h.query).toHaveBeenCalledTimes(2);
		expect(todayStart(new Date(2026, 11, 4, 0, 1))).toEqual(new Date(2026, 11, 4));
	});
});
