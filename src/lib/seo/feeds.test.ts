import { afterEach, describe, expect, it, vi } from 'vitest';
import { feeds, FEEDS_KEY, isFeedType, probeFeeds } from './feeds.svelte';

/** A sessionStorage stand-in. */
function memoryStore(init: Record<string, string> = {}): Storage {
	const data = new Map(Object.entries(init));
	return {
		get length() {
			return data.size;
		},
		clear: () => data.clear(),
		getItem: (k: string) => data.get(k) ?? null,
		key: (n: number) => [...data.keys()][n] ?? null,
		removeItem: (k: string) => void data.delete(k),
		setItem: (k: string, v: string) => void data.set(k, String(v))
	};
}

/** fetch answering every request with `status` and `type`. */
const answering = (status: number, type: string | null) =>
	vi.fn(
		async () => new Response(null, { status, headers: type ? { 'content-type': type } : undefined })
	);

afterEach(() => {
	vi.unstubAllGlobals();
	sessionStorage.clear();
});

describe('isFeedType', () => {
	it('takes the XML media types, with or without parameters', () => {
		for (const t of [
			'application/rss+xml',
			'application/rss+xml; charset=utf-8',
			'text/xml',
			'Text/XML; charset=UTF-8',
			'application/xml',
			'application/atom+xml'
		]) {
			expect(isFeedType(t), t).toBe(true);
		}
	});

	it("refuses the app's own page and anything else", () => {
		for (const t of [
			null,
			'',
			'text/html',
			'text/html; charset=utf-8',
			'application/json',
			'xml'
		]) {
			expect(isFeedType(t), String(t)).toBe(false);
		}
	});
});

describe('probeFeeds', () => {
	it('one HEAD /feed.xml: served with an XML type', async () => {
		const fetch = answering(200, 'application/rss+xml; charset=utf-8');
		const store = memoryStore();
		expect(await probeFeeds(fetch, store)).toBe(true);
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch).toHaveBeenCalledWith('/feed.xml', { method: 'HEAD', cache: 'no-cache' });
		expect(store.getItem(FEEDS_KEY)).toBe('1');
	});

	it("not served: the SPA fallback's page, a missing file, a failed request", async () => {
		for (const fetch of [
			answering(200, 'text/html'),
			answering(404, 'application/rss+xml'),
			answering(200, null),
			vi.fn(async () => {
				throw new TypeError('offline');
			})
		]) {
			const store = memoryStore();
			expect(await probeFeeds(fetch, store)).toBe(false);
			expect(store.getItem(FEEDS_KEY)).toBe('0');
		}
	});

	it("the session's answer, once given, without asking again", async () => {
		const fetch = answering(200, 'application/rss+xml');
		expect(await probeFeeds(fetch, memoryStore({ [FEEDS_KEY]: '0' }))).toBe(false);
		expect(await probeFeeds(fetch, memoryStore({ [FEEDS_KEY]: '1' }))).toBe(true);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('asks every time where the browser keeps nothing', async () => {
		const fetch = answering(200, 'text/xml');
		const broken = {
			...memoryStore(),
			getItem: () => {
				throw new Error('denied');
			},
			setItem: () => {
				throw new Error('denied');
			}
		} as Storage;
		expect(await probeFeeds(fetch, broken)).toBe(true);
		expect(await probeFeeds(fetch, null)).toBe(true);
		expect(fetch).toHaveBeenCalledTimes(2);
	});
});

describe('feeds', () => {
	it('asks once for the page load, its answer shared and kept for the session', async () => {
		const fetch = answering(200, 'application/rss+xml');
		vi.stubGlobal('fetch', fetch);
		expect(feeds.available).toBeNull();
		const [a, b] = await Promise.all([feeds.ask(), feeds.ask()]);
		expect(await feeds.ask()).toBe(true);
		expect([a, b]).toEqual([true, true]);
		expect(feeds.available).toBe(true);
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(sessionStorage.getItem(FEEDS_KEY)).toBe('1');
	});
});
