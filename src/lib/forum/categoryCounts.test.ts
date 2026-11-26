import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('$lib/dmart/client', () => ({ query: h.query }));

import { invalidate, isCached } from '$lib/state/cache.svelte';
import { cachedThreadCounts, threadCounts } from './categoryCounts';

const group = (subpath: string, n: unknown) => ({
	resource_type: 'content',
	shortname: 'aggregation',
	subpath: 'c/pub',
	attributes: { subpath, n }
});

beforeEach(() => {
	h.query.mockReset();
	h.query.mockResolvedValue({ records: [], total: 0 });
});

describe('threadCounts', () => {
	it('counts the threads of each category, keyed by the category folder', async () => {
		h.query.mockResolvedValueOnce({
			records: [group('/c/pub/general', 3), group('c/pub/qa', 2)],
			total: 2
		});
		expect(await threadCounts(['/c/pub'])).toEqual(
			new Map([
				['/c/pub/general', 3],
				['/c/pub/qa', 2]
			])
		);
	});

	it('runs one aggregation per readable scope over threads that are not deleted', async () => {
		await threadCounts(['/c/pub', '/c/mem']);
		expect(h.query).toHaveBeenCalledTimes(2);
		expect(h.query.mock.calls.map((c) => c[0].subpath)).toEqual(['/c/pub', '/c/mem']);
		const q = h.query.mock.calls[0][0];
		expect(q).toMatchObject({ type: 'aggregation', filter_types: ['content'] });
		expect(q.search).toContain('@payload.schema_shortname:thread_*');
		expect(q.search).toContain('-@payload.body.deleted:true');
		expect(q.aggregation_data).toEqual({
			group_by: ['subpath'],
			reducers: [{ reducer_name: 'count', alias: 'n' }]
		});
		// tsdmart would default to created_at, which dmart refuses for an aggregation
		expect(q.sort_by).toBe('subpath');
	});

	it('adds the scopes together', async () => {
		h.query
			.mockResolvedValueOnce({ records: [group('/c/pub/general', 3)], total: 1 })
			.mockResolvedValueOnce({ records: [group('/c/mem/lounge', 4)], total: 1 });
		expect(await threadCounts(['/c/pub', '/c/mem'])).toEqual(
			new Map([
				['/c/pub/general', 3],
				['/c/mem/lounge', 4]
			])
		);
	});

	it('ignores groups that are not a category folder, and counts that are not numbers', async () => {
		h.query.mockResolvedValueOnce({
			records: [
				group('/c/pub/general/seed_intro', 4),
				group('/profiles/bob', 1),
				group('/c/pub/qa', 'x'),
				{ resource_type: 'content', shortname: 'aggregation', subpath: 'c/pub' }
			],
			total: 4
		});
		expect(await threadCounts(['/c/pub'])).toEqual(new Map());
	});

	it('counts a category scope on its own folder', async () => {
		h.query
			.mockResolvedValueOnce({ records: [group('/c/pub/general', 3)], total: 1 })
			.mockResolvedValueOnce({ records: [group('c/priv/f', 2)], total: 1 });
		expect(await threadCounts(['/c/pub', '/c/priv/f'])).toEqual(
			new Map([
				['/c/pub/general', 3],
				['/c/priv/f', 2]
			])
		);
		expect(h.query.mock.calls.map((c) => c[0].subpath)).toEqual(['/c/pub', '/c/priv/f']);
	});

	it('asks nothing without a readable scope', async () => {
		expect(await threadCounts([])).toEqual(new Map());
		expect(h.query).not.toHaveBeenCalled();
	});
});

describe('cachedThreadCounts', () => {
	it("is one entry per scopes, under the categories table's key, shared by every reader", async () => {
		h.query.mockResolvedValue({ records: [group('c/pub/general', 4)], total: 1 });
		const a = cachedThreadCounts(['/c/pub', '/c/mem']);
		const b = cachedThreadCounts(['/c/pub', '/c/mem']);
		expect(b).toBe(a);
		await vi.waitFor(() => expect(a.data?.get('/c/pub/general')).toBe(4));
		expect(isCached('categories:threads:/c/pub,/c/mem')).toBe(true);
		expect(h.query).toHaveBeenCalledTimes(2); // one aggregation per scope, once
	});

	it('refetches on a write in one of its scopes once, at the end of the minute', async () => {
		vi.useFakeTimers();
		try {
			const e = cachedThreadCounts(['/c/mem']);
			await vi.advanceTimersByTimeAsync(0);
			h.query.mockClear();
			invalidate('/c/mem/general');
			// read every second, as a mounted table would
			for (let t = 0; t < 59; t++) {
				void e.data;
				await vi.advanceTimersByTimeAsync(1_000);
			}
			expect(h.query).not.toHaveBeenCalled();
			for (let t = 0; t < 2; t++) {
				void e.data;
				await vi.advanceTimersByTimeAsync(1_000);
			}
			expect(h.query).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});
});
