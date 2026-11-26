// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { alreadyExists, createContext, failureOf, readConf } from './context.mjs';

const conf = {
	plugin: 'montada_follow',
	space: 'montada',
	dmart_url: 'http://d:8383',
	bot: 'montada_notifier'
};

function make(callback: (op: string, args?: unknown) => Promise<unknown>, fetch?: unknown) {
	let t = 1_000_000;
	const ctx = createContext({
		conf,
		dir: '/x',
		callback,
		fetch: fetch as typeof globalThis.fetch,
		now: () => t,
		log: () => {}
	});
	return { ctx, advance: (ms: number) => (t += ms) };
}

describe('readConf', () => {
	it('reads montada.json and refuses one without a space or URL', () => {
		const dir = mkdtempSync(join(tmpdir(), 'montada-conf-'));
		try {
			writeFileSync(join(dir, 'montada.json'), JSON.stringify({ ...conf, dmart_url: 'http://d/' }));
			expect(readConf(dir)).toMatchObject({ space: 'montada', dmart_url: 'http://d' });
			writeFileSync(join(dir, 'montada.json'), JSON.stringify({ dmart_url: 'http://d' }));
			expect(() => readConf(dir)).toThrow(/space/);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("dmart's refusals", () => {
	it('reads the record-level failure and knows "entry exists"', () => {
		const exists = {
			status: 'failed',
			error: { code: 430, info: [{ failed: [{ error: 'entry exists', error_code: 400 }] }] }
		};
		expect(failureOf(exists)).toEqual({ code: 400, message: 'entry exists' });
		expect(alreadyExists(exists)).toBe(true);
		expect(alreadyExists({ status: 'failed', error: { code: 401, message: 'no access' } })).toBe(
			false
		);
	});
});

describe('the context', () => {
	it("trusts the forum's settings for a few seconds, then reads them again", async () => {
		const callback = vi.fn(async () => ({
			shortname: 'forum',
			payload: { body: { features: { follow_alerts: true } } }
		}));
		const { ctx, advance } = make(callback);
		expect(await ctx.settings()).toEqual({ features: { follow_alerts: true } });
		await ctx.settings();
		expect(callback).toHaveBeenCalledTimes(1);
		expect(callback).toHaveBeenCalledWith('load_entry', {
			space: 'montada',
			subpath: '/settings',
			shortname: 'forum',
			resource_type: 'content'
		});
		advance(6_000);
		await ctx.settings();
		expect(callback).toHaveBeenCalledTimes(2);
	});

	it("trusts a readiness marker's presence (or absence) as long as the settings", async () => {
		let there = false;
		const callback = vi.fn(async (_op: string, args?: unknown) =>
			there ? { shortname: (args as { shortname: string }).shortname } : { entry: null }
		);
		const { ctx, advance } = make(callback);
		expect(await ctx.marker('follow_topics_ready')).toBe(false);
		there = true;
		expect(await ctx.marker('follow_topics_ready')).toBe(false);
		expect(callback).toHaveBeenCalledTimes(1);
		expect(callback).toHaveBeenCalledWith('load_entry', {
			space: 'montada',
			subpath: '/settings',
			shortname: 'follow_topics_ready',
			resource_type: 'content'
		});
		advance(6_000);
		expect(await ctx.marker('follow_topics_ready')).toBe(true);
	});

	it('reads a missing entry as null', async () => {
		const { ctx } = make(async () => ({ entry: null }));
		expect(await ctx.loadEntry('/prefs/bob', 'mutes')).toBeNull();
	});

	it("keeps the bot's token until a minute before it ends; null when dmart refuses one", async () => {
		const callback = vi.fn(async () => ({ access_token: 'tok', expires_in: 600 }));
		const { ctx, advance } = make(callback);
		expect(await ctx.token()).toBe('tok');
		advance(500_000);
		await ctx.token();
		expect(callback).toHaveBeenCalledTimes(1);
		advance(60_000);
		await ctx.token();
		expect(callback).toHaveBeenCalledTimes(2);
		const refused = make(async () => ({ error: "the plugin's bot is not a usable bot account" }));
		expect(await refused.ctx.token()).toBeNull();
	});

	it('asks for a new token and tries once more when dmart answers 401, then uses the new one', async () => {
		let issued = 0;
		const callback = vi.fn(async (op: string) =>
			op === 'get_token' ? { access_token: `tok${++issued}`, expires_in: 600 } : null
		);
		const live = new Set(['tok2']);
		const fetch = vi.fn(async (_url: string, init: RequestInit) => {
			const tok = String((init.headers as Record<string, string>).authorization).slice(7);
			return live.has(tok)
				? { status: 200, ok: true, json: async () => ({ status: 'success', records: [] }) }
				: {
						status: 401,
						ok: false,
						json: async () => ({ status: 'failed', error: { message: 'Invalid Token' } })
					};
		});
		const { ctx } = make(callback, fetch);
		const old = (await ctx.token()) as string;
		expect(old).toBe('tok1');
		// dmart passwd revoked tok1: the call is made again with a new token
		expect(await ctx.query({ subpath: '/c' }, old)).toMatchObject({ http: 200 });
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(callback).toHaveBeenCalledTimes(2);
		// the exchange's other calls still pass tok1: they go out with tok2 at once
		expect(await ctx.request('create', { shortname: 'x' }, old)).toMatchObject({ http: 200 });
		expect(fetch).toHaveBeenCalledTimes(3);
		const third = fetch.mock.calls[2][1] as RequestInit;
		expect(third.headers).toMatchObject({ authorization: 'Bearer tok2' });
		expect(await ctx.token()).toBe('tok2');
		// a 401 again (the new token refused too) is answered, not retried for ever
		live.clear();
		expect(await ctx.query({ subpath: '/c' }, 'tok2')).toMatchObject({ http: 401 });
		expect(fetch).toHaveBeenCalledTimes(5);
	});

	it('writes and queries over REST as the bot, in the forum space', async () => {
		const fetch = vi.fn(async () => ({
			status: 200,
			ok: true,
			json: async () => ({ status: 'success', records: [] })
		}));
		const { ctx } = make(async () => null, fetch);
		expect(
			await ctx.request('create', { resource_type: 'content', shortname: 'x' }, 'tok')
		).toMatchObject({ http: 200, status: 'success' });
		await ctx.query({ subpath: '/follows' }, 'tok');
		const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('http://d:8383/managed/request');
		expect(init.headers).toMatchObject({ authorization: 'Bearer tok' });
		expect(JSON.parse(String(init.body))).toEqual({
			space_name: 'montada',
			request_type: 'create',
			records: [{ resource_type: 'content', shortname: 'x' }]
		});
		const [qurl, qinit] = fetch.mock.calls[1] as unknown as [string, RequestInit];
		expect(qurl).toBe('http://d:8383/managed/query');
		expect(JSON.parse(String(qinit.body))).toEqual({
			type: 'search',
			search: '',
			space_name: 'montada',
			subpath: '/follows'
		});
	});
});
