// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { plugin } from './api.mjs';
import {
	BUSY,
	NO_PREVIEW,
	PER_MINUTE,
	PREVIEWS_OFF,
	TOO_MANY,
	markBusy,
	previewTarget,
	resetForTests,
	takeSlot
} from './previews.mjs';

const PNG = Buffer.concat([
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
	Buffer.alloc(64, 7)
]);

let server: Server;
let port = 0;
const hits: string[] = [];
const routes: Record<string, (q: IncomingMessage, s: ServerResponse) => void> = {
	'/article': (_q, s) => {
		s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
		s.end(
			`<html><head><title>Fallback</title>
			<meta property="og:title" content="مقالة &amp; خبر">
			<meta property="og:description" content="A &lt;b&gt;story&lt;/b&gt;">
			<meta property="og:site_name" content="The Paper">
			<meta property="og:image" content="/cover.png"></head><body>…</body></html>`
		);
	},
	'/cover.png': (_q, s) => {
		s.writeHead(200, { 'content-type': 'image/png' });
		s.end(PNG);
	},
	'/svg-page': (_q, s) => {
		s.writeHead(200, { 'content-type': 'text/html' });
		s.end('<meta property="og:title" content="Svg"><meta property="og:image" content="/evil.png">');
	},
	'/evil.png': (_q, s) => {
		s.writeHead(200, { 'content-type': 'image/png' });
		s.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
	},
	'/huge-page': (_q, s) => {
		s.writeHead(200, { 'content-type': 'text/html' });
		s.end(
			'<meta property="og:title" content="Huge"><meta property="og:image" content="/huge.png">'
		);
	},
	'/huge.png': (_q, s) => {
		s.writeHead(200, { 'content-type': 'image/png' });
		s.end(Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]));
	},
	'/blank': (_q, s) => {
		s.writeHead(200, { 'content-type': 'text/html' });
		s.end('<html><body>nothing to say</body></html>');
	}
};

beforeAll(async () => {
	server = createServer((q, s) => {
		hits.push(q.url ?? '');
		const route = routes[(q.url ?? '').split('?')[0]];
		if (route) route(q, s);
		else {
			s.writeHead(404);
			s.end();
		}
	});
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	port = (server.address() as AddressInfo).port;
});
afterAll(() => {
	server.closeAllConnections();
	server.close();
});

let dir = '';
beforeEach(() => {
	resetForTests();
	dir = mkdtempSync(join(tmpdir(), 'montada-previews-'));
	hits.length = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** montada_api's context, as previews need it. */
function ctx(o: { settings?: any; ready?: boolean; hosts?: string[]; now?: () => number } = {}) {
	const logged: string[] = [];
	return {
		logged,
		ctx: {
			space: 'montada',
			dir,
			conf: { preview_hosts: o.hosts ?? ['127.0.0.1'] },
			now: o.now ?? Date.now,
			log: (m: string) => void logged.push(m),
			settings: async () => o.settings ?? { features: {} },
			marker: async (name: string) => name === 'previews_ready' && o.ready !== false
		} as any
	};
}

const ask = (c: any, url: string, user = 'bob') =>
	plugin.request!(
		{ method: 'GET', path: '/montada_api/preview', query: { url }, headers: {}, user },
		c
	) as Promise<any>;
const at = (p: string) => `http://127.0.0.1:${port}${p}`;

describe('GET /montada_api/preview', () => {
	it('answers the page as plain text, with its picture fetched here', async () => {
		const r = await ask(ctx().ctx, `${at('/article')}#section`);
		expect(r).toEqual({
			status: 'success',
			attributes: {
				url: at('/article'),
				site: 'The Paper',
				title: 'مقالة & خبر',
				description: 'A <b>story</b>',
				image: { type: 'image/png', data: PNG.toString('base64') }
			}
		});
		expect(hits).toEqual(['/article', '/cover.png']);
	});

	it('is listed among the routes', () => {
		expect((plugin.info as any).routes).toContainEqual({ method: 'GET', path: '/preview' });
	});

	it('keeps an answer: the same link again fetches nothing and costs nothing', async () => {
		const c = ctx().ctx;
		await ask(c, at('/article'));
		hits.length = 0;
		expect((await ask(c, at('/article'))).status).toBe('success');
		expect((await ask(c, at('/article'), 'carol')).status).toBe('success');
		expect(hits).toEqual([]);
		expect(readdirSync(join(dir, 'rate')).filter((f) => !f.startsWith('busy'))).toHaveLength(1);
	});

	it('drops a picture that is no PNG, JPEG, WebP or GIF by its bytes (an SVG called PNG)', async () => {
		const r = await ask(ctx().ctx, at('/svg-page'));
		expect(r.status).toBe('success');
		expect(r.attributes.image).toBeNull();
	});

	it('drops a picture over 2 MB', async () => {
		const r = await ask(ctx().ctx, at('/huge-page'));
		expect(r.attributes).toMatchObject({ title: 'Huge', image: null });
	});

	it('says only "no preview" for a page that says nothing, a refused address or a dead link', async () => {
		const { ctx: c, logged } = ctx();
		expect(await ask(c, at('/blank'))).toEqual(NO_PREVIEW);
		expect(await ask(c, at('/nowhere'))).toEqual(NO_PREVIEW);
		expect(await ask(c, 'http://169.254.169.254/latest/meta-data/')).toEqual(NO_PREVIEW);
		expect(await ask(c, `http://localhost:${port}/article`)).toEqual(NO_PREVIEW);
		expect(await ask(c, 'http://10.0.0.1/')).toEqual(NO_PREVIEW);
		// the reasons are in dmart's log only
		expect(logged.join('\n')).toMatch(/says nothing/);
		expect(logged.join('\n')).toMatch(/answered 404/);
		expect(logged.join('\n')).toMatch(/non-public address|port/);
	});

	it('refuses 127.0.0.1 without the test allowance', async () => {
		expect(await ask(ctx({ hosts: [] }).ctx, at('/article'))).toEqual(NO_PREVIEW);
		expect(hits).toEqual([]);
	});

	it('refuses what is no http(s) address, and an account that is no member', async () => {
		const c = ctx().ctx;
		for (const u of [
			'',
			'ftp://x.test/',
			'javascript:alert(1)',
			'https://a:b@x.test/',
			'x'.repeat(3000)
		])
			expect((await ask(c, u)).error.code, u).toBe(400);
		expect((await ask(c, at('/article'), '')).error.code).toBe(401);
		expect((await ask(c, at('/article'), '../etc')).error.code).toBe(401);
	});

	it('answers nothing while the admin turned previews off, or before Update forum', async () => {
		expect(
			await ask(ctx({ settings: { features: { link_previews: false } } }).ctx, at('/article'))
		).toEqual(PREVIEWS_OFF);
		expect(await ask(ctx({ ready: false }).ctx, at('/article'))).toEqual(PREVIEWS_OFF);
		expect(hits).toEqual([]);
	});

	it("answers 'busy' (409) while another fetch of the member's runs, and fetches nothing", async () => {
		const release = markBusy(dir, 'bob', Date.now())!;
		expect(await ask(ctx().ctx, at('/article'))).toEqual(BUSY);
		expect(BUSY.error.code).toBe(409);
		expect(hits).toEqual([]);
		release();
		expect((await ask(ctx().ctx, at('/article'))).status).toBe('success');
	});

	it(`lets a member start ${PER_MINUTE} fetches a minute`, async () => {
		const c = ctx().ctx;
		for (let i = 0; i < PER_MINUTE; i++)
			expect((await ask(c, at(`/blank?${i}`))).error.code).toBe(404);
		expect(await ask(c, at('/blank?more'))).toEqual(TOO_MANY);
		// another member has their own
		expect((await ask(c, at('/blank?carol'), 'carol')).error.code).toBe(404);
	});
});

describe('takeSlot / markBusy', () => {
	it('counts across workers in files, by minute, and sweeps old minutes', () => {
		const t = 1_700_000_000_000;
		for (let i = 0; i < 3; i++) expect(takeSlot(dir, 'bob', t, 3)).toBe(true);
		expect(takeSlot(dir, 'bob', t, 3)).toBe(false);
		expect(takeSlot(dir, 'bob', t + 60_000, 3)).toBe(true);
		expect(
			readdirSync(join(dir, 'rate')).every((f) =>
				f.startsWith(String(Math.floor((t + 60_000) / 60_000)))
			)
		).toBe(true);
	});

	it('lets one fetch of a member run at a time, and forgets a mark left by a dead worker', () => {
		const now = Date.now();
		const release = markBusy(dir, 'bob', now);
		expect(release).toBeTypeOf('function');
		expect(markBusy(dir, 'bob', now)).toBeNull();
		expect(markBusy(dir, 'carol', now)).toBeTypeOf('function');
		release!();
		expect(markBusy(dir, 'bob', now)).toBeTypeOf('function');
		// a mark from 20 s ago: its worker died
		const file = join(dir, 'rate', 'busy.dave');
		writeFileSync(file, '');
		const old = (now - 20_000) / 1000;
		utimesSync(file, old, old);
		expect(markBusy(dir, 'dave', now)).toBeTypeOf('function');
	});
});

describe('previewTarget', () => {
	it('takes absolute http(s) addresses, without their fragment', () => {
		expect(previewTarget('https://x.test/a?b=1#c')).toBe('https://x.test/a?b=1');
		expect(previewTarget(' http://x.test ')).toBe('http://x.test/');
		for (const u of [null, 42, '', '/relative', 'mailto:a@b.c', 'https://u:p@x.test/'])
			expect(previewTarget(u)).toBeNull();
	});
});
