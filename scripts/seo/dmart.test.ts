// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createClient, DmartReadError } from './dmart.mjs';

/** A fake clock: sleep moves it on. */
function clock() {
	let t = 1000;
	const slept: number[] = [];
	return {
		now: () => t,
		sleep: async (ms: number) => {
			slept.push(ms);
			t += ms;
		},
		advance: (ms: number) => (t += ms),
		slept
	};
}

type Answer = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

function fakeFetch(answers: Answer[]) {
	const calls: { url: string; init: RequestInit }[] = [];
	const fn = (async (url: string, init: RequestInit) => {
		calls.push({ url, init });
		const a = answers.shift();
		if (!a) throw new Error('no more answers');
		if (a instanceof Error) throw a;
		return new Response(a.body === undefined ? '' : JSON.stringify(a.body), {
			status: a.status,
			headers: a.headers
		});
	}) as unknown as typeof fetch;
	return { fn, calls };
}

const ok = (records: unknown[] = [], total?: number) => ({
	status: 200,
	body: { status: 'success', records, attributes: total === undefined ? {} : { total } }
});

describe('createClient', () => {
	it('spaces its requests at least delayMs apart', async () => {
		const c = clock();
		const f = fakeFetch([ok(), ok(), ok()]);
		const client = createClient({
			dmartUrl: 'http://dmart/',
			space: 'montada',
			delayMs: 500,
			fetch: f.fn,
			now: c.now,
			sleep: c.sleep
		});
		await client.query({ subpath: '/a' });
		await client.query({ subpath: '/b' });
		c.advance(800);
		await client.query({ subpath: '/c' });
		expect(c.slept).toEqual([500]);
		expect(client.requests()).toBe(3);
		expect(f.calls[0].url).toBe('http://dmart/public/query');
		expect(JSON.parse(String(f.calls[0].init.body))).toEqual({
			type: 'search',
			search: '',
			subpath: '/a',
			space_name: 'montada'
		});
	});

	it('retries a 429 after Retry-After, a 5xx and a network failure after a pause', async () => {
		const c = clock();
		const f = fakeFetch([
			{ status: 429, body: {}, headers: { 'retry-after': '7' } },
			{ status: 502, body: {} },
			new TypeError('fetch failed'),
			ok([{ shortname: 'x' }], 1)
		]);
		const client = createClient({
			dmartUrl: 'http://dmart',
			space: 's',
			delayMs: 0,
			fetch: f.fn,
			now: c.now,
			sleep: c.sleep
		});
		const r = await client.query({ subpath: '/x' });
		expect(r).toEqual({ records: [{ shortname: 'x' }], total: 1 });
		expect(c.slept).toEqual([7000, 10_000, 20_000]);
	});

	it('gives up after its retries, and a refusal is never retried', async () => {
		const c = clock();
		const f = fakeFetch([{ status: 503 }, { status: 503 }, { status: 503 }]);
		const client = createClient({
			dmartUrl: 'http://dmart',
			space: 's',
			delayMs: 0,
			retries: 2,
			fetch: f.fn,
			now: c.now,
			sleep: c.sleep
		});
		await expect(client.query({ subpath: '/x' })).rejects.toThrow(/HTTP 503, after 3 tries/);

		const refused = fakeFetch([
			{ status: 401, body: { status: 'failed', error: { code: 47, message: 'no' } } }
		]);
		const c2 = createClient({ dmartUrl: 'http://d', space: 's', delayMs: 0, fetch: refused.fn });
		const err = await c2.query({ subpath: '/x' }).catch((e) => e);
		expect(err).toBeInstanceOf(DmartReadError);
		expect(err).toMatchObject({ status: 401, code: 47 });
		expect(refused.calls).toHaveLength(1);
	});

	it('reports a total only when dmart gives one', async () => {
		const f = fakeFetch([ok([{}, {}], 7), ok([{}, {}]), ok([{}], -1)]);
		const client = createClient({ dmartUrl: 'http://d', space: 's', delayMs: 0, fetch: f.fn });
		expect((await client.query({ subpath: '/x' })).total).toBe(7);
		expect((await client.query({ subpath: '/x' })).total).toBeNull();
		expect((await client.query({ subpath: '/x' })).total).toBeNull();
	});

	it('reads an entry, null when it is not there', async () => {
		const f = fakeFetch([
			{ status: 200, body: { shortname: 'forum', payload: { body: {} } } },
			{ status: 404, body: { status: 'failed', error: { code: 220, message: 'not found' } } }
		]);
		const client = createClient({ dmartUrl: 'http://d', space: 'منتدى', delayMs: 0, fetch: f.fn });
		expect(await client.entry('/settings', 'forum', { attachments: true })).toMatchObject({
			shortname: 'forum'
		});
		expect(await client.entry('/c/pub/عام', 'x')).toBeNull();
		expect(f.calls[0].url).toBe(
			`http://d/public/entry/content/${encodeURIComponent('منتدى')}/settings/forum?retrieve_json_payload=true&retrieve_attachments=true`
		);
		expect(f.calls[1].url).toContain(`/c/pub/${encodeURIComponent('عام')}/x?`);
	});
});
