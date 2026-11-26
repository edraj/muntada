// The snapshot generator (scripts/seo) against a live dmart: what it reads as a visitor, with
// the same queries it sends in production. Members-only and staff threads, deleted threads and
// deleted replies never reach its output, snapshots and RSS feeds alike (no feed for a
// members-only or staff category); a thread deleted between two runs drops out; a forum that
// requires sign-in gets no snapshots or feeds.
import { beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '../../scripts/seo/dmart.mjs';
import { readForum } from '../../scripts/seo/forum.mjs';
import { buildOutput } from '../../scripts/seo/pages.mjs';
import { createSeoRuntime } from '../../scripts/seo/runtime.mjs';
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
		// the snapshot's replies: the main list's, plus nested side replies
		expect(forum.replies.get(`/c/pub/general/${pub}`)?.map((r) => r.shortname)).toEqual([live]);
		expect(
			forum.sideReplies
				?.get(`/c/pub/general/${pub}`)
				?.get(live)
				?.map((r) => r.shortname)
		).toEqual([side]);
		expect(side).toBeTruthy();
		expect(gone).toBeTruthy();

		const out = await build();
		const all = [...out.files.values()].join('\n');
		for (const secret of ['LOUNGE-SECRET', 'TEAM-SECRET', 'DELETED-THREAD', 'DELETED-REPLY']) {
			expect(all).not.toContain(secret);
		}
		const threadHtml = out.files.get(`t/general/${pub}/index.html`)!;
		expect(threadHtml).toBeDefined();
		expect(threadHtml).toContain('A live reply');
		expect(threadHtml).toContain('A side reply');
		expect(threadHtml).toContain('class="seo-side-replies"');
		expect(out.files.get('sitemap.xml')).toContain(`https://forum.example/t/general/${pub}<`);

		// montada-serve runtime against live DMART: 200 on public thread, 301 on ?page=1, 404 on non-public/missing
		const rt = createSeoRuntime({
			dmartUrl: DMART_URL,
			space: SPACE,
			publicUrl: 'https://forum.example',
			getIndexHtml: async () => INDEX
		});
		const liveRes = await rt.handleRequest(new URL(`https://forum.example/t/general/${pub}`));
		expect(liveRes.status).toBe(200);
		expect(liveRes.body).toContain('A live reply');
		expect(liveRes.body).toContain('A side reply');
		const p1Redir = await rt.handleRequest(
			new URL(`https://forum.example/t/general/${pub}?page=1`)
		);
		expect(p1Redir.status).toBe(301);
		expect(p1Redir.headers.location).toBe(`/t/general/${pub}`);
		const p9Redir = await rt.handleRequest(
			new URL(`https://forum.example/t/general/${pub}?page=9`)
		);
		expect(p9Redir.status).toBe(301);
		expect(p9Redir.headers.location).toBe(`/t/general/${pub}`);
		for (const hiddenUrl of [
			`https://forum.example/t/lounge/${lounge}`,
			`https://forum.example/t/team/${team}`,
			`https://forum.example/t/general/${deleted}`,
			'https://forum.example/c/lounge',
			'https://forum.example/c/team'
		]) {
			const res = await rt.handleRequest(new URL(hiddenUrl));
			expect(res.status, hiddenUrl).toBe(404);
			expect(res.body).not.toContain('LOUNGE-SECRET');
			expect(res.body).not.toContain('TEAM-SECRET');
			expect(res.body).not.toContain('DELETED-THREAD');
		}

		// the feeds: the forum's and the public categories', from the same reads
		const feeds = [...out.files.keys()].filter((p) => p.endsWith('feed.xml')).sort();
		expect(feeds).toEqual(
			['feed.xml', ...forum.publicCategories.map((c) => `c/${c.key}/feed.xml`)].sort()
		);
		expect(feeds).not.toContain('c/lounge/feed.xml');
		expect(feeds).not.toContain('c/team/feed.xml');
		const link = `<link>https://forum.example/t/general/${pub}</link>`;
		expect(out.files.get('feed.xml')).toContain(link);
		expect(out.files.get('c/general/feed.xml')).toContain(link);
		expect(out.counts.feeds).toBe(feeds.length);
	});

	it('paginates replies at 10 per page and emits QAPage, Event, and tag pages on live dmart', async () => {
		// Switch forum to 10 replies per page & enable events
		const cur = await fetch(
			`${DMART_URL}/public/entry/content/${SPACE}/settings/forum?retrieve_json_payload=true`
		).then((r) => r.json());
		const origBody = cur.payload.body;
		const saveSettings = (body: Record<string, unknown>) =>
			req(admin, 'update', 'content', 'settings', 'forum', {
				payload: { content_type: 'json', schema_shortname: 'forum_settings', body }
			});
		expect(
			(
				await saveSettings({
					...origBody,
					features: { ...origBody.features, events: true },
					threads: { replies_per_page: 10 },
					seo: {
						...(origBody.seo ?? {}),
						allow_indexing: true,
						index_tags: true,
						tag_min_threads: 2
					}
				})
			).status
		).toBe('success');

		try {
			// Create a Q&A thread in c/pub/qa with 12 replies + accepted reply #12, tagged "seotag"
			const qaRes = await mk(
				admin,
				'content',
				'c/pub/qa',
				'auto',
				content('thread_question', {
					...threadBody('How to optimize Montada SEO?'),
					tags: ['seotag']
				})
			);
			expect(qaRes.status, JSON.stringify(qaRes.error ?? null)).toBe('success');
			const qaSn = qaRes.records[0].shortname as string;
			const replyNames: string[] = [];
			for (let i = 1; i <= 12; i++) {
				replyNames.push(await reply(admin, `c/pub/qa/${qaSn}`, `Paginated answer #${i}`));
			}
			expect(
				(
					await req(admin, 'update', 'content', 'c/pub/qa', qaSn, {
						payload: {
							content_type: 'json',
							body: { accepted_reply: replyNames[11] }
						}
					})
				).status
			).toBe('success');

			// Create an Event thread also tagged "seotag" (now 2 threads -> tag indexed!)
			const evStart = Date.now() + 86_400_000;
			const evRes = await mk(
				admin,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', {
					...threadBody('Community Launch Event'),
					tags: ['seotag'],
					event: {
						start: evStart,
						end: evStart + 3_600_000,
						until: evStart + 3_600_000,
						tz: 'UTC',
						location: 'Online'
					}
				})
			);
			expect(evRes.status, JSON.stringify(evRes.error ?? null)).toBe('success');
			const evSn = evRes.records[0].shortname as string;

			const out = await build();
			expect(out.files.has(`t/qa/${qaSn}/index.html`)).toBe(true);
			expect(out.files.has(`t/qa/${qaSn}/page-2/index.html`)).toBe(true);
			const p1 = out.files.get(`t/qa/${qaSn}/index.html`)!;
			const p2 = out.files.get(`t/qa/${qaSn}/page-2/index.html`)!;
			expect(p1).toContain('"@type":"QAPage"');
			expect(p1).toContain('Paginated answer #12'); // acceptedAnswer in QAPage JSON-LD
			expect(p2).toContain(`https://forum.example/t/qa/${qaSn}?page=2`);
			expect(p2).toContain('Paginated answer #11');
			expect(p2).toContain('Paginated answer #12');

			const evHtml = out.files.get(`t/general/${evSn}/index.html`)!;
			expect(evHtml).toContain('"@type":"Event"');
			expect(out.files.get('events/index.html')).toContain('Community Launch Event');
			expect(out.files.get('tag/seotag/index.html')).toContain('Community Launch Event');
			expect(out.files.get('sitemap.xml')).toContain(`https://forum.example/t/qa/${qaSn}?page=2`);
			expect(out.files.get('sitemap.xml')).toContain('https://forum.example/events');
			expect(out.files.get('sitemap.xml')).toContain('https://forum.example/tag/seotag');
		} finally {
			await saveSettings(origBody);
		}
	}, 60_000);

	it('drops a thread deleted since the last run', async () => {
		const res = await req(admin, 'delete', 'content', 'c/pub/general', pub);
		expect(res.status, JSON.stringify(res.error ?? null)).toBe('success');
		const out = await build();
		expect(out.files.has(`t/general/${pub}/index.html`)).toBe(false);
		expect(out.files.get('sitemap.xml')).not.toContain(pub);
		expect(out.files.get('feed.xml')).not.toContain(pub);
		expect(out.files.get('c/general/feed.xml')).not.toContain(pub);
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
