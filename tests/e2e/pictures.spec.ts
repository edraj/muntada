// The picture viewer (round 2 §2), end to end, on a thread whose opening post has three pictures
// (same-origin addresses this spec serves, each its own color; the third larger than any screen)
// and a fourth inside a link: the
// viewer opened by a click, by Enter and by Space; Next, Previous and the arrow keys stepping
// round the ends; the focus kept inside; Escape, Close and a click on the dark space closing it
// with the focus back on the picture; the linked picture staying a link; the large picture fit
// inside the screen, on a phone too. Once in Default (English), once in a Saha category (Arabic:
// the arrows swap, Next sits on the left, a swipe steps). The spec makes its own two forums and removes them when done; the forum's own layout is
// never changed, so it runs anywhere after setup.
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import {
	apiQuery,
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	deleteCategoryEntries,
	ensureMember,
	expect,
	globalAdminToken,
	png,
	pointAtE2eDmart,
	seedThread,
	setCategoryLayout,
	t,
	test,
	USERS,
	type SeededThread
} from './fixtures';

/** Makes this run's names unique (the e2e dmart outlives a single run). */
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** This spec's forums: one in the forum's layout (Default), one with Saha as its own. */
const PLAIN = { key: `pv_plain_${RUN}`, name: `Pictures ${RUN}` };
const SAHA = { key: `pv_saha_${RUN}`, name: `Pictures in Saha ${RUN}` };

const COLORS: [number, number, number][] = [
	[3, 105, 161],
	[190, 18, 60],
	[21, 128, 61],
	[202, 138, 4]
];
/** Each picture's size: the first two small (shown at their own size), the third 1600×1200. */
const SIZES: [number, number][] = [
	[64, 48],
	[64, 48],
	[1600, 1200],
	[64, 48]
];
const ALTS = ['First picture', 'Second picture', 'Third picture'];
const LINKED = 'Linked picture';
const ELSEWHERE = 'https://example.com/elsewhere';

/** The address of picture `n` (1-based); the pages' routes serve it. */
const pictureUrl = (n: number) => `/pictures-e2e-${RUN}-${n}.png`;

/** The opening post: pictures 1 and 2 in one paragraph, 3 in its own, 4 inside a link. */
const BODY = [
	'Three pictures of the trip, and one that links elsewhere.',
	'',
	`![${ALTS[0]}](${pictureUrl(1)}) ![${ALTS[1]}](${pictureUrl(2)})`,
	'',
	'Between the pictures.',
	'',
	`![${ALTS[2]}](${pictureUrl(3)})`,
	'',
	`[![${LINKED}](${pictureUrl(4)})](${ELSEWHERE})`
].join('\n');

/** Picture `n`'s PNG, made once. */
const made = new Map<number, Buffer>();
function pictureBytes(n: number): Buffer {
	let b = made.get(n);
	if (!b) {
		const [w, h] = SIZES[n - 1];
		b = png(w, COLORS[n - 1], h);
		made.set(n, b);
	}
	return b;
}

let admin = '';
const threads: SeededThread[] = [];

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};
/** Uncaught exceptions of the running test's pages: a test passes only without any. */
let crashes: string[] = [];

/** An anonymous page in `locale`, serving this spec's pictures and a stand-in for the link. */
async function visitor(
	browser: Browser,
	name: string,
	locale: 'en' | 'ar',
	opts: { hasTouch?: boolean; viewport?: { width: number; height: number } } = {}
): Promise<Page> {
	const context: BrowserContext = await browser.newContext({
		locale: locale === 'ar' ? 'ar' : 'en-US',
		viewport: opts.viewport ?? { width: 1280, height: 800 },
		hasTouch: opts.hasTouch ?? false
	});
	await pointAtE2eDmart(context, locale);
	await context.route('**/pictures-e2e-*.png', (r) => {
		const n = Number(/-(\d)\.png$/.exec(new URL(r.request().url()).pathname)?.[1] ?? 1);
		return r.fulfill({ body: pictureBytes(n), contentType: 'image/png' });
	});
	await context.route('https://example.com/**', (r) =>
		r.fulfill({ body: '<!doctype html><title>Elsewhere</title>', contentType: 'text/html' })
	);
	const page = await context.newPage();
	page.on('pageerror', (e) => crashes.push(`${name}: ${e.message}`));
	opened[name] = page;
	return page;
}

/** A public forum: its folder and its `/categories` entry. */
async function makeForum(c: { key: string; name: string }, order: number): Promise<void> {
	const folder = await apiRequest(admin, 'create', [
		{
			resource_type: 'folder',
			subpath: 'c/pub',
			shortname: c.key,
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
		}
	]);
	expect(folder.status, JSON.stringify(folder.error ?? null)).toBe('success');
	const entry = await apiRequest(admin, 'create', [
		content('categories', c.key, 'category', {
			key: c.key,
			name: { en: c.name, ar: c.name },
			description: { en: `${c.name}: pictures.` },
			icon: 'folder',
			color: '#0369a1',
			order,
			parent: null,
			post_types: ['discussion'],
			tier: 'pub'
		})
	]);
	expect(entry.status, JSON.stringify(entry.error ?? null)).toBe('success');
}

/** Removes every forum this spec made (this run's and any an aborted run left) and its threads. */
async function removeForums(): Promise<void> {
	for (const th of threads.splice(0)) {
		await apiRequest(admin, 'delete', [
			{ resource_type: 'content', subpath: th.subpath, shortname: th.shortname, attributes: {} }
		]);
	}
	const j = await apiQuery(admin, { subpath: 'categories', exact_subpath: true, limit: 200 });
	const keys = ((j.records as { shortname: string }[] | undefined) ?? [])
		.map((r) => r.shortname)
		.filter((k) => k.startsWith('pv_'));
	await deleteCategoryEntries(admin, keys);
	for (const key of keys) {
		await apiRequest(admin, 'delete', [
			{ resource_type: 'folder', subpath: 'c/pub', shortname: key, attributes: {} }
		]);
	}
}

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, USERS.dave);
	admin = await globalAdminToken();
	await removeForums();
	await makeForum(PLAIN, 9300);
	await makeForum(SAHA, 9310);
	await setCategoryLayout(admin, SAHA.key, 'saha');
	const dave = await apiToken(USERS.dave);
	threads.push(
		await seedThread(dave, { title: `Trip pictures ${RUN}`, body: BODY, category: PLAIN.key }),
		await seedThread(dave, { title: `Saha pictures ${RUN}`, body: BODY, category: SAHA.key })
	);
});

test.afterAll(async () => {
	await removeForums();
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	const seen = crashes;
	opened = {};
	crashes = [];
	expect(seen, 'uncaught exceptions in the pages').toEqual([]);
});

/* ------------------------------------------------------------------ helpers */

const post = (page: Page) => page.getByTestId('first-post');
/** Picture `n` (1-based) of the opening post, by the name its alt text gives it. */
const picture = (page: Page, n: number) =>
	post(page).getByRole('button', { name: ALTS[n - 1], exact: true });
const viewerOf = (page: Page, l: 'en' | 'ar' = 'en') =>
	page.getByRole('dialog', { name: t('pictures.viewer', {}, l) });

/** The viewer shows picture `n` of 3: its counter, caption, picture and "Open original". */
async function expectShown(viewer: Locator, n: number, l: 'en' | 'ar' = 'en'): Promise<void> {
	await expect(viewer.getByTestId('picture-count')).toHaveText(`${n} / 3`);
	await expect(viewer.getByTestId('picture-caption')).toHaveText(ALTS[n - 1]);
	const img = viewer.getByRole('img', { name: ALTS[n - 1], exact: true });
	await expect(img).toHaveAttribute('src', new RegExp(`${pictureUrl(n).replace(/\./g, '\\.')}$`));
	await expect
		.poll(() => img.evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : -1)))
		.toBe(SIZES[n - 1][0]);
	await expect(viewer.getByRole('link', { name: t('pictures.original', {}, l) })).toHaveAttribute(
		'href',
		new RegExp(`${pictureUrl(n).replace(/\./g, '\\.')}$`)
	);
}

/**
 * The viewer's picture lies inside the screen, between the top row and the caption, its
 * proportions kept; a picture larger than that space fills it in one direction.
 */
async function expectFits(page: Page, viewer: Locator, n: number, l: 'en' | 'ar' = 'en') {
	const img = viewer.getByRole('img', { name: ALTS[n - 1], exact: true });
	const [w, h] = SIZES[n - 1];
	const screen = page.viewportSize()!;
	const close = await viewer.getByRole('button', { name: t('common.close', {}, l) }).boundingBox();
	const caption = await viewer.getByTestId('picture-caption').boundingBox();
	const box = (await img.boundingBox())!;
	const what = `picture ${n} at ${screen.width}×${screen.height}`;
	expect(box.x, what).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width, what).toBeLessThanOrEqual(screen.width);
	expect(box.y, what).toBeGreaterThanOrEqual(close!.y + close!.height);
	expect(box.y + box.height, what).toBeLessThanOrEqual(caption!.y + 0.5);
	expect(caption!.y + caption!.height, what).toBeLessThanOrEqual(screen.height);
	expect(Math.abs(box.width / box.height - w / h), `${what}: proportions`).toBeLessThan(0.02);
	if (w > screen.width || h > screen.height) {
		// fit: as wide as the space, or as tall
		const stage = (await img.locator('..').boundingBox())!;
		expect(
			Math.max(box.width / stage.width, box.height / stage.height),
			`${what}: fills the space in one direction`
		).toBeGreaterThan(0.85);
	} else {
		expect([Math.round(box.width), Math.round(box.height)], `${what}: own size`).toEqual([w, h]);
	}
}

/** Whether the focus is inside the open viewer. */
const focusInViewer = (page: Page) =>
	page.evaluate(() => !!document.activeElement?.closest('[data-testid="picture-viewer"]'));

/* ------------------------------------------------------------------ the tests */

test('Default: a click, Enter and Space open the viewer; it steps round the ends and gives the focus back', async ({
	browser
}) => {
	const page = await visitor(browser, 'visitor', 'en');
	const thread = threads[0];
	await page.goto(thread.url);
	await expect(post(page)).toContainText('Between the pictures.');

	// the three pictures are buttons; the linked one stays its link
	await expect(post(page).locator('.md img[data-picture]')).toHaveCount(3);
	for (const n of [1, 2, 3]) await expect(picture(page, n)).toBeVisible();
	const linked = post(page).getByRole('link', { name: LINKED, exact: true });
	await expect(linked).toHaveAttribute('href', ELSEWHERE);
	await expect(linked.locator('img')).not.toHaveAttribute('role', 'button');

	// a click opens the viewer on that picture, focused, with the page's address unchanged
	const viewer = viewerOf(page);
	await picture(page, 2).click();
	await expect(viewer).toBeVisible();
	await expectShown(viewer, 2);
	await expect.poll(() => focusInViewer(page)).toBe(true);

	// Next and Previous, round the ends
	const next = viewer.getByRole('button', { name: t('pictures.next'), exact: true });
	const previous = viewer.getByRole('button', { name: t('pictures.previous'), exact: true });
	await expectFits(page, viewer, 2);
	await next.click();
	await expectShown(viewer, 3);
	await expectFits(page, viewer, 3);
	await next.click();
	await expectShown(viewer, 1);
	await previous.click();
	await expectShown(viewer, 3);
	// in English → is next, ← previous
	await page.keyboard.press('ArrowRight');
	await expectShown(viewer, 1);
	await page.keyboard.press('ArrowLeft');
	await expectShown(viewer, 3);
	await page.keyboard.press('ArrowLeft');
	await expectShown(viewer, 2);
	// next sits at the end of the line: on the right in English
	const [prevBox, nextBox] = [await previous.boundingBox(), await next.boundingBox()];
	expect(nextBox!.x).toBeGreaterThan(prevBox!.x);

	// Tab keeps the focus inside the viewer
	for (let i = 0; i < 6; i++) {
		await page.keyboard.press('Tab');
		expect(await focusInViewer(page), `Tab ${i + 1} stays in the viewer`).toBe(true);
	}

	// Escape closes it: the focus is back on the picture that opened it, the page stays
	await page.keyboard.press('Escape');
	await expect(viewer).toBeHidden();
	await expect(picture(page, 2)).toBeFocused();
	expect(new URL(page.url()).pathname).toBe(thread.url);

	// the keyboard: Shift+Tab reaches the first picture, Enter opens it, Close closes
	await page.keyboard.press('Shift+Tab');
	await expect(picture(page, 1)).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(viewer).toBeVisible();
	await expectShown(viewer, 1);
	await viewer.getByRole('button', { name: t('common.close'), exact: true }).click();
	await expect(viewer).toBeHidden();
	await expect(picture(page, 1)).toBeFocused();

	// Space opens it too (and its key-up there presses nothing); a click on the dark space closes
	await page.keyboard.press(' ');
	await expect(viewer).toBeVisible();
	await expectShown(viewer, 1);
	await page.mouse.click(300, 250);
	await expect(viewer).toBeHidden();
	await expect(picture(page, 1)).toBeFocused();
	expect(new URL(page.url()).pathname).toBe(thread.url);

	// the linked picture opens its link (a new tab), not the viewer
	const opening = page.context().waitForEvent('page');
	await linked.click();
	const tab = await opening;
	await expect.poll(() => tab.url()).toBe(ELSEWHERE);
	await tab.close();
	await expect(viewer).toBeHidden();
});

test('Arabic in a Saha category: the arrows swap, Next sits on the left, a swipe steps, Escape gives the focus back', async ({
	browser
}) => {
	const page = await visitor(browser, 'visitor-ar', 'ar', { hasTouch: true });
	const thread = threads[1];
	await page.goto(thread.url);
	await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
	// Saha's thread view (its right column), not Default's
	await expect(page.getByTestId('saha-thread-side')).toBeVisible();
	await expect(post(page).locator('.md img[data-picture]')).toHaveCount(3);

	// the keyboard opens it
	await picture(page, 1).focus();
	await page.keyboard.press('Enter');
	const viewer = viewerOf(page, 'ar');
	await expect(viewer).toBeVisible();
	await expectShown(viewer, 1, 'ar');

	// in Arabic ← is next and → previous, round the ends
	await page.keyboard.press('ArrowLeft');
	await expectShown(viewer, 2, 'ar');
	await page.keyboard.press('ArrowRight');
	await expectShown(viewer, 1, 'ar');
	await page.keyboard.press('ArrowRight');
	await expectShown(viewer, 3, 'ar');

	// Next sits at the end of the line: on the left in Arabic
	const next = viewer.getByRole('button', { name: t('pictures.next', {}, 'ar'), exact: true });
	const previous = viewer.getByRole('button', {
		name: t('pictures.previous', {}, 'ar'),
		exact: true
	});
	const [prevBox, nextBox] = [await previous.boundingBox(), await next.boundingBox()];
	expect(nextBox!.x).toBeLessThan(prevBox!.x);
	await next.click();
	await expectShown(viewer, 1, 'ar');
	await previous.click();
	await expectShown(viewer, 3, 'ar');

	// a swipe toward the start of the line (rightward in Arabic) brings the next picture
	const swipe = (dx: number) =>
		viewer.locator('img').evaluate((img, dx) => {
			const stage = img.parentElement!;
			const at = (x: number) =>
				new Touch({ identifier: 1, target: stage, clientX: x, clientY: 400 });
			stage.dispatchEvent(
				new TouchEvent('touchstart', {
					touches: [at(600)],
					changedTouches: [at(600)],
					bubbles: true
				})
			);
			stage.dispatchEvent(
				new TouchEvent('touchend', { touches: [], changedTouches: [at(600 + dx)], bubbles: true })
			);
		}, dx);
	await swipe(120);
	await expectShown(viewer, 1, 'ar');
	await swipe(-120);
	await expectShown(viewer, 3, 'ar');
	// a short move is no swipe
	await swipe(10);
	await expectShown(viewer, 3, 'ar');

	// Escape closes it, the focus back on the picture that opened it
	await page.keyboard.press('Escape');
	await expect(viewer).toBeHidden();
	await expect(picture(page, 1)).toBeFocused();
	expect(new URL(page.url()).pathname).toBe(thread.url);
});

test('a picture larger than the screen fits inside it, on a phone too', async ({ browser }) => {
	const page = await visitor(browser, 'visitor-phone', 'en', {
		viewport: { width: 390, height: 844 },
		hasTouch: true
	});
	await page.goto(threads[0].url);
	await picture(page, 3).click();
	const viewer = viewerOf(page);
	await expect(viewer).toBeVisible();
	await expectShown(viewer, 3);
	await expectFits(page, viewer, 3);
	// a swipe toward the start of the line (leftward in English) brings the next picture
	await viewer.locator('img').evaluate((img) => {
		const stage = img.parentElement!;
		const at = (x: number) => new Touch({ identifier: 1, target: stage, clientX: x, clientY: 400 });
		stage.dispatchEvent(
			new TouchEvent('touchstart', { touches: [at(300)], changedTouches: [at(300)], bubbles: true })
		);
		stage.dispatchEvent(
			new TouchEvent('touchend', { touches: [], changedTouches: [at(180)], bubbles: true })
		);
	});
	await expectShown(viewer, 1);
	await expectFits(page, viewer, 1);
	await viewer.getByRole('button', { name: t('common.close'), exact: true }).click();
	await expect(viewer).toBeHidden();
	await expect(picture(page, 3)).toBeFocused();
});
