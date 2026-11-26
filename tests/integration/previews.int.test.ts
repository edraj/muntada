/* eslint-disable @typescript-eslint/no-explicit-any */
// Link previews (round 3, feature 14) with Montada's dmart plugins, driven for real: montada_api's
// `GET /montada_api/preview?url=` fetches a page from a local stand-in site and answers its
// preview as text with its picture, refuses every address that isn't public (loopback, private,
// link-local, mapped, and redirects to them) with one "no preview" answer, counts each member's
// fetches, and answers nothing while the admin turned previews off. The post keeps `previews`
// (the schemas' limits enforced by dmart), its picture uploaded as its own attachment by the
// app's upload path, which visitors read from the forum's dmart.
//
// Starts nothing itself: the dmart at DMART_URL must run the plugins for ITTEST_SPACE, installed
// with the stand-in site's host allowed (test only; nothing is by default):
//   plugins/install.sh --home <h> --space <ITTEST_SPACE> --dmart-url <DMART_URL> \
//     --preview-hosts 127.0.0.1
//   MONTADA_DMART_HOME=<h> dev/start-dmart.sh (or dev/reset.sh) with that dmart's env file
// Without them this file skips itself (the usual plugin-less run); ITTEST_PLUGINS=1 makes that a
// failure.
import { readFileSync, readdirSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { constants as zlibConstants, createBrotliCompress } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { attachPreviewPictures, draftOf } from '$lib/forum/previews';
import { rolesForForumRole } from '$lib/model/permissions';
import { previewRouteRunning, toPreviews } from '$lib/model/previews';
import type { Reply } from '$lib/model/types';
import { DMART_URL } from './env';
import { SPACE, bodyOnly, content, freshForum, mk, req, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

vi.setConfig({ testTimeout: 60_000 });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Whether the dmart under test runs montada_api 1.2 or later for this space. */
async function previewsRunning(): Promise<{ ok: boolean; why: string }> {
	try {
		const admin = await adminToken();
		const manifest = await (await api(admin).raw('GET', '/info/manifest')).json();
		if (!(manifest?.attributes?.plugins ?? []).includes('montada_api'))
			return { ok: false, why: 'dmart does not run montada_api' };
		const status = await (await api(admin).raw('GET', '/montada_api/status')).json();
		const a = status?.attributes;
		if (!previewRouteRunning(a, SPACE))
			return {
				ok: false,
				why: `montada_api ${JSON.stringify(a?.plugins?.montada_api)} for ${a?.space}`
			};
		return { ok: true, why: '' };
	} catch (e) {
		return { ok: false, why: String(e) };
	}
}

const probe = await previewsRunning();
if (!probe.ok && process.env.ITTEST_PLUGINS)
	throw new Error(`ITTEST_PLUGINS is set but ${probe.why}`);

/** A 1×1 PNG. */
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64'
);

/** 1 GB of zeros in about 190 KB of brotli: a decompression bomb. */
async function makeBomb(): Promise<Buffer> {
	const c = createBrotliCompress({ params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 1 } });
	const parts: Buffer[] = [];
	c.on('data', (d: Buffer) => parts.push(d));
	const zeros = Buffer.alloc(1 << 20);
	for (let i = 0; i < 1024; i++) c.write(zeros);
	c.end();
	await new Promise((r) => c.on('end', r));
	return Buffer.concat(parts);
}
let bomb: Buffer = Buffer.alloc(0);

/**
 * The CPU time (clock ticks) the montada_api processes dmart started from MONTADA_DMART_HOME have
 * used so far; null without MONTADA_DMART_HOME.
 */
function apiCpuTicks(): number | null {
	const home = process.env.MONTADA_DMART_HOME;
	if (!home) return null;
	const exe = `${home.replace(/\/+$/, '')}/.dmart/plugins/montada_api/montada_api`;
	let ticks = 0;
	for (const d of readdirSync('/proc')) {
		if (!/^\d+$/.test(d)) continue;
		try {
			if (!readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0').includes(exe)) continue;
			// utime and stime: the 14th and 15th fields, after the command's parentheses
			const f = readFileSync(`/proc/${d}/stat`, 'utf8').split(') ')[1].split(' ');
			ticks += Number(f[11]) + Number(f[12]);
		} catch {
			// gone meanwhile
		}
	}
	return ticks;
}

let server: Server;
let port = 0;
/** The paths the stand-in site was asked for. */
const hits: string[] = [];
const routes: Record<string, (q: IncomingMessage, s: ServerResponse) => void> = {
	'/article': (_q, s) => {
		s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
		s.end(`<!doctype html><html><head>
			<title>Fallback</title>
			<meta property="og:title" content="منتدى &amp; أخبار">
			<meta property="og:description" content="&lt;b&gt;Bold&lt;/b&gt; news">
			<meta property="og:site_name" content="Stand-in">
			<meta property="og:image" content="/cover.png">
			</head><body>…</body></html>`);
	},
	'/cover.png': (_q, s) => {
		s.writeHead(200, { 'content-type': 'image/png' });
		s.end(PNG);
	},
	'/svg-cover': (_q, s) => {
		s.writeHead(200, { 'content-type': 'text/html' });
		s.end(
			'<meta property="og:title" content="SVG cover"><meta property="og:image" content="/evil.png">'
		);
	},
	'/evil.png': (_q, s) => {
		s.writeHead(200, { 'content-type': 'image/png' });
		s.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
	},
	'/blank': (_q, s) => {
		s.writeHead(200, { 'content-type': 'text/html' });
		s.end('<html><body>nothing</body></html>');
	},
	'/to-loopback': (_q, s) => {
		s.writeHead(302, { location: 'http://127.0.0.2/article' });
		s.end();
	},
	'/to-localhost': (_q, s) => {
		s.writeHead(302, { location: 'http://localhost/article' });
		s.end();
	},
	'/to-metadata': (_q, s) => {
		s.writeHead(307, { location: 'http://169.254.169.254/latest/meta-data/' });
		s.end();
	},
	'/bomb': (_q, s) => {
		s.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'br' });
		s.end(bomb);
	},
	'/bomb-cover': (_q, s) => {
		s.writeHead(200, { 'content-type': 'text/html' });
		s.end(
			'<meta property="og:title" content="Bomb cover"><meta property="og:image" content="/bomb.png">'
		);
	},
	'/bomb.png': (_q, s) => {
		s.writeHead(200, { 'content-type': 'image/png', 'content-encoding': 'br' });
		s.end(bomb);
	}
};

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let bob: U, carol: U;
let t = '';

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

const at = (p: string) => `http://127.0.0.1:${port}${p}`;
/** GET /montada_api/preview as `token` (a visitor without one). */
async function preview(token: string | null, url: string): Promise<{ http: number; body: any }> {
	const res = await fetch(`${DMART_URL}/montada_api/preview?url=${encodeURIComponent(url)}`, {
		headers: token ? { authorization: `Bearer ${token}` } : {}
	});
	return { http: res.status, body: await res.json() };
}

async function storedSettings(): Promise<any> {
	return (await api(admin).entry(`content/${SPACE}/settings/forum`)).payload.body;
}

(probe.ok ? describe : describe.skip)(`link previews (${probe.why || 'running'})`, () => {
	beforeAll(async () => {
		bomb = await makeBomb();
		server = createServer((q, s) => {
			hits.push(q.url ?? '');
			const route = routes[(q.url ?? '').split('?')[0]];
			if (route) route(q, s);
			else {
				s.writeHead(404);
				s.end();
			}
		});
		await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
		port = (server.address() as AddressInfo).port;
		admin = await adminToken();
		await freshForum();
		[bob, carol] = await Promise.all([member('itlpb'), member('itlpc')]);
		t = await thread(bob.token, 'pub', 'general', 'Previews thread');
	}, 180_000);

	afterAll(async () => {
		await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
	});

	it('a member gets a page as plain text with its picture, fetched by the server; a visitor gets nothing', async () => {
		hits.length = 0;
		const r = await preview(bob.token, `${at('/article')}#top`);
		expect(r.http).toBe(200);
		expect(r.body).toEqual({
			status: 'success',
			attributes: {
				url: at('/article'),
				site: 'Stand-in',
				title: 'منتدى & أخبار',
				description: '<b>Bold</b> news',
				image: { type: 'image/png', data: PNG.toString('base64') }
			}
		});
		expect(hits).toEqual(['/article', '/cover.png']);
		// asked again: the same (kept by the worker that made it, or made again by another)
		expect((await preview(carol.token, at('/article'))).body).toEqual(r.body);
		expect((await preview(null, at('/article'))).http).toBe(401);
	});

	it('refuses every address that is not public, and redirects to them, with the same answer', async () => {
		hits.length = 0;
		for (const url of [
			`http://localhost:${port}/article`, // a loopback name the test option doesn't name
			`http://127.0.0.2:${port}/article`,
			`http://[::1]:${port}/article`,
			`http://[::ffff:127.0.0.1]:${port}/article`,
			'http://localhost/article',
			'http://10.1.2.3/',
			'http://192.168.0.1/',
			'http://169.254.169.254/latest/meta-data/',
			'http://[fd00::1]/',
			at('/to-loopback'),
			at('/to-localhost'),
			at('/to-metadata'),
			'ftp://example.com/'
		]) {
			const r = await preview(bob.token, url);
			expect(r.body.status, url).toBe('failed');
			expect([400, 404], url).toContain(r.body.error.code);
		}
		// the stand-in site saw only the three redirecting pages, never a request past a check
		expect(hits.sort()).toEqual(['/to-localhost', '/to-loopback', '/to-metadata']);
	});

	it('drops a picture that is no raster image by its bytes (an SVG served as PNG)', async () => {
		const r = await preview(bob.token, at('/svg-cover'));
		expect(r.body.attributes.title).toBe('SVG cover');
		// dmart leaves null values out of a plugin's answer
		expect(r.body.attributes.image ?? null).toBeNull();
	});

	it("dmart keeps a post's previews within the schema's limits", async () => {
		const good = {
			url: 'https://a.test/',
			site: 'A',
			title: 'T',
			description: 'D',
			image: 'ab12.png'
		};
		const make = (previews: unknown) =>
			mk(bob.token, 'content', `c/pub/general/${t}`, 'auto', {
				...content('reply', { body: 'https://a.test/', quote_of: null, deleted: false, previews })
			});
		expect((await make([good, { ...good, url: 'https://b.test/' }])).status).toBe('success');
		for (const bad of [
			[good, good, good, good], // a fourth
			[{ ...good, title: 'x'.repeat(401) }],
			[{ ...good, image: 'https://evil.test/p.png' }],
			[{ ...good, url: 'javascript:alert(1)' }],
			[{ ...good, extra: 'no' }]
		]) {
			const r = await make(bad);
			expect(r.status, JSON.stringify(bad).slice(0, 80)).toBe('failed');
		}
		// a thread's too (the step added it to every thread schema)
		const makeThread = (previews: unknown) =>
			mk(bob.token, 'content', 'c/pub/general', 'auto', {
				...content('thread_discussion', {
					title: 'With a preview',
					body: 'https://a.test/',
					tags: [],
					deleted: false,
					accepted_reply: null,
					poll: null,
					fields: {},
					previews
				})
			});
		expect((await makeThread([good, good, good, good])).status).toBe('failed');
		const th = await makeThread([{ ...good, image: null }]);
		expect(th.status, JSON.stringify(th.error)).toBe('success');
		// its author names a picture afterwards, as the composer does (a body-only patch); a bad
		// one is refused
		const sn = th.records[0].shortname;
		const named = await req(bob.token, 'patch', 'content', 'c/pub/general', sn, {
			...bodyOnly({ previews: [good] })
		});
		expect(named.status, JSON.stringify(named.error)).toBe('success');
		const bad = await req(bob.token, 'patch', 'content', 'c/pub/general', sn, {
			...bodyOnly({ previews: [{ ...good, image: '../x.png' }] })
		});
		expect(bad.status).toBe('failed');
		expect(
			toPreviews((await api().entry(`content/${SPACE}/c/pub/general/${sn}`)).payload.body.previews)
		).toEqual([good]);
	});

	it("the picture goes up as the post's own attachment, which visitors read from the forum; a delete takes the previews", async () => {
		const r = await preview(bob.token, at('/article'));
		const draft = draftOf(at('/article'), r.body.attributes)!;
		expect(draft.picture?.type).toBe('image/png');
		const res = await mk(bob.token, 'content', `c/pub/general/${t}`, 'auto', {
			...content('reply', {
				body: `Read this:\n${at('/article')}`,
				quote_of: null,
				deleted: false,
				previews: [
					{
						url: draft.url,
						site: draft.site,
						title: draft.title,
						description: draft.description,
						image: null
					}
				]
			})
		});
		expect(res.status, JSON.stringify(res.error)).toBe('success');
		const sn = res.records[0].shortname;
		const path = `c/pub/general/${t}/${sn}`;

		useClient(bob.token);
		const reply = { ref: { subpath: `/c/pub/general/${t}`, shortname: sn } } as Reply;
		const stored = await attachPreviewPictures(reply, [draft]);
		expect(stored[0].image).toMatch(/^[A-Za-z0-9_-]+\.png$/);

		// a visitor reads the card's text and the picture from the forum's dmart
		const seen = await api().entry(`content/${SPACE}/${path}`);
		const [card] = toPreviews(seen.payload.body.previews);
		expect(card).toEqual({
			url: at('/article'),
			site: 'Stand-in',
			title: 'منتدى & أخبار',
			description: '<b>Bold</b> news',
			image: stored[0].image
		});
		const pic = await fetch(`${DMART_URL}/public/payload/media/${SPACE}/${path}/${card.image}`);
		expect(pic.status).toBe(200);
		expect(Buffer.from(await pic.arrayBuffer())).toEqual(PNG);

		// a soft delete clears the text and the previews
		const del = await req(
			bob.token,
			'patch',
			'content',
			`c/pub/general/${t}`,
			sn,
			bodyOnly({ deleted: true, body: '', revisions: null, previews: null })
		);
		expect(del.status, JSON.stringify(del.error)).toBe('success');
		expect((await api().entry(`content/${SPACE}/${path}`)).payload.body.previews).toBeUndefined();
	});

	it("answers nothing while the admin's switch is off", async () => {
		const body = await storedSettings();
		const set = async (on: boolean) => {
			const r = await req(admin, 'update', 'content', 'settings', 'forum', {
				...content('forum_settings', { ...body, features: { ...body.features, link_previews: on } })
			});
			expect(r.status, JSON.stringify(r.error)).toBe('success');
			await sleep(5_500); // the plugin trusts the settings it read for 5 s
		};
		try {
			await set(false);
			const r = await preview(bob.token, at('/blank?off'));
			expect(r.body.error).toMatchObject({ code: 403 });
		} finally {
			await set(true);
		}
		expect((await preview(bob.token, at('/article'))).body.status).toBe('success');
	});

	it('reads a compressed page or picture up to its cap and inflates no further (a bomb)', async () => {
		const quiet = async () => {
			const from = apiCpuTicks();
			await sleep(1_500);
			const to = apiCpuTicks();
			return from === null || to === null ? null : to - from;
		};
		// a page of 1 GB: cut at 1 MB, which says nothing of itself, so no preview, at once
		const began = Date.now();
		const page = await preview(bob.token, at('/bomb'));
		expect(page.body.status).toBe('failed');
		expect(page.body.error.code).toBe(404);
		expect(Date.now() - began).toBeLessThan(4_000);
		// and the rest is never inflated (about a second of CPU), nor the member left busy
		const after = await quiet();
		if (after === null) console.warn('MONTADA_DMART_HOME is not set: the CPU check is skipped');
		else expect(after).toBeLessThan(30);
		// a picture of 1 GB: refused past its 2 MB, the preview made without it
		const cover = await preview(bob.token, at('/bomb-cover'));
		expect(cover.body.status).toBe('success');
		expect(cover.body.attributes.title).toBe('Bomb cover');
		expect(cover.body.attributes.image ?? null).toBeNull();
		const later = await quiet();
		if (later !== null) expect(later).toBeLessThan(30);
		expect((await preview(bob.token, at('/article'))).body.status).toBe('success');
	});

	it('lets a member start 30 fetches a minute, counted across workers; another member has their own', async () => {
		const dave = await member('itlpd'); // no fetch of theirs yet
		// all in one minute window
		if (Date.now() % 60_000 > 35_000) await sleep(60_000 - (Date.now() % 60_000) + 200);
		const tag = Date.now();
		for (let i = 0; i < 30; i++) {
			const r = await preview(dave.token, at(`/blank?${tag}-${i}`));
			expect(r.body.error?.code, `fetch ${i + 1}`).toBe(404);
		}
		expect((await preview(dave.token, at(`/blank?${tag}-more`))).body.error.code).toBe(429);
		// another member has their own count
		expect((await preview(bob.token, at(`/blank?${tag}-bob`))).body.error.code).toBe(404);
	});
});
