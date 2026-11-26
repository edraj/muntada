// RSS feeds (round 2, feature 14): the snapshot generator (scripts/seo) writes the forum's feed
// and one per public category from the forum it reads as a visitor (a members-only category has
// none), and the home page and category snapshots name them; the app names them, and shows a
// category's feed link, only where `HEAD /feed.xml` answers with an XML type, which it asks once
// a session. `vite preview` has no feed (a 404), so a served feed, and an SPA fallback's page, are
// route mocks here. Carol is registered once; each test makes its own threads and category. An
// item's description, read as HTML the way feed readers do, is the post's text with no markup.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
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
	freshPublicMinute,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	seedThread,
	setForumLayout,
	SPACE,
	t,
	test,
	USERS
} from './fixtures';

/** Makes this run's names unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
const FEEDS_KEY = 'montada.feeds';
const RSS = 'application/rss+xml';

let opened: Record<string, Page> = {};

test.beforeAll(async ({ browser }, testInfo) => {
	// its generator reads the forum as a visitor, a few hundred /public reads: on a minute of its own
	// after the specs before it (playwright.config.ts ROUND2_PROJECTS)
	if (!process.env.E2E_ROUND2_ALONE) await freshPublicMinute(testInfo);
	await ensureMember(browser, USERS.carol);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const p of Object.values(opened)) await p.context().close();
	opened = {};
});

const ok = (r: Record<string, unknown>) =>
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

let categories = 0;

/** A members-only category of its own (its folder and entry), removed by the returned function. */
async function membersCategory(
	name: string
): Promise<{ key: string; remove: (threads?: string[]) => Promise<void> }> {
	const root = await globalAdminToken();
	const key = `feeds_lounge_${RUN}_${++categories}`.slice(0, 64);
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
				name: { en: name },
				description: {},
				icon: 'folder',
				color: '#0369a1',
				order: 9400,
				parent: null,
				post_types: ['discussion'],
				tier: 'mem'
			})
		])
	);
	return {
		key,
		remove: async (threads: string[] = []) => {
			// its threads first: dmart keeps a folder that holds entries
			for (const shortname of threads) {
				ok(
					await apiRequest(root, 'delete', [
						{ resource_type: 'content', subpath: `c/mem/${key}`, shortname, attributes: {} }
					])
				);
			}
			ok(
				await apiRequest(root, 'delete', [
					{ resource_type: 'folder', subpath: 'c/mem', shortname: key, attributes: {} },
					{ resource_type: 'content', subpath: 'categories', shortname: key, attributes: {} }
				])
			);
		}
	};
}

interface ParsedFeed {
	error: string | null;
	title: string | null;
	language: string | null;
	self: string | null;
	items: {
		title: string | null;
		link: string | null;
		guid: string | null;
		creator: string | null;
		/** The description read as HTML: its text, and how many elements it made (none). */
		description: { text: string | null; elements: number } | null;
	}[];
}

/** A feed as the browser's XML parser reads it (any page will do). */
function parseFeed(page: Page, xml: string): Promise<ParsedFeed> {
	return page.evaluate((text) => {
		const doc = new DOMParser().parseFromString(text, 'application/xml');
		const error = doc.querySelector('parsererror');
		const channel = doc.querySelector('rss > channel');
		const own = (tag: string) =>
			Array.from(channel?.children ?? []).find((c) => c.tagName === tag)?.textContent ?? null;
		const of = (el: Element, tag: string) => el.getElementsByTagName(tag)[0]?.textContent ?? null;
		return {
			error: error ? error.textContent : null,
			title: own('title'),
			language: own('language'),
			self:
				channel
					?.getElementsByTagNameNS('http://www.w3.org/2005/Atom', 'link')[0]
					?.getAttribute('href') ?? null,
			items: Array.from(channel?.getElementsByTagName('item') ?? []).map((item) => ({
				title: of(item, 'title'),
				link: of(item, 'link'),
				guid: of(item, 'guid'),
				creator:
					item.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', 'creator')[0]
						?.textContent ?? null,
				description: ((html) => {
					if (html === null) return null;
					const body = new DOMParser().parseFromString(html, 'text/html').body;
					return { text: body.textContent, elements: body.querySelectorAll('*').length };
				})(of(item, 'description'))
			}))
		};
	}, xml);
}

test('the generator writes the forum feed and one per public category, none for a members-only one', async ({
	browser
}, testInfo) => {
	const carol = await apiToken(USERS.carol);
	const title = `خلاصة "RSS" & <feeds> ${RUN}`;
	const pub = await seedThread(carol, {
		title,
		body: 'The **feed** shows `Vec<u8>` and <b>this</b>.'
	});
	const lounge = await membersCategory('Feeds lounge');
	const inLounge: string[] = [];
	try {
		const secret = `FEEDS-MEMBERS-ONLY ${RUN}`;
		inLounge.push(
			(await seedThread(carol, { title: secret, category: lounge.key, tier: 'mem' })).shortname
		);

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
		const logs: string[] = [];
		await runOnce(cfg, { log: (m) => logs.push(m) });
		expect(logs.at(-1)).toMatch(/ URLs, \d+ feeds \(/);
		const current = join(out, 'current');
		const file = (...p: string[]) => readFileSync(join(current, ...p), 'utf8');

		expect(existsSync(join(current, 'c', lounge.key, 'feed.xml'))).toBe(false);
		expect(existsSync(join(current, 'c', lounge.key, 'index.html'))).toBe(false);
		const forumFeed = file('feed.xml');
		const generalFeed = file('c', 'general', 'feed.xml');
		for (const xml of [forumFeed, generalFeed]) {
			expect(xml).not.toContain(secret);
			expect(xml).not.toContain(lounge.key);
			// escaped: the title's markup is text
			expect(xml).toContain('&lt;feeds&gt;');
			expect(xml).not.toContain('<feeds>');
		}

		const page = await newAppPage(browser);
		opened.parser = page;
		const url = `${APP_URL}${pub.url}`;
		const forum = await parseFeed(page, forumFeed);
		expect(forum.error).toBeNull();
		expect(forum.self).toBe(`${APP_URL}/feed.xml`);
		expect(forum.language).toMatch(/^(ar|en)$/);
		// the newest thread first
		expect(forum.items[0]).toEqual({
			title,
			link: url,
			guid: url,
			creator: USERS.carol.displayname,
			// a reader shows the post's text: the code's `<u8>` as written, the author's <b> left out
			description: { text: 'The feed shows Vec<u8> and this.', elements: 0 }
		});
		const general = await parseFeed(page, generalFeed);
		expect(general.error).toBeNull();
		expect(general.self).toBe(`${APP_URL}/c/general/feed.xml`);
		expect(general.items.map((i) => i.link)).toContain(url);

		// the snapshots of the home page and the category name their feeds
		expect(file('index.html')).toContain(`type="${RSS}" title="`);
		expect(file('index.html')).toContain(`href="${APP_URL}/feed.xml" />`);
		expect(file('c', 'general', 'index.html')).toContain(`href="${APP_URL}/c/general/feed.xml" />`);
		expect(file('t', 'general', pub.shortname, 'index.html')).not.toContain('feed.xml');
	} finally {
		await lounge.remove(inLounge);
	}
});

/** Every `HEAD /feed.xml` the context sends, answered by `answer` (or by vite preview). */
async function feedRequests(
	context: BrowserContext,
	answer: { status: number; contentType: string } | null
): Promise<string[]> {
	const seen: string[] = [];
	context.on('request', (r) => {
		if (new URL(r.url()).pathname === '/feed.xml') seen.push(r.method());
	});
	if (answer) {
		await context.route(`${APP_URL}/feed.xml`, (route) =>
			route.fulfill({ status: answer.status, contentType: answer.contentType, body: '' })
		);
	}
	return seen;
}

/** The session's answer, once the app has asked. */
const kept = (page: Page) => page.evaluate((k) => sessionStorage.getItem(k), FEEDS_KEY);

/** The page's feed links in its head (type and address). */
const alternates = (page: Page) =>
	page.evaluate(() =>
		Array.from(document.querySelectorAll('link[rel="alternate"]')).map(
			(l) => `${l.getAttribute('type')} ${l.getAttribute('href')}`
		)
	);

test('served with an XML type: the home page and public categories name their feeds, asked once a session', async ({
	browser
}) => {
	const lounge = await membersCategory('Feeds members');
	try {
		const page = await newAppPage(browser);
		opened.carol = page;
		const heads = await feedRequests(page.context(), {
			status: 200,
			contentType: `${RSS}; charset=utf-8`
		});

		// signed in (a member reads more, but feeds are a visitor's)
		await loginViaUi(page, USERS.carol);
		await page.goto('/');
		await expect.poll(() => alternates(page)).toEqual([`${RSS} ${APP_URL}/feed.xml`]);
		expect(await kept(page)).toBe('1');

		// a public category: its feed in the head, and its link on the page
		await page.goto('/c/general');
		const link = page.getByTestId('category-feed');
		await expect(link).toBeVisible();
		await expect(link).toHaveAttribute('href', '/c/general/feed.xml');
		await expect(link).toHaveAttribute('type', RSS);
		await expect(link).toHaveText('RSS feed');
		await expect.poll(() => alternates(page)).toEqual([`${RSS} ${APP_URL}/c/general/feed.xml`]);

		// a members-only category: no feed, though Carol reads it
		await page.goto(`/c/${lounge.key}`);
		await expect(
			page.getByRole('heading', { level: 1, name: 'Feeds members', exact: true })
		).toBeVisible();
		await expect.poll(async () => (await alternates(page)).length).toBe(0);
		await expect(page.getByTestId('category-feed')).toHaveCount(0);

		// the category again, then a reload: the session's answer, never asked again
		await page.goto('/c/general');
		await expect(link).toBeVisible();
		await page.reload();
		await expect(page.getByTestId('category-feed')).toBeVisible();
		expect(heads).toEqual(['HEAD']);
	} finally {
		await lounge.remove();
	}
});

test("a category's feed link in every layout, in Arabic", async ({ browser }) => {
	const root = await globalAdminToken();
	const page = await newAppPage(browser, { locale: 'ar' });
	opened.visitor = page;
	const heads = await feedRequests(page.context(), { status: 200, contentType: RSS });
	try {
		for (const layout of ['default', 'classic', 'saha', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(root, layout);
			await page.goto('/c/general');
			const link = page.getByTestId('category-feed');
			await expect(link, layout).toBeVisible();
			await expect(link, layout).toHaveText(t('feeds.link', {}, 'ar'));
			await expect(link, layout).toHaveAttribute('href', '/c/general/feed.xml');
			await expect
				.poll(() => alternates(page), layout)
				.toEqual([`${RSS} ${APP_URL}/c/general/feed.xml`]);
		}
	} finally {
		await setForumLayout(root, 'default');
	}
	expect(heads).toEqual(['HEAD']);
});

test("the SPA fallback's page or no answer: no feed is named, asked once a session", async ({
	browser
}) => {
	// the app's own page with a 200, as an SPA fallback answers any path
	const page = await newAppPage(browser);
	opened.visitor = page;
	const heads = await feedRequests(page.context(), {
		status: 200,
		contentType: 'text/html; charset=utf-8'
	});
	await page.goto('/');
	await expect.poll(() => kept(page)).toBe('0');
	await expect
		.poll(() => page.evaluate(() => document.querySelectorAll('link[rel="canonical"]').length))
		.toBe(1);
	expect(await alternates(page)).toEqual([]);
	await page.goto('/c/general');
	await expect(page.getByRole('heading', { level: 1, name: 'General', exact: true })).toBeVisible();
	await expect
		.poll(() =>
			page.evaluate(() => document.querySelector('link[rel="canonical"]')?.getAttribute('href'))
		)
		.toBe(`${APP_URL}/c/general`);
	expect(await alternates(page)).toEqual([]);
	await expect(page.getByTestId('category-feed')).toHaveCount(0);
	expect(heads).toEqual(['HEAD']);

	// what vite preview itself answers (no generator, no nginx rule): no feed either
	const plain = await newAppPage(browser);
	opened.plain = plain;
	const asked = await feedRequests(plain.context(), null);
	await plain.goto('/c/general');
	await expect.poll(() => kept(plain)).toBe('0');
	await expect(
		plain.getByRole('heading', { level: 1, name: 'General', exact: true })
	).toBeVisible();
	expect(await alternates(plain)).toEqual([]);
	await expect(plain.getByTestId('category-feed')).toHaveCount(0);
	expect(asked).toEqual(['HEAD']);
});
