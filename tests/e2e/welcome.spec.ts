// The welcome checklist (round 3), end to end, without plugins. Members of this run's own (made
// now, so under 30 days old) see "Getting started" on the home page: with Rules written (this
// spec sets them, then none again), four steps, each linking to where it is done and checked as
// the member does it (opens the rules, follows a category, writes a bio, posts), "N of 4 done"
// counting them (back on the home page by a reload or inside the app); once all are done the card
// is gone for good. A member who just signed up finds it where sign-up lands. Another member hides
// it for good.
// Every layout draws it: Default, Classic and Halqa above the home list, Saha and Jawab at the top
// of their side column from 1100px and above the list below that; Arabic reads right to left.
// Where the forum offers phone notifications (Montada's key route, mocked here), they are an
// optional step the progress leaves out. The forum's layout is put back to Default.
import type { Browser, Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	apiRequest,
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	registerViaUi,
	seedThread,
	setForumLayout,
	t,
	test,
	type Json,
	type User
} from './fixtures';

/** This run's own members (the e2e dmart outlives a single run). */
const RUN = Date.now().toString(36);
const member = (name: string): User => ({
	username: `e2e_${name}_${RUN}`,
	email: `e2e_${name}_${RUN}@e2e.test`,
	displayname: `${name} ${RUN}`
});
const NEWBIE = member('newbie');
const HIDER = member('hider');
const LOOKER = member('looker');

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};

test.describe.configure({ mode: 'serial' });

const ok = (r: Json) => expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

/** Stores both forum pages and their flags through the API, as Admin › Settings › Pages does. */
async function setPages(root: string, pages: { rules: string; about: string }): Promise<void> {
	const rec = (type: 'create' | 'update') =>
		apiRequest(root, type, [
			{
				resource_type: 'content',
				subpath: 'settings',
				shortname: 'pages',
				attributes: {
					is_active: true,
					payload: { content_type: 'json', schema_shortname: 'forum_pages', body: pages }
				}
			}
		]);
	if ((await rec('update')).status !== 'success') ok(await rec('create'));
	ok(
		await apiRequest(root, 'update', [
			{
				resource_type: 'content',
				subpath: 'settings',
				shortname: 'forum',
				attributes: {
					payload: {
						content_type: 'json',
						body: { pages: { rules: !!pages.rules.trim(), about: !!pages.about.trim() } }
					}
				}
			}
		])
	);
}

test.beforeAll(async ({ browser }) => {
	for (const u of [NEWBIE, HIDER, LOOKER]) await ensureMember(browser, u);
	await setPages(await globalAdminToken(), { rules: `## Be kind\n\nNo spam, ${RUN}.`, about: '' });
});

test.afterAll(async () => {
	const root = await globalAdminToken();
	await setPages(root, { rules: '', about: '' });
	await setForumLayout(root, 'default');
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

async function signedIn(
	browser: Browser,
	user: User,
	o: Parameters<typeof newAppPage>[1] = {}
): Promise<Page> {
	const page = await newAppPage(browser, o);
	opened[user.username] = page;
	await loginViaUi(page, user, o.locale);
	return page;
}

const card = (page: Page) => page.getByTestId('welcome-checklist');
const step = (page: Page, key: string) => card(page).getByTestId(`welcome-step-${key}`);
const progress = (page: Page, done: number, total: number) =>
	expect(card(page).getByTestId('welcome-progress')).toHaveText(
		t('welcome.progress', { done: String(done), total: String(total) })
	);

async function home(page: Page): Promise<void> {
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** Back to the home page inside the app (Default's rail), as a member does: no page load. */
async function homeInApp(page: Page): Promise<void> {
	await page
		.getByTestId('rail')
		.getByRole('link', { name: t('shell.list_latest'), exact: true })
		.click();
	await page.waitForURL((u) => u.pathname === '/');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

test('a new member’s steps are checked as they do them; once all are done the card is gone for good', async ({
	browser
}) => {
	const page = await signedIn(browser, NEWBIE);
	await home(page);
	// Default: above the home list, in the main column
	await expect(page.locator('main').getByTestId('welcome-checklist')).toBeVisible();
	await expect(card(page).getByRole('heading', { name: t('welcome.title') })).toBeVisible();
	await progress(page, 0, 4);
	await expect(card(page).getByRole('listitem')).toHaveCount(4);
	for (const [key, href] of [
		['profile', `/u/${NEWBIE.username}`],
		['rules', '/rules'],
		['follow', '/categories'],
		['post', '/new']
	]) {
		await expect(step(page, key)).toHaveAttribute('href', href);
		await expect(step(page, key)).toHaveAttribute('data-done', 'false');
	}
	await expect(step(page, 'profile')).toContainText(t('welcome.step_profile'));
	// no phone notifications without Montada's push plugin
	await expect(step(page, 'push')).toHaveCount(0);

	// reading the rules
	await step(page, 'rules').click();
	await page.waitForURL((u) => u.pathname === '/rules');
	await expect(page.getByTestId('forum-page-rules')).toBeVisible();
	await home(page);
	await expect(step(page, 'rules')).toHaveAttribute('data-done', 'true');
	await progress(page, 1, 4);

	// following a category, from its page
	await page.goto('/c/general');
	await page.getByTestId('follow-topic').click();
	await expect(page.getByTestId('follow-topic')).toHaveText(t('followtopics.following'));
	await homeInApp(page);
	await expect(step(page, 'follow')).toHaveAttribute('data-done', 'true');
	await progress(page, 2, 4);

	// a bio, from the profile the step links to
	await step(page, 'profile').click();
	await page.waitForURL((u) => u.pathname === `/u/${NEWBIE.username}`);
	await page.getByRole('button', { name: t('front.edit_profile') }).click();
	await page.getByLabel(t('front.bio')).fill(`Hello from ${RUN}.`);
	await page.getByRole('button', { name: t('common.save'), exact: true }).click();
	await expect(
		page.locator('[data-sonner-toast]').filter({ hasText: t('front.profile_saved') })
	).toBeVisible();
	await homeInApp(page);
	await expect(step(page, 'profile')).toHaveAttribute('data-done', 'true');
	await progress(page, 3, 4);

	// a first post: the card goes, and stays gone
	await seedThread(await apiToken(NEWBIE), { title: `First steps ${RUN}`, body: 'Hello all.' });
	await home(page);
	await expect(page.getByRole('link', { name: `First steps ${RUN}` }).first()).toBeVisible();
	await expect(card(page)).toHaveCount(0);
	expect(
		JSON.parse(
			(await page.evaluate((k) => localStorage.getItem(k), `montada.welcome.${NEWBIE.username}`)) ??
				'{}'
		)
	).toMatchObject({ rules: true, posted: true, done: true });
	await page.reload();
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(card(page)).toHaveCount(0);
});

test('a member who just signed up finds the card where sign-up lands', async ({ browser }) => {
	const page = await newAppPage(browser);
	const joiner = member('joiner');
	opened.joiner = page;
	await registerViaUi(page, joiner);
	expect(new URL(page.url()).pathname).toBe('/');
	await expect(page.locator('main').getByTestId('welcome-checklist')).toBeVisible();
	await progress(page, 0, 4);
	await expect(step(page, 'profile')).toHaveAttribute('href', `/u/${joiner.username}`);
});

test('Hide puts the card away for good', async ({ browser }) => {
	const page = await signedIn(browser, HIDER);
	await home(page);
	await expect(card(page)).toBeVisible();
	await card(page)
		.getByRole('button', { name: t('welcome.hide_label'), exact: true })
		.click();
	await expect(card(page)).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(card(page)).toHaveCount(0);
});

test('every layout draws it in its place; Arabic reads right to left', async ({ browser }) => {
	const root = await globalAdminToken();
	const page = await signedIn(browser, LOOKER);
	const where: [LayoutKey, string | null][] = [
		['classic', null],
		['saha', 'saha-side'],
		['jawab', 'jawab-side'],
		['halqa', null]
	];
	try {
		for (const [layout, side] of where) {
			await setForumLayout(root, layout);
			await page.goto('/');
			await expect(card(page), layout).toBeVisible();
			if (side) await expect(page.getByTestId(side).getByTestId('welcome-checklist')).toBeVisible();
			else await expect(page.locator('main').getByTestId('welcome-checklist')).toBeVisible();
			await progress(page, 0, 4);
		}

		// Saha below 1100px: the side column drops under the list, so the card sits above it
		await setForumLayout(root, 'saha');
		await page.setViewportSize({ width: 800, height: 900 });
		await page.goto('/');
		await expect(page.locator('main').getByTestId('welcome-checklist')).toBeVisible();
		await expect(page.getByTestId('saha-side').getByTestId('welcome-checklist')).toHaveCount(0);
		const cardBox = await card(page).boundingBox();
		const sideBox = await page.getByTestId('saha-side').boundingBox();
		expect(cardBox!.y).toBeLessThan(sideBox!.y);
	} finally {
		await setForumLayout(root, 'default');
	}

	// Arabic: the card reads right to left (its title at the right of its Hide button)
	const ar = await signedIn(browser, LOOKER, { locale: 'ar' });
	await ar.goto('/');
	await expect(card(ar).getByRole('heading', { name: t('welcome.title', {}, 'ar') })).toBeVisible();
	await expect(card(ar).getByTestId('welcome-progress')).toHaveText(
		t('welcome.progress', { done: '0', total: '4' }, 'ar')
	);
	const title = await card(ar).getByRole('heading').boundingBox();
	const hide = await card(ar)
		.getByRole('button', { name: t('welcome.hide_label', {}, 'ar') })
		.boundingBox();
	expect(title!.x).toBeGreaterThan(hide!.x);
});

test('where the forum offers phone notifications, they are an optional step', async ({
	browser
}) => {
	const page = await newAppPage(browser);
	opened.looker = page;
	// Montada's key route, as montada_api answers it while montada_push runs
	await page.context().route('**/montada_api/push-key', (route) =>
		route.fulfill({
			json: { status: 'success', attributes: { public_key: `B${'A'.repeat(86)}` } }
		})
	);
	await loginViaUi(page, LOOKER);
	await home(page);
	await expect(step(page, 'push')).toHaveAttribute('href', '/notifications');
	await expect(step(page, 'push')).toHaveAttribute('data-done', 'false');
	await expect(step(page, 'push')).toContainText(t('welcome.optional'));
	await expect(card(page).getByRole('listitem')).toHaveCount(5);
	// left out of the progress
	await progress(page, 0, 4);
});
