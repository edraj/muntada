import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('$lib/dmart/client', () => c);

import { cachedBadges, fetchBadges, primeBadges } from './public';

type Q = { subpath: string; filter_shortnames?: string[]; limit?: number };

/** /badges holds these entries; the query honours filter_shortnames. */
function store(entries: Record<string, unknown>) {
	c.query.mockImplementation(async (q: Q) => {
		const names = q.filter_shortnames ?? Object.keys(entries);
		const records = names
			.filter((n) => Object.hasOwn(entries, n))
			.map((n) => ({
				resource_type: 'content',
				shortname: n,
				subpath: 'badges',
				attributes: { payload: { body: entries[n] } }
			}));
		return { records, total: records.length };
	});
}

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	c.query.mockReset();
	store({});
});

afterEach(() => {
	vi.useRealTimers();
});

describe('fetchBadges', () => {
	it('reads /badges by shortname in chunks of 500 names', async () => {
		const users = Array.from({ length: 1001 }, (_, i) => `u${i}`);
		store({ u0: { tags: ['mod'] }, u999: { tags: ['tabcdefgh'] } });
		const out = await fetchBadges(users);
		expect(c.query).toHaveBeenCalledTimes(3);
		const calls = c.query.mock.calls.map(([q]) => q as Q);
		expect(calls.map((q) => q.filter_shortnames?.length)).toEqual([500, 500, 1]);
		for (const q of calls) {
			expect(q.subpath).toBe('/badges');
			expect(q.limit).toBe(q.filter_shortnames?.length);
		}
		expect(out.size).toBe(1001);
		expect(out.get('u0')).toEqual(['mod']);
		expect(out.get('u999')).toEqual(['tabcdefgh']);
	});

	it('maps users without an entry (or with a malformed one) to []', async () => {
		store({ bob: { tags: ['admin'] }, eve: { tags: 'nope' }, joe: {} });
		const out = await fetchBadges(['bob', 'amy', 'eve', 'joe', 'bob']);
		expect(Object.fromEntries(out)).toEqual({ bob: ['admin'], amy: [], eve: [], joe: [] });
		expect(c.query).toHaveBeenCalledTimes(1);
	});

	it('sends no query for an empty list', async () => {
		expect((await fetchBadges([])).size).toBe(0);
		expect(c.query).not.toHaveBeenCalled();
	});
});

describe('cachedBadges / primeBadges', () => {
	it('cachedBadges reads one user under the key badges:<user>', async () => {
		store({ solo: { tags: ['mod'] } });
		const e = cachedBadges('solo');
		await vi.waitFor(() => expect(e.data).toEqual(['mod']));
		expect((c.query.mock.calls[0][0] as Q).filter_shortnames).toEqual(['solo']);
	});

	it('primeBadges fills every listed user with one query and skips users already cached', async () => {
		store({ p1: { tags: ['mod'] }, p2: { tags: ['admin'] }, known: { tags: ['tzzzzzzzz'] } });
		const known = cachedBadges('known');
		await vi.waitFor(() => expect(known.data).toEqual(['tzzzzzzzz']));
		c.query.mockClear();

		await primeBadges(['p1', 'p2', 'p3', 'known', 'p1']);
		expect(c.query).toHaveBeenCalledTimes(1);
		expect((c.query.mock.calls[0][0] as Q).filter_shortnames).toEqual(['p1', 'p2', 'p3']);

		const [a, b, none] = [cachedBadges('p1'), cachedBadges('p2'), cachedBadges('p3')];
		await vi.waitFor(() => expect(none.loading).toBe(false));
		expect(a.data).toEqual(['mod']);
		expect(b.data).toEqual(['admin']);
		expect(none.data).toEqual([]);
		// the entries were filled by the batch, not by one query each
		expect(c.query).toHaveBeenCalledTimes(1);

		// a second prime of the same users sends nothing
		await primeBadges(['p1', 'p2', 'p3']);
		await tick();
		expect(c.query).toHaveBeenCalledTimes(1);
	});

	it('a later refresh of a primed entry reads dmart again (the batch serves one fetch only)', async () => {
		store({ r1: { tags: ['mod'] } });
		await primeBadges(['r1']);
		const e = cachedBadges('r1');
		await vi.waitFor(() => expect(e.data).toEqual(['mod']));
		store({ r1: { tags: ['admin'] } });
		await e.refresh();
		expect(e.data).toEqual(['admin']);
	});

	it('a failed batch does not reject primeBadges; the entries carry the error', async () => {
		c.query.mockRejectedValue(new Error('offline'));
		await expect(primeBadges(['f1'])).resolves.toBeUndefined();
		const e = cachedBadges('f1');
		await vi.waitFor(() => expect(e.error?.message).toBe('offline'));
	});
});

describe('badges stay one query per page after their max age (final review I-1)', () => {
	const MIN = 60_000;
	const names = (i: number) => (c.query.mock.calls[i][0] as Q).filter_shortnames;

	it('an entry keeps its data for 10 minutes: reuse within them sends nothing', async () => {
		vi.useFakeTimers();
		store({ age1: { tags: ['mod'] } });
		const e = cachedBadges('age1');
		await vi.advanceTimersByTimeAsync(0);
		expect(e.data).toEqual(['mod']);
		await vi.advanceTimersByTimeAsync(9 * MIN);
		cachedBadges('age1');
		await vi.advanceTimersByTimeAsync(0);
		expect(c.query).toHaveBeenCalledTimes(1);
	});

	it('primeBadges refreshes entries past their max age with one batched query', async () => {
		vi.useFakeTimers();
		store({ old1: { tags: ['mod'] }, old2: { tags: ['admin'] }, new1: { tags: ['tnewone00'] } });
		await primeBadges(['old1', 'old2']);
		const [a, b] = [cachedBadges('old1'), cachedBadges('old2')];
		await vi.advanceTimersByTimeAsync(0);
		expect(a.data).toEqual(['mod']);
		expect(c.query).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(11 * MIN);
		store({ old1: { tags: ['admin'] }, old2: { tags: ['admin'] }, new1: { tags: ['tnewone00'] } });
		await primeBadges(['old1', 'old2', 'new1']);
		await vi.advanceTimersByTimeAsync(0);
		expect(c.query).toHaveBeenCalledTimes(2);
		expect(names(1)).toEqual(['old1', 'old2', 'new1']);
		expect(a.data).toEqual(['admin']); // refreshed from the batch
		expect(b.data).toEqual(['admin']);

		// the chips reading them now send nothing more
		cachedBadges('old1');
		cachedBadges('old2');
		cachedBadges('new1');
		await vi.advanceTimersByTimeAsync(1_000);
		expect(c.query).toHaveBeenCalledTimes(2);
	});

	it('a refocus past the max age costs one query when the page primes again', async () => {
		vi.useFakeTimers();
		store({ fo1: { tags: ['mod'] }, fo2: { tags: [] }, fo3: { tags: ['admin'] } });
		await primeBadges(['fo1', 'fo2', 'fo3']);
		const shown = ['fo1', 'fo2', 'fo3'].map((u) => cachedBadges(u));
		await vi.advanceTimersByTimeAsync(0);
		expect(c.query).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(11 * MIN);
		shown.forEach((e) => void e.data); // on screen
		// the window regains focus: old entries are due a refetch, and the page primes them again
		window.dispatchEvent(new Event('focus'));
		await primeBadges(['fo1', 'fo2', 'fo3']);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(c.query).toHaveBeenCalledTimes(2);
		expect(names(1)).toEqual(['fo1', 'fo2', 'fo3']);
	});

	it('an invalidated (stale) entry is primed again too', async () => {
		vi.useFakeTimers();
		store({ st1: { tags: ['mod'] } });
		await primeBadges(['st1']);
		const e = cachedBadges('st1');
		await vi.advanceTimersByTimeAsync(11_000); // read over 10 s ago: no longer in use
		const { invalidate } = await import('$lib/state/cache.svelte');
		invalidate('/badges');
		store({ st1: { tags: [] } });
		await primeBadges(['st1']);
		await vi.advanceTimersByTimeAsync(0);
		expect(c.query).toHaveBeenCalledTimes(2);
		expect(e.data).toEqual([]);
	});
});
