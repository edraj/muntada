/* eslint-disable @typescript-eslint/no-explicit-any */
// File attachments and voice notes (round 3, feature 7) against the live dmart: the install writes
// the marker and a settings schema that takes `features.files` (and refuses kinds it doesn't
// know); every kind the app accepts, uploaded the app's own way (uploadFile) on a member's own
// thread, is served from /public/payload and /managed/payload to download or play, with nosniff
// and never as a page; and what a direct call can upload (an HTML page, an SVG, XML, a script, a
// program, a page named .pdf/.txt/.jpg) is never served inline as a document either: dmart serves
// it by its stored type, as a download, with nosniff and a sandboxing CSP. A member's grants refuse
// the pages and SVGs outright (payloadtypes.int.test.ts) and take the rest as opaque files; staff's
// limit no type, so the global admin stores what a member can't, to check how it is served.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});

import { uploadFile, probeFiles } from '$lib/forum/files';
import { markVoice } from '$lib/forum/files';
import { ATTACHMENTS_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { DMART_URL } from './env';
import { SPACE, freshForum, req, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let m: U;
let at: string;

const enc = (s: string) => new TextEncoder().encode(s);
const pad = (b: number[]) => new Uint8Array([...b, ...new Array(64).fill(0)]);
const ZIP = pad([0x50, 0x4b, 0x03, 0x04]);
const CFB = pad([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const HTML = '<!doctype html><html><body><script>alert(document.domain)</script></body></html>';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

/** The response headers that decide what a browser does with a payload. */
async function served(url: string, token?: string) {
	const res = await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
	await res.arrayBuffer();
	return {
		status: res.status,
		type: (res.headers.get('content-type') ?? '').split(';')[0],
		disposition: (res.headers.get('content-disposition') ?? '').split(';')[0],
		nosniff: res.headers.get('x-content-type-options'),
		csp: res.headers.get('content-security-policy') ?? ''
	};
}

/** Both routes of a payload URL (`url` is the /managed one the app makes). */
async function bothRoutes(url: string) {
	const plain = url.split('#')[0];
	return [
		await served(plain, m.token),
		await served(plain.replace('/managed/payload/', '/public/payload/'))
	];
}

/** A multipart upload by a direct call, as `token`: any name and type. */
async function rawUpload(
	token: string,
	shortname: string,
	body: BlobPart,
	name: string,
	type: string
) {
	const fd = new FormData();
	fd.append('space_name', SPACE);
	fd.append(
		'request_record',
		new Blob(
			[
				JSON.stringify({
					resource_type: 'media',
					subpath: at,
					shortname,
					attributes: { is_active: true }
				})
			],
			{ type: 'application/json' }
		),
		'record.json'
	);
	fd.append('payload_file', new Blob([body], { type }), name);
	const res = await fetch(`${DMART_URL}/managed/resource_with_payload`, {
		method: 'POST',
		headers: { authorization: `Bearer ${token}` },
		body: fd
	});
	return (await res.json()) as any;
}

beforeAll(async () => {
	await freshForum();
	m = await registerUser('itfiles');
	await grantRoles(m.shortname, rolesForForumRole(SPACE, 'member'));
	const t = await thread(m.token, 'pub', 'general', 'files');
	at = `c/pub/general/${t}`;
}, 120_000);

describe('file attachments: install', () => {
	it('writes the marker, and the settings schema takes files (and refuses an unknown kind)', async () => {
		const admin = await adminToken();
		useClient(admin);
		expect(await probeFiles()).toBe('ready');
		expect(
			(await api(admin).entry(`content/${SPACE}/settings/${ATTACHMENTS_READY}`)).shortname
		).toBe(ATTACHMENTS_READY);
		const patch = (files: unknown) =>
			req(admin, 'update', 'content', 'settings', 'forum', {
				payload: {
					content_type: 'json',
					schema_shortname: 'forum_settings',
					body: { features: { files } }
				}
			});
		const ok = { on: true, kinds: ['pdf', 'audio'], max_mb: 20, who: 'trusted' };
		expect((await patch(ok)).status).toBe('success');
		expect((await patch({ ...ok, kinds: ['svg'] })).status).toBe('failed');
		expect((await patch({ ...ok, max_mb: 0 })).status).toBe('failed');
		expect((await patch({ ...ok, on: false })).status).toBe('success');
	});
});

describe('file attachments: what each allowed kind is served as', () => {
	// name, bytes, Content-Type, Content-Disposition (inline: the browser shows or plays it there)
	const KINDS: [string, BlobPart, string, string][] = [
		['Report.pdf', '%PDF-1.4\n%%EOF\n', 'application/pdf', 'inline'],
		[
			'a.docx',
			ZIP,
			'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			'attachment'
		],
		[
			'a.xlsx',
			ZIP,
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'attachment'
		],
		[
			'a.pptx',
			ZIP,
			'application/vnd.openxmlformats-officedocument.presentationml.presentation',
			'attachment'
		],
		['a.doc', CFB, 'application/msword', 'attachment'],
		['a.xls', CFB, 'application/vnd.ms-excel', 'attachment'],
		['a.ppt', CFB, 'application/vnd.ms-powerpoint', 'attachment'],
		['a.odt', ZIP, 'application/octet-stream', 'attachment'],
		['a.ods', ZIP, 'application/octet-stream', 'attachment'],
		['a.odp', ZIP, 'application/octet-stream', 'attachment'],
		['notes.txt', enc('hello\nمرحبا\n'), 'text/plain', 'inline'],
		['a.zip', ZIP, 'application/zip', 'attachment'],
		['a.mp3', pad([0x49, 0x44, 0x33, 3]), 'audio/mpeg', 'inline'],
		['a.m4a', pad([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), 'audio/mp4', 'attachment'],
		['a.ogg', enc('OggS\0\u0002'), 'audio/ogg', 'attachment'],
		['a.opus', enc('OggS\0\u0002'), 'audio/ogg', 'attachment'],
		['a.wav', enc('RIFF\0\0\0\0WAVE'), 'audio/wav', 'attachment'],
		['a.flac', enc('fLaC\0\0\0"'), 'audio/flac', 'attachment'],
		['a.webm', pad([0x1a, 0x45, 0xdf, 0xa3]), 'video/webm', 'attachment']
	];

	it.each(KINDS)('%s → %s, %s, with nosniff', async (name, bytes, type, disposition) => {
		useClient(m.token);
		const url = await uploadFile(
			{ subpath: '/c/pub/general', shortname: at.split('/')[3] },
			new File([bytes], name)
		);
		expect(url).toMatch(/#file=\d+$/);
		for (const r of await bothRoutes(url)) {
			expect(r.status).toBe(200);
			expect(r.type).toBe(type);
			expect(r.disposition).toBe(disposition);
			expect(r.nosniff).toBe('nosniff');
			// a sandboxing policy on everything but a PDF (dmart leaves it off so a PDF viewer runs)
			if (type !== 'application/pdf') expect(r.csp).toMatch(/\bsandbox\b/);
		}
	});

	it('marks a voice note in its URL', async () => {
		useClient(m.token);
		const voice = markVoice(new File([pad([0x1a, 0x45, 0xdf, 0xa3])], 'voice-note.webm'));
		const url = await uploadFile({ subpath: '/c/pub/general', shortname: at.split('/')[3] }, voice);
		expect(url).toMatch(/\.webm#voice=\d+$/);
	});
});

describe('file attachments: what a direct call can store is never served as a page', () => {
	// name, type sent, bytes, whether a member's grants take it (stored as `binary`)
	const HOSTILE: [string, string, string, boolean][] = [
		['x.html', 'text/html', HTML, false],
		['x.htm', 'text/html', HTML, false],
		['x.svg', 'image/svg+xml', SVG, false],
		['x.xml', 'application/xml', '<?xml version="1.0"?><x/>', true],
		['x.js', 'text/javascript', 'alert(1)', true],
		['x.mjs', 'text/javascript', 'alert(1)', true],
		['x.exe', 'application/x-msdownload', 'MZ', true],
		['x.pdf', 'text/html', HTML, false],
		['x.txt', 'text/html', HTML, false],
		['x.jpg', 'text/html', HTML, false]
	];
	const DOCUMENTS =
		/^(text\/html|image\/svg\+xml|application\/(xhtml\+)?xml|text\/xml|text\/javascript|application\/javascript)$/;

	it.each(HOSTILE)(
		'%s sent as %s: a download, nosniff, sandboxed',
		async (name, type, body, member) => {
			const sn = `h_${name.replace(/\W/g, '_')}`;
			const res = await rawUpload(m.token, sn, body, name, type);
			expect(res.status, JSON.stringify(res.error)).toBe(member ? 'success' : 'failed');
			if (!member) {
				const staff = await rawUpload(await adminToken(), sn, body, name, type);
				expect(staff.status, JSON.stringify(staff.error)).toBe('success');
			}
			const ext = name.split('.').pop();
			// whatever extension the URL asks for
			for (const asked of [ext, 'html', 'pdf']) {
				const url = `${DMART_URL}/managed/payload/media/${SPACE}/${at}/${sn}.${asked}`;
				for (const r of await bothRoutes(url)) {
					expect(r.status).toBe(200);
					if (DOCUMENTS.test(r.type)) expect(r.disposition).toBe('attachment');
					expect(r.disposition === 'inline' && DOCUMENTS.test(r.type)).toBe(false);
					expect(r.nosniff).toBe('nosniff');
					expect(r.csp).toMatch(/\bsandbox\b/);
				}
			}
		}
	);
});
