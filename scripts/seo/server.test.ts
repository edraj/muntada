// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSeoHandler } from './server.mjs';
import { categoryRecord, replyRecord, settingsEntry, threadRecord } from './forum.testkit';

const INDEX = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Montada</title></head>
<body><div id="app"></div></body>
</html>`;

interface MockState {
	repliesPerPage: 10 | 25 | 50;
	allowIndexing: boolean;
	indexNowKey: string | null;
	failDmart: boolean;
	dmartCalls: number;
}

function makeMockFetch(state: MockState) {
	const catPub = categoryRecord('general', 'pub');
	const catMem = categoryRecord('members', 'mem');
	const t1 = threadRecord('/c/pub/general', 't1', {
		title: 'Hello world',
		body: 'Opening post body',
		tags: ['rust', 'rare']
	});
	const t2 = threadRecord('/c/pub/general', 't2', {
		title: 'Second thread',
		body: 'More rust',
		tags: ['rust']
	});
	const allReplies = Array.from({ length: 22 }, (_, i) =>
		replyRecord(
			'/c/pub/general/t1',
			`r${i + 1}`,
			{ body: `Reply body #${i + 1}` },
			{
				owner: 'bob',
				created: `2026-12-01T00:${String(i).padStart(2, '0')}:00.000000`
			}
		)
	);

	return (async (input: string | URL, init?: RequestInit) => {
		state.dmartCalls++;
		if (state.failDmart) return new Response('rate limited', { status: 429 });
		const url = new URL(String(input));

		if (url.pathname === '/public/entry/content/montada/settings/forum') {
			return Response.json(
				settingsEntry({
					default_locale: 'en',
					threads: { replies_per_page: state.repliesPerPage },
					seo: {
						public_url: 'https://forum.example',
						allow_indexing: state.allowIndexing,
						indexnow: { enabled: !!state.indexNowKey, key: state.indexNowKey },
						index_tags: true,
						tag_min_threads: 2
					},
					pages: { rules: true, about: false }
				})
			);
		}
		if (url.pathname === '/public/entry/content/montada/settings/pages') {
			return Response.json({
				shortname: 'pages',
				updated_at: '2026-12-05T10:00:00.000000',
				payload: { body: { rules: '# Forum Rules\n\nBe kind.' } }
			});
		}
		if (url.pathname === '/public/entry/content/montada/c/pub/general/t1') {
			return Response.json({
				shortname: 't1',
				owner_shortname: t1.attributes.owner_shortname,
				created_at: t1.attributes.created_at,
				updated_at: t1.attributes.updated_at,
				payload: t1.attributes.payload
			});
		}
		if (url.pathname.startsWith('/public/entry/')) {
			return Response.json(
				{ status: 'failed', error: { code: 220, message: 'not found' } },
				{ status: 404 }
			);
		}

		if (url.pathname === '/public/query') {
			const q = JSON.parse(String(init?.body ?? '{}'));
			if (q.subpath === '/categories') {
				return Response.json({ status: 'success', records: [catPub, catMem] });
			}
			if (q.type === 'aggregation') {
				return Response.json({
					status: 'success',
					records: [
						{
							attributes: {
								subpath: '/c/pub/general/t1',
								n: allReplies.length,
								last: '2026-12-01T00:21:00.000000'
							}
						}
					]
				});
			}
			if (q.subpath === '/c/pub/general/t1') {
				const off = Number(q.offset ?? 0);
				const lim = Number(q.limit ?? 50);
				return Response.json({
					status: 'success',
					attributes: { total: allReplies.length },
					records: allReplies.slice(off, off + lim)
				});
			}
			if (q.subpath === '/c/pub/general' || q.subpath === '/c/pub') {
				const search = String(q.search ?? '');
				const list = search.includes('@payload.body.tags:rare') ? [t1] : [t1, t2];
				return Response.json({
					status: 'success',
					attributes: { total: list.length },
					records: list
				});
			}
			if (q.subpath === '/profiles') {
				return Response.json({
					status: 'success',
					records: [
						{
							subpath: '/profiles/alice',
							attributes: { payload: { body: { displayname: 'Alice' } } }
						},
						{ subpath: '/profiles/bob', attributes: { payload: { body: { displayname: 'Bob' } } } }
					]
				});
			}
			return Response.json({ status: 'success', records: [] });
		}
		return new Response('not found', { status: 404 });
	}) as unknown as typeof fetch;
}

const dirs: string[] = [];
const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
	while (servers.length) {
		const s = servers.pop()!;
		await new Promise((r) => s.close(() => r(undefined)));
	}
	while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

async function boot(
	state: MockState,
	extra: { invalidateSecret?: string | null; now?: () => number } = {}
) {
	const webRoot = mkdtempSync(join(tmpdir(), 'montada-serve-'));
	dirs.push(webRoot);
	writeFileSync(join(webRoot, 'index.html'), INDEX);
	mkdirSync(join(webRoot, '_app', 'immutable'), { recursive: true });
	writeFileSync(join(webRoot, '_app', 'immutable', 'chunk.js'), 'console.log(1);');

	const { handler, runtime } = createSeoHandler({
		dmartUrl: 'http://dmart.local',
		publicDmartUrl: '/api',
		space: 'montada',
		publicUrl: 'https://forum.example',
		webRoot,
		dynamicConfigJson: true,
		invalidateSecret: extra.invalidateSecret === undefined ? 'top-secret' : extra.invalidateSecret,
		freshTtlMs: 60_000,
		staleTtlMs: 600_000,
		fetch: makeMockFetch(state),
		now: extra.now,
		sleep: async () => {}
	});

	const server = createServer((req, res) => {
		void handler(req, res);
	});
	servers.push(server);
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	const addr = server.address();
	const port = typeof addr === 'object' && addr ? addr.port : 0;
	return { base: `http://127.0.0.1:${port}`, runtime };
}

describe('montada-serve HTTP server', () => {
	it('serves public SSR HTML, real 301s, real 404s, robots, sitemap, RSS, IndexNow key, and static assets', async () => {
		const state: MockState = {
			repliesPerPage: 10,
			allowIndexing: true,
			indexNowKey: 'abc1234567890def',
			failDmart: false,
			dmartCalls: 0
		};
		const { base } = await boot(state);

		// Static immutable asset + dynamic config.json
		const asset = await fetch(`${base}/_app/immutable/chunk.js`);
		expect(asset.status).toBe(200);
		expect(asset.headers.get('cache-control')).toContain('immutable');

		const cfg = await fetch(`${base}/config.json`);
		expect(cfg.status).toBe(200);
		expect(await cfg.json()).toEqual({ dmartUrl: '/api', space: 'montada' });

		// Thread page 1 & page 2 (at 10 replies per page)
		const p1 = await fetch(`${base}/t/general/t1`);
		expect(p1.status).toBe(200);
		const p1Html = await p1.text();
		expect(p1Html).toContain('Opening post body');
		expect(p1Html).toContain('Reply body #1');
		expect(p1Html).toContain('Reply body #10');
		expect(p1Html).not.toContain('Reply body #11');
		expect(p1Html).toContain('DiscussionForumPosting');

		const p2 = await fetch(`${base}/t/general/t1?page=2`);
		expect(p2.status).toBe(200);
		const p2Html = await p2.text();
		expect(p2Html).toContain('https://forum.example/t/general/t1?page=2');
		expect(p2Html).toContain('Reply body #11');
		expect(p2Html).toContain('Reply body #20');

		// 301 on ?page=1 → bare URL, and ?page=99 → last page (?page=3)
		const r1 = await fetch(`${base}/t/general/t1?page=1`, { redirect: 'manual' });
		expect(r1.status).toBe(301);
		expect(r1.headers.get('location')).toBe('/t/general/t1');

		const r99 = await fetch(`${base}/t/general/t1?page=99`, { redirect: 'manual' });
		expect(r99.status).toBe(301);
		expect(r99.headers.get('location')).toBe('/t/general/t1?page=3');

		// Real 404 on missing thread, non-public category (mem tier!), unwritten /about, unknown path
		const missing = await fetch(`${base}/t/general/nope`);
		expect(missing.status).toBe(404);
		expect(missing.headers.get('x-robots-tag')).toBe('noindex');

		const memCat = await fetch(`${base}/c/members`);
		expect(memCat.status).toBe(404);

		const about = await fetch(`${base}/about`);
		expect(about.status).toBe(404);

		const rules = await fetch(`${base}/rules`);
		expect(rules.status).toBe(200);
		expect(await rules.text()).toContain('Be kind.');

		// Tag threshold: rust (2 threads) indexed; rare (1 thread) noindex, follow
		const rust = await fetch(`${base}/tag/rust`);
		expect(rust.status).toBe(200);
		expect(rust.headers.get('x-robots-tag')).toBeNull();
		const rare = await fetch(`${base}/tag/rare`);
		expect(rare.status).toBe(200);
		expect(rare.headers.get('x-robots-tag')).toBe('noindex, follow');

		// robots.txt, sitemap.xml (includes ?page=3), feed.xml, IndexNow key file
		const robots = await fetch(`${base}/robots.txt`);
		expect(await robots.text()).toContain('Sitemap: https://forum.example/sitemap.xml');

		const sm = await (await fetch(`${base}/sitemap.xml`)).text();
		expect(sm).toContain('https://forum.example/t/general/t1?page=3');
		expect(sm).not.toContain('/c/members');

		const feed = await fetch(`${base}/feed.xml`);
		expect(feed.status).toBe(200);
		expect(feed.headers.get('content-type')).toContain('application/rss+xml');

		const keyOk = await fetch(`${base}/abc1234567890def.txt`);
		expect(keyOk.status).toBe(200);
		expect(await keyOk.text()).toBe('abc1234567890def\n');

		const keyBad = await fetch(`${base}/wrongkey999999.txt`);
		expect(keyBad.status).toBe(404);
	});

	it('serves private routes with noindex and zero DMART calls', async () => {
		const state: MockState = {
			repliesPerPage: 50,
			allowIndexing: true,
			indexNowKey: null,
			failDmart: false,
			dmartCalls: 0
		};
		const { base } = await boot(state);
		for (const p of ['/admin', '/login', '/scheduled', '/u/alice']) {
			const res = await fetch(`${base}${p}`);
			expect(res.status).toBe(200);
			expect(res.headers.get('x-robots-tag')).toBe('noindex');
			expect(await res.text()).toContain('<meta name="robots" content="noindex" />');
		}
		expect(state.dmartCalls).toBe(0);
	});

	it('coalesces concurrent requests, falls back gracefully on 429, and invalidates on settings change', async () => {
		let clock = 1_000_000;
		const state: MockState = {
			repliesPerPage: 50,
			allowIndexing: true,
			indexNowKey: null,
			failDmart: false,
			dmartCalls: 0
		};
		const { base } = await boot(state, { invalidateSecret: 'my-secret', now: () => clock });

		// Warm cache with 5 concurrent requests (single-flight!)
		const burst = await Promise.all(Array.from({ length: 5 }, () => fetch(`${base}/t/general/t1`)));
		for (const r of burst) expect(r.status).toBe(200);
		const callsAfterWarm = state.dmartCalls;
		// Cached hit costs 0 DMART calls
		await fetch(`${base}/t/general/t1`);
		expect(state.dmartCalls).toBe(callsAfterWarm);

		// Advance past fresh + stale TTL and simulate DMART 429: expired stale hit still served!
		clock += 1_000_000;
		state.failDmart = true;
		const staleRes = await fetch(`${base}/t/general/t1`);
		expect(staleRes.status).toBe(200);
		expect(await staleRes.text()).toContain('Opening post body');

		// Unauthorized invalidation rejected
		const unauth = await fetch(`${base}/_seo/invalidate`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ all: true })
		});
		expect(unauth.status).toBe(401);

		// Switch replies_per_page 50 -> 10 and invalidate with secret
		state.failDmart = false;
		state.repliesPerPage = 10;
		const inv = await fetch(`${base}/_seo/invalidate`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-seo-secret': 'my-secret' },
			body: JSON.stringify({ all: true })
		});
		expect(inv.status).toBe(200);

		// Now ?page=2 exists (previously at 50/page it would 301 to page 1!)
		const p2 = await fetch(`${base}/t/general/t1?page=2`, { redirect: 'manual' });
		expect(p2.status).toBe(200);
		expect(await p2.text()).toContain('Reply body #11');
	});

	describe('cache invalidation access', () => {
		const state = (): MockState => ({
			repliesPerPage: 10,
			allowIndexing: true,
			indexNowKey: null,
			failDmart: false,
			dmartCalls: 0
		});
		const invalidate = (base: string, headers: Record<string, string> = {}) =>
			fetch(`${base}/_seo/invalidate`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', ...headers },
				body: JSON.stringify({ all: true })
			});

		it('without a secret, takes a request made on this machine straight to it', async () => {
			const { base } = await boot(state(), { invalidateSecret: null });
			const res = await invalidate(base);
			expect(res.status).toBe(200);
			expect(await res.json()).toMatchObject({ ok: true, cleared: 'all' });
		});

		it.each([
			['x-forwarded-for', '203.0.113.7'],
			['x-forwarded-proto', 'https'],
			['x-forwarded-host', 'forum.example'],
			['x-forwarded-server', 'forum.example'],
			['x-real-ip', '203.0.113.7'],
			['forwarded', 'for=203.0.113.7;proto=https'],
			['via', '1.1 caddy']
		])(
			'without a secret, refuses a loopback request a reverse proxy passed on (%s)',
			async (name, value) => {
				const { base } = await boot(state(), { invalidateSecret: null });
				const res = await invalidate(base, { [name]: value });
				expect(res.status).toBe(403);
				expect(await res.json()).toEqual({ error: 'loopback_only' });
			}
		);

		it('with a secret, refuses a local request without it and takes one through a proxy with it', async () => {
			const { base } = await boot(state(), { invalidateSecret: 's3cret' });
			expect((await invalidate(base)).status).toBe(401);
			expect((await invalidate(base, { 'x-seo-secret': 'wrong' })).status).toBe(401);
			const proxied = await invalidate(base, {
				'x-forwarded-for': '10.0.0.5',
				authorization: 'Bearer s3cret'
			});
			expect(proxied.status).toBe(200);
		});
	});
});
