// Search engines (feature round, group 3): the head every route draws ($lib/seo) — title,
// description, canonical URL, robots and JSON-LD — for visitors, as one set that client-side
// navigation replaces; `noindex` where a visitor can't read; and the snapshot generator's page
// (scripts/seo), served for a thread, dropped as the app starts, its head tags with it. Carol is
// registered once; each test seeds its own threads.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { parseConfig } from '../../scripts/seo/config.mjs';
import { runOnce } from '../../scripts/seo/generate.mjs';
import {
	apiRequest,
	apiToken,
	APP_URL,
	captureOnFailure,
	content,
	DMART_URL,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	seedThread,
	SPACE,
	test,
	USERS,
	type SeededThread
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

let opened: Record<string, Page> = {};

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, USERS.carol);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const p of Object.values(opened)) await p.context().close();
	opened = {};
});

/** The forum's name in English, as the e2e pages show it (their locale is `en`). */
async function forumName(): Promise<string> {
	const r = await fetch(
		`${DMART_URL}/public/entry/content/${SPACE}/settings/forum?retrieve_json_payload=true`
	);
	const name = ((await r.json()) as { payload: { body: { name: { en?: string; ar?: string } } } })
		.payload.body.name;
	return name.en || name.ar || '';
}

interface Head {
	title: string;
	titles: number;
	description: (string | null)[];
	robots: (string | null)[];
	canonical: (string | null)[];
	ogTitle: (string | null)[];
	ld: Record<string, unknown>[];
	seoTags: number;
	snapshot: boolean;
}

/** The document's head as the app left it (every copy of each tag, to catch doubles). */
function headOf(page: Page): Promise<Head> {
	return page.evaluate(() => {
		const content = (sel: string) =>
			Array.from(document.head.querySelectorAll(sel)).map((m) => m.getAttribute('content'));
		return {
			title: document.title,
			titles: document.querySelectorAll('title').length,
			description: content('meta[name="description"]'),
			robots: content('meta[name="robots"]'),
			canonical: Array.from(document.querySelectorAll('link[rel="canonical"]')).map((l) =>
				l.getAttribute('href')
			),
			ogTitle: content('meta[property="og:title"]'),
			ld: Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map(
				(s) => JSON.parse(s.textContent ?? 'null') as Record<string, unknown>
			),
			seoTags: document.querySelectorAll('[data-seo]').length,
			snapshot: document.getElementById('seo-snapshot') !== null
		};
	});
}

const ldOf = (h: Head, type: string) => h.ld.filter((x) => x['@type'] === type);

/** The thread's head, once its JSON-LD carries the reply count: one of each tag. */
async function expectThreadHead(
	page: Page,
	thread: SeededThread,
	o: { forum: string; replies: number; excerpt: string }
) {
	const url = `${APP_URL}${thread.url}`;
	await expect
		.poll(async () => ldOf(await headOf(page), 'DiscussionForumPosting')[0]?.commentCount)
		.toBe(o.replies);
	const h = await headOf(page);
	expect(h.title).toBe(`${thread.title} · General · ${o.forum}`);
	expect(h.titles).toBe(1);
	expect(h.description).toEqual([o.excerpt]);
	expect(h.robots).toEqual([]);
	expect(h.canonical).toEqual([url]);
	expect(h.ogTitle).toEqual([thread.title]);
	expect(h.ld.map((x) => x['@type']).sort()).toEqual(['BreadcrumbList', 'DiscussionForumPosting']);
	expect(ldOf(h, 'DiscussionForumPosting')[0]).toMatchObject({
		'@context': 'https://schema.org',
		headline: thread.title,
		url,
		text: o.excerpt,
		author: { '@type': 'Person', name: USERS.carol.displayname },
		commentCount: o.replies
	});
	const crumbs = ldOf(h, 'BreadcrumbList')[0].itemListElement as { name: string; item: string }[];
	expect(crumbs.map((c) => c.name)).toEqual([o.forum, 'General', thread.title]);
	expect(crumbs.at(-1)?.item).toBe(url);
	expect(h.seoTags).toBe(0);
	expect(h.snapshot).toBe(false);
}

test('a thread page carries its title, description, canonical and JSON-LD, and navigation replaces them', async ({
	browser
}) => {
	const forum = await forumName();
	const carol = await apiToken(USERS.carol);
	const a = await seedThread(carol, {
		title: `SEO first ${RUN}`,
		body: `The **first** thread, with a [link](https://example.com) and ||a spoiler||.`,
		replies: ['One reply.', 'Two replies.']
	});
	const b = await seedThread(carol, {
		title: `SEO second ${RUN}`,
		body: 'The second thread.',
		replies: ['Only reply.']
	});

	const page = await newAppPage(browser);
	opened.visitor = page;

	// opened from the home page: WebSite with its search, the home canonical
	await page.goto('/');
	await expect.poll(async () => ldOf(await headOf(page), 'WebSite').length).toBe(1);
	const home = await headOf(page);
	expect(home.title).toBe(forum);
	expect(home.canonical).toEqual([`${APP_URL}/`]);
	expect(ldOf(home, 'WebSite')[0]).toMatchObject({
		name: forum,
		url: `${APP_URL}/`,
		potentialAction: {
			target: { urlTemplate: `${APP_URL}/search?q={search_term_string}` }
		}
	});
	await page.evaluate(() => ((window as unknown as { spa: number }).spa = 1));

	// into the first thread, back, into the second: client-side, one set of tags each time
	const link = (title: string) =>
		page.getByTestId('thread-row').getByRole('link', { name: title, exact: true });
	await link(a.title).click();
	await page.waitForURL(`**${a.url}`);
	await expectThreadHead(page, a, {
		forum,
		replies: 2,
		excerpt: 'The first thread, with a link and ░░░░.'
	});
	await page.goBack();
	await expect.poll(async () => (await headOf(page)).canonical).toEqual([`${APP_URL}/`]);
	await link(b.title).click();
	await page.waitForURL(`**${b.url}`);
	await expectThreadHead(page, b, { forum, replies: 1, excerpt: 'The second thread.' });
	expect(await page.evaluate(() => (window as unknown as { spa?: number }).spa)).toBe(1);

	// private pages and missing threads: noindex, no canonical, no JSON-LD
	for (const path of ['/search?q=seo', '/t/general/no_such_thread']) {
		await page.goto(path);
		await expect.poll(async () => (await headOf(page)).robots, path).toEqual(['noindex']);
		const h = await headOf(page);
		expect(h.canonical, path).toEqual([]);
		expect(h.ld, path).toEqual([]);
	}
});

test('a thread only members read is noindex, even for a member', async ({ browser }) => {
	const root = await globalAdminToken();
	const key = `seo_lounge_${RUN}`.slice(0, 64);
	const ok = (r: Record<string, unknown>) =>
		expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
	ok(
		await apiRequest(root, 'create', [
			{
				resource_type: 'folder',
				subpath: 'c/mem',
				shortname: key,
				attributes: {
					is_active: true,
					payload: {
						content_type: 'json',
						body: {
							content_resource_types: ['content'],
							content_schema_shortnames: ['thread_discussion']
						}
					}
				}
			},
			content('categories', key, 'category', {
				key,
				name: { en: 'SEO lounge' },
				description: {},
				icon: 'folder',
				color: '#0369a1',
				order: 9300,
				parent: null,
				post_types: ['discussion'],
				tier: 'mem'
			})
		])
	);
	try {
		const thread = await seedThread(await apiToken(USERS.carol), {
			title: `SEO members ${RUN}`,
			category: key,
			tier: 'mem'
		});
		const page = await newAppPage(browser);
		opened.carol = page;
		await loginViaUi(page, USERS.carol);
		await page.goto(thread.url);
		await expect(page.getByRole('heading', { name: thread.title })).toBeVisible();
		await expect.poll(async () => (await headOf(page)).robots).toEqual(['noindex']);
		const h = await headOf(page);
		expect(h.title).toBe(`${thread.title} · SEO lounge · ${await forumName()}`);
		expect(h.canonical).toEqual([]);
		expect(h.ld).toEqual([]);
	} finally {
		await apiRequest(root, 'delete', [
			{ resource_type: 'folder', subpath: 'c/mem', shortname: key, attributes: {} },
			{ resource_type: 'content', subpath: 'categories', shortname: key, attributes: {} }
		]);
	}
});

test('the generator snapshots a public thread, and the app drops the snapshot as it starts', async ({
	browser
}, testInfo) => {
	const forum = await forumName();
	const thread = await seedThread(await apiToken(USERS.carol), {
		title: `SEO snapshot ${RUN}`,
		body: 'What the **snapshot** shows.',
		replies: ['A reply.']
	});

	// one run of the generator against the e2e dmart, on the build vite preview serves
	const out = testInfo.outputPath('seo');
	const cfg = parseConfig(['--once'], {
		SEO_ORIGIN: APP_URL,
		SEO_OUT_DIR: out,
		SEO_WEB_ROOT: resolve(import.meta.dirname, '../../build'),
		SEO_DMART_URL: DMART_URL,
		SEO_SPACE: SPACE,
		SEO_DELAY_MS: '0',
		SEO_MAX_THREADS: '1000'
	});
	await runOnce(cfg, { log: () => {} });
	const snapshot = readFileSync(
		join(out, 'current', 't', 'general', thread.shortname, 'index.html'),
		'utf8'
	);
	const copy = snapshot.slice(snapshot.indexOf('<div id="seo-snapshot">'));
	expect(copy).toContain(`<h1>${thread.title}</h1>`);
	expect(copy).toContain('<p>What the snapshot shows.</p>');
	expect(copy).toContain('<p>A reply.</p>');
	expect(snapshot).toContain(`<link data-seo rel="canonical" href="${APP_URL}${thread.url}" />`);
	expect(readFileSync(join(out, 'current', 'sitemap.xml'), 'utf8')).toContain(
		`<loc>${APP_URL}${thread.url}</loc>`
	);

	// served for the thread's address (nginx would serve <out>/current<path>/index.html)
	const page = await newAppPage(browser);
	opened.visitor = page;
	// a fulfilled document has no address, so Chromium counts it as public: it may call the
	// e2e dmart on loopback only with the local network permission
	await page.context().grantPermissions(['local-network-access']);
	await page.route(`${APP_URL}${thread.url}`, (route) =>
		route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: snapshot })
	);
	const res = await page.goto(thread.url);
	expect(await res?.text()).toContain('<div id="seo-snapshot">');
	await expect(page.getByRole('heading', { name: thread.title })).toBeVisible();
	await expect(page.locator('#seo-snapshot')).toHaveCount(0);
	await expectThreadHead(page, thread, { forum, replies: 1, excerpt: 'What the snapshot shows.' });
});
