// The small features, end to end, one describe per feature: search filters, tags, signatures,
// install as app and drag reorder. Carol and Dave are registered once (beforeAll); every test
// seeds its own threads (tags and titles unique to the run) and restores anything it changes, so
// the tests pass in any order.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type CDPSession, type Page, type Request } from '@playwright/test';
import {
	apiQuery,
	apiRequest,
	apiToken,
	APP_URL,
	captureOnFailure,
	clearMutes,
	content,
	deleteCategoryEntries,
	ensureMember,
	expect,
	freshPublicMinute,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	png,
	pointAtE2eDmart,
	seedIgnores,
	seedReplies,
	seedThread,
	setForumLayout,
	setSections,
	t,
	test,
	USERS
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};

/**
 * dmart answers at most 600 /public requests a minute from one address (its
 * PUBLIC_RATE_LIMIT_PER_MINUTE), then 429, and every page here comes from the same address. After
 * the other projects the forum has many categories, so a visitor's search page reads a lot. A new
 * page waits until the last minute's /public requests of this spec's pages are under
 * PUBLIC_BUDGET, which leaves room for what a test then loads.
 */
const PUBLIC_BUDGET = 300;
const publicAt: number[] = [];

async function publicRoom(): Promise<void> {
	for (;;) {
		const now = Date.now();
		while (publicAt.length && now - publicAt[0] >= 60_000) publicAt.shift();
		if (publicAt.length < PUBLIC_BUDGET) return;
		await new Promise((r) => setTimeout(r, 60_000 - (now - publicAt[0]) + 50));
	}
}

async function openPage(
	browser: Browser,
	name: string,
	viewport?: { width: number; height: number }
) {
	await publicRoom();
	const page = await newAppPage(browser, viewport ? { viewport } : {});
	page.on('request', (r) => {
		if (new URL(r.url()).pathname.startsWith('/public/')) publicAt.push(Date.now());
	});
	opened[name] = page;
	return page;
}

test.beforeAll(async ({ browser }, testInfo) => {
	await ensureMember(browser, USERS.carol);
	await ensureMember(browser, USERS.dave);
	// after the other projects (not when run alone), start on a /public minute of our own
	if (!process.env.E2E_SMALL_ONLY) await freshPublicMinute(testInfo);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

/**
 * A category that takes questions (the default forum's categories take Discussion only), made
 * through the API as the global admin: its folder and its entry. Returns what removes both.
 */
async function makeAskCategory(key: string): Promise<() => Promise<void>> {
	const root = await globalAdminToken();
	const folder = {
		resource_type: 'folder',
		subpath: 'c/pub',
		shortname: key,
		attributes: {
			is_active: true,
			payload: {
				content_type: 'json',
				body: {
					content_resource_types: ['content'],
					content_schema_shortnames: ['thread_question']
				}
			}
		}
	};
	const entry = content('categories', key, 'category', {
		key,
		name: { en: `Ask ${key}` },
		description: {},
		icon: 'folder',
		color: '#0369a1',
		order: 9200,
		parent: null,
		post_types: ['question'],
		tier: 'pub'
	});
	for (const r of [folder, entry]) {
		const j = await apiRequest(root, 'create', [r]);
		expect(j.status, JSON.stringify(j.error ?? null)).toBe('success');
	}
	return async () => {
		await deleteCategoryEntries(root, [key]);
		await apiRequest(root, 'delete', [
			{ resource_type: 'folder', subpath: 'c/pub', shortname: key, attributes: {} }
		]);
	};
}

const row = (page: Page, title: string) =>
	page
		.getByTestId('thread-row')
		.filter({ has: page.getByRole('link', { name: title, exact: true }) });

test.describe('search filters', () => {
	test('a tag alone lists its threads, an author alone lists that member’s posts', async ({
		browser
	}) => {
		const tag = `alpha-test`;
		const a = await seedThread(await apiToken(USERS.carol), {
			title: `Filter A ${RUN}`,
			tags: [tag]
		});
		const reply = `Dave reply under B ${RUN}`;
		const b = await seedThread(await apiToken(USERS.dave), {
			title: `Filter B ${RUN}`,
			replies: [reply]
		});

		const page = await openPage(browser, 'visitor');
		await page.goto(`/search?tag=${tag}`);
		await expect(row(page, a.title)).toHaveCount(1);
		await expect(row(page, b.title)).toHaveCount(0);

		await page.goto(`/search?author=${encodeURIComponent(USERS.dave.username)}`);
		const r = row(page, b.title);
		await expect(r).toHaveCount(1);
		await expect(r.getByRole('list', { name: t('pages.reply_hits') })).toContainText(reply);
		await expect(row(page, a.title)).toHaveCount(0);
	});

	test('the form writes the filters to the URL and a chip removes its own', async ({ browser }) => {
		const page = await openPage(browser, 'visitor');
		await page.goto('/search');
		// from 768px up the Search button sits on the first row, above the new filters
		const submitBox = await page
			.getByRole('button', { name: t('front.search_submit'), exact: true })
			.boundingBox();
		const authorBox = await page
			.getByLabel(t('front.filter_author'), { exact: true })
			.boundingBox();
		expect(submitBox!.y + submitBox!.height).toBeLessThanOrEqual(authorBox!.y);
		await page.getByLabel(t('front.filter_tag'), { exact: true }).fill('Alpha-Test');
		await page.getByLabel(t('front.filter_date'), { exact: true }).selectOption('m');
		await page.getByLabel(t('front.filter_author'), { exact: true }).fill(USERS.carol.username);
		await page.getByRole('button', { name: t('front.search_submit'), exact: true }).click();
		await page.waitForURL((u) => u.searchParams.get('author') === USERS.carol.username);
		const params = new URL(page.url()).searchParams;
		expect(params.get('tag')).toBe('Alpha-Test');
		expect(params.get('date')).toBe('m');

		const name = `${t('front.filter_tag')}: alpha-test`;
		await page.getByRole('button', { name: t('front.filter_clear_one', { name }) }).click();
		await page.waitForURL((u) => !u.searchParams.has('tag'));
		expect(new URL(page.url()).searchParams.get('date')).toBe('m');
		await expect(page.getByLabel(t('front.filter_tag'), { exact: true })).toHaveValue('');

		await page.getByRole('button', { name: t('front.filters_clear'), exact: true }).click();
		await page.waitForURL((u) => u.search === '');
	});

	test('the solved filter tells Q&A threads apart and is off for other post types', async ({
		browser
	}) => {
		const tag = `solved-${RUN}`;
		const category = `e2e_small_ask_${RUN}`;
		const removeCategory = await makeAskCategory(category);
		try {
			const q = await seedThread(await apiToken(USERS.carol), {
				title: `Open question ${RUN}`,
				category,
				postType: 'question',
				tags: [tag]
			});

			const page = await openPage(browser, 'visitor');
			await page.goto(`/search?tag=${tag}&status=unsolved`);
			await expect(row(page, q.title)).toHaveCount(1);
			await page.goto(`/search?tag=${tag}&status=solved`);
			await expect(page.getByText(t('front.no_results'), { exact: true })).toBeVisible();

			const status = page.getByLabel(t('front.filter_status'), { exact: true });
			await expect(status).toBeVisible();
			await expect(status).toBeEnabled();
			await page.getByLabel(t('front.filter_type'), { exact: true }).selectOption('discussion');
			await expect(status).toBeDisabled();
			await page.getByLabel(t('front.filter_type'), { exact: true }).selectOption('question');
			await expect(status).toBeEnabled();
		} finally {
			await removeCategory();
		}
	});

	test('under 768px the new controls fold behind a Filters button', async ({ browser }) => {
		const page = await openPage(browser, 'phone', { width: 375, height: 800 });
		await page.goto(`/search?tag=alpha-test`);
		const toggle = page.getByRole('button', { name: t('front.filters_button', { n: 1 }) });
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		const tagBox = page.getByLabel(t('front.filter_tag'), { exact: true });
		await expect(tagBox).toBeHidden();
		await toggle.click();
		await expect(tagBox).toBeVisible();
		await expect(tagBox).toHaveValue('alpha-test');
		// the Search button comes after the filters
		const tagBounds = await tagBox.boundingBox();
		const submitBox = await page
			.getByRole('button', { name: t('front.search_submit'), exact: true })
			.boundingBox();
		expect(submitBox!.y).toBeGreaterThanOrEqual(tagBounds!.y + tagBounds!.height);
	});

	test('a member’s profile links to a search of their posts', async ({ browser }) => {
		const page = await openPage(browser, 'visitor');
		await page.goto(`/u/${encodeURIComponent(USERS.carol.username)}`);
		await page.getByRole('link', { name: t('front.search_member_posts') }).click();
		await page.waitForURL((u) => u.pathname === '/search');
		expect(new URL(page.url()).searchParams.get('author')).toBe(USERS.carol.username);
	});
});

test.describe('tags', () => {
	test('a tag links to its page, an author edits tags, a muted author is left out', async ({
		browser
	}) => {
		const arabic = 'تعلم-الآلة';
		const added = `added-${RUN}`;
		const thread = await seedThread(await apiToken(USERS.carol), {
			title: `Tagged ${RUN}`,
			tags: [arabic, 'e2e-tag']
		});

		const page = await openPage(browser, 'carol');
		await loginViaUi(page, USERS.carol);
		await page.goto(thread.url);
		const first = page.getByTestId('first-post');
		await expect(first.getByRole('link', { name: 'e2e-tag' })).toBeVisible();
		await first.getByRole('link', { name: arabic }).click();
		await page.waitForURL((u) => decodeURIComponent(u.pathname) === `/tag/${arabic}`);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(`#${arabic}`);
		await expect(row(page, thread.title)).toHaveCount(1);
		await expect(row(page, thread.title).getByTestId('hit-snippet')).toContainText(
			`${thread.title}: the opening post.`
		);
		await expect(page.getByRole('link', { name: t('pages.tag_search_in') })).toHaveAttribute(
			'href',
			new RegExp(`/search\\?tag=${encodeURIComponent(arabic)}`)
		);
		// the tab shows the tag, and leaving through a link puts the forum's title back
		await expect(page).toHaveTitle(new RegExp(`#${arabic}`));
		await row(page, thread.title).getByRole('link', { name: thread.title, exact: true }).click();
		await page.waitForURL((u) => u.pathname.startsWith('/t/'));
		await expect(page).not.toHaveTitle(/#/);

		// the author drops one tag and adds another in the edit form
		await page.goto(thread.url);
		await first.getByRole('button', { name: t('post.more_actions') }).click();
		await page.getByRole('menuitem', { name: t('common.edit') }).click();
		await first.getByRole('button', { name: t('post.tag_remove', { tag: 'e2e-tag' }) }).click();
		await first.getByLabel(t('post.tags'), { exact: true }).fill(added);
		await first.getByLabel(t('post.tags'), { exact: true }).press('Enter');
		await first.getByRole('button', { name: t('common.save'), exact: true }).click();
		await expect(
			page
				.locator('[data-sonner-toast]')
				.filter({ hasText: t('post.edit_saved') })
				.first()
		).toBeVisible();
		await expect(first.getByRole('link', { name: added })).toBeVisible();
		await expect(first.getByRole('link', { name: 'e2e-tag' })).toHaveCount(0);

		await page.goto('/tag/e2e-tag');
		await expect(page.getByText(t('pages.tag_empty'), { exact: true })).toBeVisible();
		await page.goto(`/tag/${added}`);
		await expect(row(page, thread.title)).toHaveCount(1);

		// a member who ignores the author does not see the thread
		const daveToken = await apiToken(USERS.dave);
		const dave = await openPage(browser, 'dave');
		await loginViaUi(dave, USERS.dave);
		await dave.goto(`/tag/${encodeURIComponent(arabic)}`);
		await expect(row(dave, thread.title)).toHaveCount(1);
		await seedIgnores(daveToken, USERS.dave, [USERS.carol.username]);
		try {
			await dave.goto(`/tag/${encodeURIComponent(arabic)}`);
			await expect(dave.getByText(t('pages.tag_empty'), { exact: true })).toBeVisible();
			await expect(row(dave, thread.title)).toHaveCount(0);
		} finally {
			await clearMutes(daveToken, USERS.dave);
		}
	});

	test('a tag the rule does not allow has no results and no query', async ({ browser }) => {
		const page = await openPage(browser, 'visitor');
		await page.goto('/tag/c++');
		await expect(page.getByText(t('pages.tag_empty'), { exact: true })).toBeVisible();
		await expect(page.getByTestId('thread-row')).toHaveCount(0);
	});
});

test.describe('signatures', () => {
	const SIGNATURE = '**Sig** [site](https://example.com)';

	/** The forum's stored `features`, written back whole with `signatures` set. */
	async function setSignatures(admin: string, on: boolean) {
		const j = await apiQuery(admin, {
			subpath: 'settings',
			exact_subpath: true,
			filter_shortnames: ['forum'],
			retrieve_json_payload: true,
			limit: 1
		});
		type Rec = { attributes?: { payload?: { body?: { features?: Record<string, unknown> } } } };
		const features = (j.records as Rec[] | undefined)?.[0]?.attributes?.payload?.body?.features;
		const r = await apiRequest(admin, 'update', [
			{
				resource_type: 'content',
				subpath: 'settings',
				shortname: 'forum',
				attributes: {
					payload: { content_type: 'json', body: { features: { ...features, signatures: on } } }
				}
			}
		]);
		expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
	}

	/** Carol's profile form: the field filled with `text`, then saved. */
	async function saveSignature(page: Page, text: string) {
		await page.goto(`/u/${encodeURIComponent(USERS.carol.username)}`);
		await page.getByRole('button', { name: t('front.edit_profile') }).click();
		await page.getByLabel(t('front.signature')).fill(text);
		await expect(page.getByTestId('signature-count')).toHaveText(`${text.length}/300`);
		// the preview is clamped to three lines, as under posts
		if (text)
			await expect(page.getByTestId('signature-preview')).toHaveCSS('-webkit-line-clamp', '3');
		await page.getByRole('button', { name: t('common.save'), exact: true }).click();
		await expect(
			page
				.locator('[data-sonner-toast]')
				.filter({ hasText: t('front.profile_saved') })
				.first()
		).toBeVisible();
	}

	test('a signature shows under full posts in both layouts and never widens the page', async ({
		browser
	}) => {
		const admin = await globalAdminToken();
		const carol = await apiToken(USERS.carol);
		const thread = await seedThread(carol, { title: `Signed ${RUN}` });
		await seedReplies(carol, thread, ['A signed reply.']);

		const page = await openPage(browser, 'carol');
		await loginViaUi(page, USERS.carol);
		const signed = (p: Page) =>
			p.locator('[data-post]').filter({ hasText: 'A signed reply.' }).locator('strong', {
				hasText: 'Sig'
			});
		try {
			await saveSignature(page, SIGNATURE);
			await page.goto(thread.url);
			await expect(signed(page)).toBeVisible();
			await expect(
				page.locator('[data-post]').filter({ hasText: 'A signed reply.' }).getByRole('link', {
					name: 'site'
				})
			).toHaveAttribute('href', 'https://example.com');
			// the opening post carries it too
			await expect(
				page.getByTestId('first-post').locator('strong', { hasText: 'Sig' })
			).toBeVisible();

			await setForumLayout(admin, 'classic');
			await page.goto(thread.url);
			await expect(signed(page)).toBeVisible();
			await setForumLayout(admin, 'default');

			// a long unbroken signature wraps at phone width
			await saveSignature(page, 'x'.repeat(120));
			await page.setViewportSize({ width: 375, height: 812 });
			await page.goto(thread.url);
			await expect(page.getByText('A signed reply.')).toBeVisible();
			await expect(page.getByText('x'.repeat(120)).first()).toBeVisible();
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				375
			);
		} finally {
			await setForumLayout(admin, 'default');
			await page.setViewportSize({ width: 1280, height: 720 });
			await saveSignature(page, '').catch(() => {});
		}
	});

	test('the feature off hides signatures and the field, and the text is kept', async ({
		browser
	}) => {
		const admin = await globalAdminToken();
		const carol = await apiToken(USERS.carol);
		const thread = await seedThread(carol, { title: `Off ${RUN}` });
		await seedReplies(carol, thread, ['Another signed reply.']);

		const page = await openPage(browser, 'carol');
		await loginViaUi(page, USERS.carol);
		try {
			await saveSignature(page, SIGNATURE);
			await setSignatures(admin, false);
			await page.goto(thread.url);
			await expect(page.getByText('Another signed reply.')).toBeVisible();
			await expect(page.locator('[data-post] strong', { hasText: 'Sig' })).toHaveCount(0);
			await page.goto(`/u/${encodeURIComponent(USERS.carol.username)}`);
			await page.getByRole('button', { name: t('front.edit_profile') }).click();
			await expect(page.getByLabel(t('front.bio'))).toBeVisible();
			await expect(page.getByLabel(t('front.signature'))).toHaveCount(0);
		} finally {
			await setSignatures(admin, true);
		}
		// on again: the stored text is still there
		await page.goto(`/u/${encodeURIComponent(USERS.carol.username)}`);
		await page.getByRole('button', { name: t('front.edit_profile') }).click();
		await expect(page.getByLabel(t('front.signature'))).toHaveValue(SIGNATURE);
		await saveSignature(page, '');
	});
});

test.describe('install as app', () => {
	const BACKGROUND = 'oklch(0.98 0.01 200)';

	type Theme = { light: Record<string, string> } & Record<string, unknown>;
	type Manifest = {
		name?: string;
		dir?: string;
		theme_color?: string;
		background_color?: string;
		icons?: { src: string; sizes: string; type: string }[];
	};

	/** The forum's stored name and theme. */
	async function stored(admin: string) {
		const j = await apiQuery(admin, {
			subpath: 'settings',
			exact_subpath: true,
			filter_shortnames: ['forum'],
			retrieve_json_payload: true,
			limit: 1
		});
		type Rec = {
			attributes?: { payload?: { body?: { name: { en: string; ar: string }; theme: Theme } } };
		};
		const body = (j.records as Rec[] | undefined)?.[0]?.attributes?.payload?.body;
		if (!body) throw new Error('no settings entry');
		return { name: body.name, theme: body.theme };
	}

	/** Writes the forum's `theme` back whole. */
	async function setTheme(admin: string, theme: Theme) {
		const r = await apiRequest(admin, 'update', [
			{
				resource_type: 'content',
				subpath: 'settings',
				shortname: 'forum',
				attributes: { payload: { content_type: 'json', body: { theme } } }
			}
		]);
		expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
	}

	/** The manifest Chromium reads for the page (its own errors, and the parsed JSON). */
	async function appManifest(cdp: CDPSession) {
		const r = await cdp.send('Page.getAppManifest');
		return { errors: r.errors, data: (r.data ? JSON.parse(r.data) : null) as Manifest | null };
	}

	/** The manifest the page links to, read in the page (null until there is one). */
	const linkedManifest = (page: Page) =>
		page.evaluate(async () => {
			const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
			if (!link) return null;
			try {
				return (await (await fetch(link.href)).json()) as Manifest;
			} catch {
				return null; // replaced (and revoked) while it was read
			}
		});

	const toast = (page: Page, text: string) =>
		page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

	test('an admin uploads an app icon and Chromium can install the forum', async ({ browser }) => {
		const admin = await globalAdminToken();
		const { name, theme } = await stored(admin);
		const page = await openPage(browser, 'admin');
		await loginViaUi(page, USERS.admin);
		const icon = page.locator('input[type="file"][accept=".png,.webp"]');
		try {
			await page.goto('/admin/settings');
			// checked in the browser before upload: square, at least 192, PNG or WebP
			await icon.setInputFiles({
				name: 'wide.png',
				mimeType: 'image/png',
				buffer: png(100, undefined, 50)
			});
			await expect(toast(page, t('customize.err_app_icon_size'))).toBeVisible();
			await icon.setInputFiles({ name: 'icon.jpg', mimeType: 'image/jpeg', buffer: png(512) });
			await expect(toast(page, t('customize.err_app_icon_type'))).toBeVisible();
			await icon.setInputFiles({ name: 'icon.png', mimeType: 'image/png', buffer: png(512) });
			await expect(toast(page, t('customize.uploaded'))).toBeVisible();
			await setTheme(admin, { ...theme, light: { ...theme.light, background: BACKGROUND } });

			// signed in, the manifest still names the public icon, so it does not need a session
			// (the page measures the icon at the URL it already shows, so it never reads the public one)
			const publicPayloadReads: string[] = [];
			const onRequest = (r: Request) => {
				if (r.url().includes('/public/payload/')) publicPayloadReads.push(r.url());
			};
			page.on('request', onRequest);
			await page.reload();
			await expect
				.poll(async () => (await linkedManifest(page))?.icons?.[0]?.src ?? '')
				.toContain('/public/payload/');
			page.off('request', onRequest);
			expect(publicPayloadReads).toEqual([]);

			// Chromium installs from a persistent profile (incognito always reports `in-incognito`)
			const profile = await mkdtemp(join(tmpdir(), 'montada-e2e-'));
			const member = await chromium.launchPersistentContext(profile, {
				channel: 'chromium',
				headless: true,
				baseURL: APP_URL
			});
			try {
				await pointAtE2eDmart(member);
				const visitor = member.pages()[0] ?? (await member.newPage());
				await visitor.goto('/');
				const cdp = await member.newCDPSession(visitor);
				await expect.poll(async () => (await appManifest(cdp)).data?.name).toBe(name.en);
				const { errors, data } = await appManifest(cdp);
				expect(errors).toEqual([]);
				// the light background token, as the browser paints it
				const painted = await visitor.evaluate((v) => {
					const ctx = document.createElement('canvas').getContext('2d')!;
					ctx.fillStyle = v;
					ctx.fillRect(0, 0, 1, 1);
					const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
					return `rgb(${r}, ${g}, ${b})`;
				}, BACKGROUND);
				expect(data?.theme_color).toBe(painted);
				expect(data?.background_color).toBe(painted);
				expect(data?.dir).toBe('ltr');
				expect(data?.icons?.[0]).toMatchObject({ sizes: '512x512', type: 'image/png' });
				expect(data?.icons?.[0]?.src).toContain('/public/payload/');
				const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
				expect(installabilityErrors).toEqual([]);

				// the tags Safari reads
				await expect(
					visitor.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]')
				).toHaveAttribute('content', data!.theme_color!);
				await expect(
					visitor.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]')
				).toHaveAttribute('content', /^rgb\(/);
				await expect(visitor.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
					'href',
					data!.icons![0].src
				);
				await expect(visitor.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute(
					'content',
					name.en
				);

				// the name follows the language
				await visitor.getByTestId('locale-toggle').filter({ visible: true }).first().click();
				await expect.poll(async () => (await appManifest(cdp)).data?.name).toBe(name.ar);
				expect((await appManifest(cdp)).data?.dir).toBe('rtl');
				await expect(visitor.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute(
					'content',
					name.ar
				);
			} finally {
				await member.close();
				await rm(profile, { recursive: true, force: true });
			}
		} finally {
			await setTheme(admin, theme);
			// the other tests do not use the icon: take it off, as before
			await apiRequest(admin, 'delete', [
				{ resource_type: 'media', subpath: 'settings/forum', shortname: 'app_icon', attributes: {} }
			]);
		}
	});
});

test.describe('drag reorder', () => {
	/** The row ids of `keys` on the page, in the order shown. */
	const order = (page: Page, prefix: string, keys: string[]) =>
		page.evaluate(
			([p, ks]) =>
				[...document.querySelectorAll<HTMLElement>(`li[id^="${p}-"]`)]
					.map((li) => li.id.slice(p.length + 1))
					.filter((k) => ks.includes(k)),
			[prefix, keys] as const
		);

	/** Drags row `from` onto the top half of row `to`, which puts it before. */
	async function dragAbove(page: Page, prefix: string, from: string, to: string) {
		await page
			.locator(`#${prefix}-${from}`)
			.dragTo(page.locator(`#${prefix}-${to}`), { targetPosition: { x: 40, y: 4 } });
	}

	const toasts = (page: Page) =>
		page.locator('[data-sonner-toast]').filter({ hasText: t('customize.order_saved') });

	/** Runs `act` (a drag or a click) and waits for its own "Order saved" toast. */
	async function saves(page: Page, act: () => Promise<void>) {
		await expect(toasts(page)).toHaveCount(0); // the last one is gone
		await act();
		await expect(toasts(page).first()).toBeVisible();
	}

	test('an admin drags a section above the first, and it stays that way', async ({ browser }) => {
		const admin = await globalAdminToken();
		const keys = [`sa${RUN}`, `sb${RUN}`, `sc${RUN}`];
		const page = await openPage(browser, 'admin');
		await loginViaUi(page, USERS.admin);
		try {
			await setSections(
				admin,
				keys.map((key, i) => ({ key, name: { en: `Drag section ${'ABC'[i]}` } })),
				{}
			);
			await page.goto('/admin/categories');
			await expect.poll(() => order(page, 'section', keys)).toEqual(keys);
			await saves(page, () => dragAbove(page, 'section', keys[2], keys[0]));
			await page.reload();
			await expect.poll(() => order(page, 'section', keys)).toEqual([keys[2], keys[0], keys[1]]);
			// put it back with the arrow buttons
			for (let i = 0; i < 2; i++) {
				const down = page
					.locator(`#section-${keys[2]}`)
					.getByRole('button', { name: t('customize.move_down', { name: 'Drag section C' }) });
				await saves(page, () => down.click());
			}
			await page.reload();
			await expect.poll(() => order(page, 'section', keys)).toEqual(keys);
		} finally {
			await setSections(admin, [], {});
		}
	});

	test('an admin drags a member tag above the first, and it stays that way', async ({
		browser
	}) => {
		const page = await openPage(browser, 'admin');
		await loginViaUi(page, USERS.admin);
		await page.goto('/admin/tags');
		const ids = () => order(page, 'tag', ['admin', 'mod', 'author']);
		await expect.poll(ids).toEqual(['admin', 'mod', 'author']);
		try {
			await saves(page, () => dragAbove(page, 'tag', 'mod', 'admin'));
			await page.reload();
			await expect.poll(ids).toEqual(['mod', 'admin', 'author']);
		} finally {
			// put it back with the arrow button (whatever the drag did)
			await page.reload();
			await expect.poll(async () => (await ids()).length).toBe(3);
			if ((await ids())[0] === 'mod') {
				await saves(page, () => page.locator('#tag-mod [data-reorder="down"]').click());
			}
		}
		await page.reload();
		await expect.poll(ids).toEqual(['admin', 'mod', 'author']);
	});

	test('an admin drags a category within its parent, and it stays that way', async ({
		browser
	}) => {
		const admin = await globalAdminToken();
		const keys = [`da${RUN}`, `db${RUN}`, `dc${RUN}`];
		const undo: (() => Promise<void>)[] = [];
		const page = await openPage(browser, 'admin');
		await loginViaUi(page, USERS.admin);
		try {
			for (const [i, key] of keys.entries()) {
				const folder = {
					resource_type: 'folder',
					subpath: 'c/pub',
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
				};
				const entry = content('categories', key, 'category', {
					key,
					name: { en: `Drag ${key}` },
					description: {},
					icon: 'folder',
					color: '#0369a1',
					order: 9300 + i,
					parent: null,
					post_types: ['discussion'],
					tier: 'pub'
				});
				for (const r of [folder, entry]) {
					const j = await apiRequest(admin, 'create', [r]);
					expect(j.status, JSON.stringify(j.error ?? null)).toBe('success');
				}
				undo.push(async () => {
					await deleteCategoryEntries(admin, [key]);
					await apiRequest(admin, 'delete', [
						{ resource_type: 'folder', subpath: 'c/pub', shortname: key, attributes: {} }
					]);
				});
			}
			// they sit after the default forum's, which may take them to a later page
			let at = '/admin/categories';
			await page.goto(at);
			for (let p = 2; !(await page.locator(`#category-${keys[0]}`).count()) && p < 6; p++) {
				at = `/admin/categories?page=${p}`;
				await page.goto(at);
			}
			await expect.poll(() => order(page, 'category', keys)).toEqual(keys);
			await saves(page, () => dragAbove(page, 'category', keys[2], keys[0]));
			await page.goto(at);
			await page.reload();
			await expect.poll(() => order(page, 'category', keys)).toEqual([keys[2], keys[0], keys[1]]);
			// put it back with the arrow buttons
			for (let i = 0; i < 2; i++) {
				const down = page.locator(`#category-${keys[2]} [data-reorder="down"]`);
				await saves(page, () => down.click());
			}
			await page.reload();
			await expect.poll(() => order(page, 'category', keys)).toEqual(keys);
		} finally {
			for (const f of undo) await f().catch(() => {});
		}
	});
});
