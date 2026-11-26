// Link previews (round 3, feature 14). In the plugin-on run (E2E_PLUGINS=1: global-setup installed
// Montada's plugins next to the e2e dmart, with 127.0.0.1 allowed as a preview host, for tests
// only) Bob writes a reply with two links alone on their lines, pointing at a stand-in site this
// spec runs: the composer shows their cards, fetched by montada_api; he drops one with ✕ and
// posts. The reply then shows the kept card, its picture re-hosted as the reply's own attachment,
// in every layout; a visitor sees it too, and no reader's page asks the stand-in site for
// anything. The admin's switch turns them off, on the server too, and on again.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	DMART_URL,
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	freshPublicMinute,
	loginViaUi,
	newAppContext,
	png,
	seedThread,
	setCategoryLayout,
	t,
	test,
	USERS
} from './fixtures';

const PLUGINS = !!process.env.E2E_PLUGINS;

let opened: Record<string, Page> = {};

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test.describe('with Montada’s montada_api plugin', () => {
	test.skip(!PLUGINS, 'needs the plugin-on run (E2E_PLUGINS=1)');

	/** The stand-in site and what it was asked for. */
	let server: Server;
	let origin = '';
	const hits: string[] = [];
	const COVER = png(64, [180, 83, 9]);
	let threadUrl = '';
	let threadTitle = '';

	test.beforeAll(async ({ browser }) => {
		server = createServer((q, s) => {
			hits.push(q.url ?? '');
			const path = (q.url ?? '').split('?')[0];
			if (path === '/cover.png') {
				s.writeHead(200, { 'content-type': 'image/png' });
				s.end(COVER);
				return;
			}
			const page = /^\/(article|other)$/.exec(path)?.[1];
			if (!page) {
				s.writeHead(404);
				s.end();
				return;
			}
			s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
			s.end(`<!doctype html><html><head>
				<meta property="og:site_name" content="Stand-in Times">
				<meta property="og:title" content="${page === 'article' ? 'A story worth reading' : 'Another page'}">
				<meta property="og:description" content="What happened, told in a line &amp; a half.">
				<meta property="og:image" content="/cover.png">
				</head><body></body></html>`);
		});
		await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
		origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		await ensureMember(browser, USERS.bob);
		threadTitle = `Previews ${Date.now()}`;
		threadUrl = (await seedThread(await apiToken(USERS.bob), { title: threadTitle })).url;
	});
	test.afterAll(async () => {
		await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
	});

	test('the composer shows the cards, ✕ drops one, and the reply keeps the other with its picture', async ({
		browser
	}) => {
		const context = await newAppContext(browser);
		const page = await context.newPage();
		opened.bob = page;
		await loginViaUi(page, USERS.bob);
		await page.goto(threadUrl);
		const composer = page.getByRole('region', { name: t('post.reply_composer') });
		await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
		await composer
			.getByRole('textbox', { name: t('post.reply_label'), exact: true })
			.fill(`Worth a look:\n${origin}/article\n\nAnd this one:\n${origin}/other`);

		const cards = composer.getByRole('list', { name: t('linkpreviews.composer_label') });
		await expect(cards.getByText('A story worth reading')).toBeVisible();
		await expect(cards.getByText('Another page')).toBeVisible();
		await expect(cards.locator('img')).toHaveCount(2);
		// the server fetched them: the pages and their picture, nothing else
		expect([...new Set(hits)].sort()).toEqual(['/article', '/cover.png', '/other']);

		await composer
			.getByRole('button', { name: t('linkpreviews.remove', { host: '127.0.0.1' }) })
			.last()
			.click();
		await expect(cards.getByText('Another page')).toHaveCount(0);
		await expect(cards.getByText('A story worth reading')).toBeVisible();

		await composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
		await expect(page.getByText(t('post.reply_posted'))).toBeVisible();
		const reply = page.getByTestId('reply-card').filter({ hasText: 'Worth a look' });
		const card = reply.getByTestId('link-previews').getByRole('link');
		await expect(card).toHaveCount(1);
		await expect(card).toContainText('A story worth reading');
		await expect(card).toContainText('Stand-in Times · 127.0.0.1');
		await expect(card).toContainText('What happened, told in a line & a half.');
		await expect(card).toHaveAttribute('href', `${origin}/article`);
		// the picture is the reply's own attachment, on the forum's dmart
		const img = card.locator('img');
		await expect(img).toHaveAttribute('src', new RegExp(`^${DMART_URL}/managed/payload/media/`));
		await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(64);
	});

	test('every layout shows the card; no reader loads anything from the other site', async ({
		browser
	}, testInfo) => {
		const token = await apiToken(USERS.admin);
		const context = await newAppContext(browser);
		const page = await context.newPage();
		opened.bob = page;
		const outside: string[] = [];
		page.on('request', (r) => {
			if (r.url().startsWith(origin)) outside.push(r.url());
		});
		await loginViaUi(page, USERS.bob);
		hits.length = 0;
		const layouts: LayoutKey[] = ['default', 'classic', 'saha', 'jawab', 'halqa'];
		try {
			for (const layout of layouts) {
				await setCategoryLayout(token, 'general', layout === 'default' ? null : layout);
				await page.goto(threadUrl);
				const card = page.getByTestId('link-previews').getByRole('link').first();
				await expect(card, layout).toContainText('A story worth reading');
				await expect
					.poll(() => card.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth), {
						message: layout
					})
					.toBe(64);
			}
		} finally {
			await setCategoryLayout(token, 'general', null);
		}

		// a visitor, on a fresh /public minute
		await freshPublicMinute(testInfo);
		const visitor = await (await newAppContext(browser)).newPage();
		opened.visitor = visitor;
		visitor.on('request', (r) => {
			if (r.url().startsWith(origin)) outside.push(r.url());
		});
		await visitor.goto(threadUrl);
		const card = visitor.getByTestId('link-previews').getByRole('link').first();
		await expect(card).toContainText('A story worth reading');
		const img = card.locator('img');
		await expect(img).toHaveAttribute('src', new RegExp(`^${DMART_URL}/public/payload/media/`));
		await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(64);

		expect(outside).toEqual([]);
		expect(hits).toEqual([]);
	});

	test('the admin’s switch, on once the plugin runs, turns previews off and on again', async ({
		browser,
		adminPage: admin
	}) => {
		const save = async (checked: boolean) => {
			await admin.goto('/admin/settings');
			const sw = admin.getByRole('switch', { name: t('linkpreviews.feature_label') });
			await expect(sw).toBeEnabled();
			await expect(sw).toBeChecked({ checked: !checked });
			await expect(admin.getByTestId('link-previews-plugin')).toHaveCount(0);
			await sw.click();
			await expect(sw).toBeChecked({ checked });
			await admin.getByRole('button', { name: t('customize.save') }).click();
			await expect(admin.getByText(t('customize.settings_saved'))).toBeVisible();
		};
		/** What montada_api answers Bob for a link (the server's own switch, not only the page's). */
		const bobToken = await apiToken(USERS.bob);
		const routeAnswer = async () => {
			const r = await fetch(
				`${DMART_URL}/montada_api/preview?url=${encodeURIComponent(`${origin}/article?switch`)}`,
				{ headers: { authorization: `Bearer ${bobToken}` } }
			);
			const j = await r.json();
			return j.status === 'success' ? 'on' : String(j.error?.code);
		};

		await save(false);
		try {
			// the plugin reads the settings again within seconds
			await expect.poll(routeAnswer, { timeout: 15_000 }).toBe('403');
			// and the composer asks nothing
			const context = await newAppContext(browser);
			const page = await context.newPage();
			opened.bob = page;
			await loginViaUi(page, USERS.bob);
			await page.goto(threadUrl);
			const composer = page.getByRole('region', { name: t('post.reply_composer') });
			await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
			await composer
				.getByRole('textbox', { name: t('post.reply_label'), exact: true })
				.fill(`${origin}/article`);
			await page.waitForTimeout(2_000);
			await expect(composer.getByTestId('composer-link-previews')).toHaveCount(0);
		} finally {
			await save(true);
		}
		await expect.poll(routeAnswer, { timeout: 15_000 }).toBe('on');
	});
});
