import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Category, Thread } from '$lib/model/types';
import type { ThreadStats } from '$lib/forum/threads';

const h = vi.hoisted(() => ({ listThreads: vi.fn(), threadStats: vi.fn() }));
vi.mock('$lib/forum/threads', async (actual) => ({
	...(await actual<typeof import('$lib/forum/threads')>()),
	listThreads: h.listThreads,
	threadStats: h.threadStats
}));

import { invalidateAll, isCached } from '$lib/state/cache.svelte';
import { moreInCategory, pickMore } from './moreIn';

/** A category of its own per test: an entry a test made is still in the cache in the next one. */
const catOf = (key: string) => ({ key, tier: 'pub' }) as Category;
const thread = (n: string, min: number): Thread =>
	({
		uuid: n,
		ref: { subpath: '/c/pub/general', shortname: n },
		shortname: n,
		createdAt: new Date(Date.UTC(2026, 10, 18, 9, min)),
		body: {}
	}) as unknown as Thread;
const stats = (replies: number): ThreadStats => ({ replies, lastActivity: new Date(0) });

/** Lets the cache's fetch (a microtask chain) settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	vi.clearAllMocks();
	invalidateAll();
	// a pinned thread (p, older) and the four newest others (d newest)
	h.listThreads.mockResolvedValue({
		pinned: [thread('p', 1)],
		threads: [thread('d', 9), thread('c', 8), thread('b', 7), thread('a', 6)],
		total: 9
	});
	h.threadStats.mockImplementation(async (_c: Category, ts: Thread[]) => {
		return new Map(ts.map((t, i) => [t.shortname, stats(i + 1)]));
	});
});

describe('moreInCategory', () => {
	it('reads the category once, under its key, for every thread page there', async () => {
		const cat = catOf('general');
		const one = moreInCategory(cat);
		const two = moreInCategory(cat);
		await settle();
		expect(two).toBe(one);
		expect(h.listThreads).toHaveBeenCalledTimes(1);
		expect(h.listThreads).toHaveBeenCalledWith(cat, { limit: 4 });
		expect(isCached('saha:more:pub/general')).toBe(true);
	});

	it('reads the reply counts of the newest four', async () => {
		const q = moreInCategory(catOf('counts'));
		await settle();
		// (earlier tests' entries may refetch after invalidateAll: count this category's own calls)
		const own = h.threadStats.mock.calls.filter((c) => (c[0] as Category).key === 'counts');
		expect(own).toHaveLength(1);
		const asked = (own[0][1] as Thread[]).map((t) => t.shortname);
		expect(asked).toEqual(['d', 'c', 'b', 'a']);
		expect(q.data?.threads.map((t) => t.shortname)).toEqual(['d', 'c', 'b', 'a']);
	});

	it('places a pinned thread by its date among the newest', async () => {
		h.listThreads.mockResolvedValueOnce({
			pinned: [thread('p', 8)],
			threads: [thread('d', 9), thread('c', 7), thread('b', 6), thread('a', 5)],
			total: 9
		});
		const q = moreInCategory(catOf('pinned'));
		await settle();
		expect(q.data?.threads.map((t) => t.shortname)).toEqual(['d', 'p', 'c', 'b']);
	});
});

describe('pickMore', () => {
	it('drops the thread shown and keeps three, newest first, with their reply counts', async () => {
		const q = moreInCategory(catOf('drop'));
		await settle();
		const more = pickMore(q.data!, 'c');
		expect(more.map((x) => x.thread.shortname)).toEqual(['d', 'b', 'a']);
		expect(more.map((x) => x.replies)).toEqual([1, 3, 4]);
	});

	it('keeps the newest three when the thread shown is not among them', async () => {
		const q = moreInCategory(catOf('keep'));
		await settle();
		expect(pickMore(q.data!, 'zz').map((x) => x.thread.shortname)).toEqual(['d', 'c', 'b']);
	});

	it('counts no replies for a thread the stats miss', () => {
		const more = pickMore({ threads: [thread('a', 1)], stats: new Map() }, 'x');
		expect(more).toEqual([{ thread: expect.objectContaining({ shortname: 'a' }), replies: 0 }]);
	});
});
