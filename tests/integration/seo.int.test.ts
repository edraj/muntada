// The snapshot generator (scripts/seo) against a live dmart: what it reads as a visitor, with
// the same queries it sends in production. Members-only and staff threads, deleted threads and
// deleted replies never reach its output; a thread deleted between two runs drops out; a forum
// that requires sign-in gets no snapshots.
import { beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '../../scripts/seo/dmart.mjs';
import { readForum } from '../../scripts/seo/forum.mjs';
import { buildOutput } from '../../scripts/seo/pages.mjs';
import { DMART_URL } from './env';
import { SPACE, content, freshForum, mk, reply, req, thread, threadBody } from './forum';
import { adminToken } from './http';

let admin: string;
let pub: string;
let lounge: string;
let team: string;
let deleted: string;
let live: string;
let side: string;
let gone: string;

const INDEX =
	'<!doctype html><html lang="ar" dir="rtl"><head></head><body><div></div></body></html>';
const read = () =>
	readForum(createClient({ dmartUrl: DMART_URL, space: SPACE, delayMs: 0 }), {
		maxThreads: 1000,
		replies: 20
	});
const build = async () =>
	buildOutput(await read(), { origin: 'https://forum.example', indexHtml: INDEX, image: null });

beforeAll(async () => {
	await freshForum();
	admin = await adminToken();
	pub = await thread(admin, 'pub', 'general', 'SEO public thread');
	live = await reply(admin, `c/pub/general/${pub}`, 'A live reply');
	side = await reply(admin, `c/pub/general/${pub}`, 'A side reply', live);
	gone = await mk(
		admin,
		'content',
		`c/pub/general/${pub}`,
		'auto',
		content('reply', { body: 'DELETED-REPLY', quote_of: null, deleted: true })
	).then((r) => r.records[0].shortname);
	lounge = await thread(admin, 'mem', 'lounge', 'LOUNGE-SECRET');
	team = await thread(admin, 'staff', 'team', 'TEAM-SECRET');
	const d = await mk(
		admin,
		'content',
		'c/pub/general',
		'auto',
		content('thread_discussion', { ...threadBody('DELETED-THREAD'), deleted: true })
	);
	deleted = d.records[0].shortname;
}, 120_000);

describe('the generator on a live dmart', () => {
	it('reads only what visitors read', async () => {
		const forum = await read();
		expect(forum.closed).toBe(false);
		const cats = forum.publicCategories.map((c) => c.key);
		expect(cats).toContain('general');
		expect(cats).not.toContain('lounge');
		expect(cats).not.toContain('team');
		const names = forum.threads.map((t) => t.shortname);
		expect(names).toContain(pub);
		for (const hidden of [lounge, team, deleted]) expect(names).not.toContain(hidden);

		const t = forum.threads.find((x) => x.shortname === pub)!;
		// the live reply and the side reply; never the deleted one
		expect(t.replies).toBe(2);
		expect(t.lastReply).not.toBeNull();
		// the snapshot's replies: the main list's
		expect(forum.replies.get(`/c/pub/general/${pub}`)?.map((r) => r.shortname)).toEqual([live]);
		expect(side).toBeTruthy();
		expect(gone).toBeTruthy();

		const out = await build();
		const all = [...out.files.values()].join('\n');
		for (const secret of ['LOUNGE-SECRET', 'TEAM-SECRET', 'DELETED-THREAD', 'DELETED-REPLY']) {
			expect(all).not.toContain(secret);
		}
		expect(out.files.has(`t/general/${pub}/index.html`)).toBe(true);
		expect(out.files.get('sitemap.xml')).toContain(`https://forum.example/t/general/${pub}<`);
	});

	it('drops a thread deleted since the last run', async () => {
		const res = await req(admin, 'delete', 'content', 'c/pub/general', pub);
		expect(res.status, JSON.stringify(res.error ?? null)).toBe('success');
		const out = await build();
		expect(out.files.has(`t/general/${pub}/index.html`)).toBe(false);
		expect(out.files.get('sitemap.xml')).not.toContain(pub);
	});

	it('writes no snapshots while the forum requires sign-in', async () => {
		const set = (on: boolean) =>
			req(admin, 'update', 'content', 'settings', 'forum', {
				payload: {
					content_type: 'json',
					body: { access: { require_login_to_read: on, signup: 'open' } }
				}
			});
		expect((await set(true)).status).toBe('success');
		try {
			const out = await build();
			expect([...out.files.keys()].sort()).toEqual(['robots.txt', 'sitemap.xml']);
			expect(out.files.get('robots.txt')).toBe('User-agent: *\nDisallow: /\n');
		} finally {
			await set(false);
		}
	});
});
