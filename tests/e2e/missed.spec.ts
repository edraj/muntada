// What you missed (round 3, feature 1), end to end, browser only: a member's visits live in this
// browser's localStorage (montada:visit:<member>). This spec's own reader follows a category of
// its own (made and removed here) and a tag of its own; Dave starts threads there and elsewhere.
// The home banner shows when the last visit is six hours back and something is new in what the
// reader follows, in every layout, and Hide keeps it away for the visit; /missed ranks both
// sections by replies + reactions, plain rows with no marks or counts; the member menu links it
// (the phone's "You" menu too), and visitors are sent to sign in. The forum's layout is put back
// to Default.
import type { Browser, Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	accountMenu,
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	ensureMember,
	expect,
	freshPublicMinute,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	seedReaction,
	seedReplies,
	seedThread,
	setForumLayout,
	t,
	tabBar,
	test,
	USERS,
	type AppContextOptions,
	type SeededThread,
	type User
} from './fixtures';

/** Makes this run's names unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
const CAT = `missed_${RUN}`;
const CAT_NAME = `Missed ${RUN}`;
const TAG = `missed${RUN}`;
const HOUR = 3_600_000;

/** This spec's reader: follows its category and tag, and is the one whose visits are kept. */
const READER: User = {
	username: 'e2e_missed',
	email: 'e2e_missed@e2e.test',
	displayname: 'Missed E2E'
};

let opened: Record<string, Page> = {};
/** Threads seeded in the spec's category (removed with it). */
const inCategory: string[] = [];
/** Replies in the spec's category ('<thread subpath>/<thread>', shortname): removed first. */
const repliesInCategory: [string, string][] = [];
/** Threads seeded in `general` (deleted when the spec ends). */
const inGeneral: string[] = [];
/** When the spec's threads started: the page's ranking test looks back to just before it. */
let seededFrom = 0;
let followedByCategory: SeededThread;
let followedByTag: SeededThread;
let popular: SeededThread;
let quiet: SeededThread;

const ok = (r: Record<string, unknown>) =>
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

async function signedIn(
	browser: Browser,
	name: string,
	opts: AppContextOptions = {}
): Promise<Page> {
	const page = await newAppPage(browser, opts);
	opened[name] = page;
	await loginViaUi(page, READER, opts.locale ?? 'en');
	return page;
}

const visitKey = `montada:visit:${READER.username}`;

/**
 * Makes the next load of `page` start a new visit whose last visit was `hoursAgo` back: the
 * stored record's seenAt is put that far back (no tab of the account has been open since), as a
 * member coming back after that long would find it.
 */
async function comeBackAfter(page: Page, hoursAgo: number): Promise<void> {
	await page.evaluate(
		([key, at]) =>
			localStorage.setItem(
				key,
				JSON.stringify({
					seenAt: at,
					visitStart: at - 3_600_000,
					lastVisit: null,
					dismissed: false
				})
			),
		[visitKey, Date.now() - hoursAgo * HOUR] as const
	);
	await page.reload();
}

/** Makes the visit on `page` one whose last visit was at `at` (the same visit goes on). */
async function lastVisitAt(page: Page, at: number): Promise<void> {
	await page.evaluate(
		([key, last]) => {
			const now = Date.now();
			localStorage.setItem(
				key,
				JSON.stringify({ seenAt: now, visitStart: now, lastVisit: last, dismissed: false })
			);
		},
		[visitKey, at] as const
	);
	await page.reload();
}

const banner = (page: Page) => page.getByTestId('missed-banner');
const followedSection = (page: Page) => page.getByTestId('missed-followed');
const popularSection = (page: Page) => page.getByTestId('missed-popular');
const rowTitles = (section: ReturnType<typeof followedSection>) =>
	section.getByTestId('missed-row').locator('a').first();

test.beforeAll(async ({ browser }, testInfo) => {
	for (const u of [READER, USERS.dave]) await ensureMember(browser, u);
	const root = await globalAdminToken();
	await setForumLayout(root, 'default');
	ok(
		await apiRequest(root, 'create', [
			{
				resource_type: 'folder',
				subpath: 'c/pub',
				shortname: CAT,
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
			content('categories', CAT, 'category', {
				key: CAT,
				name: { en: CAT_NAME },
				description: {},
				icon: 'folder',
				color: '#0369a1',
				order: 9600,
				parent: null,
				post_types: ['discussion'],
				tier: 'pub'
			})
		])
	);

	// the reader follows the category and the tag from their pages
	const page = await newAppPage(browser);
	try {
		await loginViaUi(page, READER);
		for (const at of [`/c/${CAT}`, `/tag/${TAG}`]) {
			await page.goto(at);
			const follow = page.getByTestId('follow-topic');
			await expect(follow).toHaveText(t('followtopics.follow'));
			await expect(follow).toBeEnabled();
			await follow.click();
			await expect(follow).toHaveText(t('followtopics.following'));
			await expect(follow).toBeEnabled(); // saved
		}
	} finally {
		await page.context().close();
	}

	// Dave's threads, busiest last; the reader's own thread is never "missed"
	seededFrom = Date.now() - 1000;
	const dave = await apiToken(USERS.dave);
	const reader = await apiToken(READER);
	followedByCategory = await seedThread(dave, {
		title: `Followed by category ${RUN}`,
		category: CAT
	});
	inCategory.push(followedByCategory.shortname);
	for (const r of await seedReplies(dave, followedByCategory, ['First', 'Second']))
		repliesInCategory.push([`${followedByCategory.subpath}/${followedByCategory.shortname}`, r]);
	followedByTag = await seedThread(dave, {
		title: `Followed by tag ${RUN}`,
		tags: [TAG],
		replies: ['A reply']
	});
	inGeneral.push(followedByTag.shortname);
	await seedReaction(dave, USERS.dave, followedByTag, 'like');
	await seedReaction(reader, READER, followedByTag, 'like');
	popular = await seedThread(dave, { title: `Popular elsewhere ${RUN}`, replies: ['Busy'] });
	inGeneral.push(popular.shortname);
	quiet = await seedThread(dave, { title: `Quiet elsewhere ${RUN}` });
	inGeneral.push(quiet.shortname);
	const own = await seedThread(reader, { title: `Reader's own ${RUN}`, category: CAT });
	inCategory.push(own.shortname);
	for (const r of await seedReplies(dave, own, ['On the reader’s own thread']))
		repliesInCategory.push([`${own.subpath}/${own.shortname}`, r]);

	// a visitor's check below reads /public
	await freshPublicMinute(testInfo);
});

test.afterAll(async () => {
	const root = await globalAdminToken();
	await setForumLayout(root, 'default');
	const del = (subpath: string, shortname: string) =>
		apiRequest(root, 'delete', [{ resource_type: 'content', subpath, shortname, attributes: {} }]);
	for (const shortname of inGeneral) ok(await del('c/pub/general', shortname));
	for (const [subpath, shortname] of repliesInCategory) ok(await del(subpath, shortname));
	for (const shortname of inCategory) ok(await del(`c/pub/${CAT}`, shortname));
	ok(
		await apiRequest(root, 'delete', [
			{ resource_type: 'folder', subpath: 'c/pub', shortname: CAT, attributes: {} },
			{ resource_type: 'content', subpath: 'categories', shortname: CAT, attributes: {} }
		])
	);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test('a first visit shows nothing yet; a visitor is sent to sign in', async ({ browser }) => {
	const visitor = await newAppPage(browser);
	opened.visitor = visitor;
	await visitor.goto('/missed');
	await visitor.waitForURL((u) => u.pathname === '/login');
	expect(new URL(visitor.url()).searchParams.get('next')).toBe('/missed');

	const page = await signedIn(browser, 'reader');
	await page.evaluate((key) => localStorage.removeItem(key), visitKey);
	await page.goto('/');
	await expect(page.getByTestId('thread-row').first()).toBeVisible();
	await page.waitForTimeout(1500);
	await expect(banner(page)).toHaveCount(0);
	await page.goto('/missed');
	await expect(page.getByText(t('missed.first_title'))).toBeVisible();
	await expect(followedSection(page)).toHaveCount(0);
	// the record says this visit started now, with no last visit
	const rec = await page.evaluate(
		(key) => JSON.parse(localStorage.getItem(key) ?? 'null'),
		visitKey
	);
	expect(rec.lastVisit ?? null).toBeNull();
});

test('/missed ranks both sections by replies and reactions, with plain rows', async ({
	browser
}) => {
	const page = await signedIn(browser, 'reader');
	await page.goto('/');
	await lastVisitAt(page, seededFrom);
	await page.goto('/missed');
	await expect(page.getByRole('heading', { name: t('missed.title'), exact: true })).toBeVisible();
	await expect(page.getByTestId('missed-since')).toBeVisible();

	const followed = followedSection(page);
	await expect(followed.getByRole('heading', { name: t('missed.followed_title') })).toBeVisible();
	// the tag's thread: 1 reply + 2 reactions; the category's: 2 replies; the reader's own: never
	await expect(followed.getByTestId('missed-row')).toHaveCount(2);
	await expect(followed.getByTestId('missed-row').nth(0)).toContainText(followedByTag.title);
	await expect(followed.getByTestId('missed-row').nth(1)).toContainText(followedByCategory.title);

	const pop = popularSection(page);
	await expect(pop.getByRole('heading', { name: t('missed.popular_title') })).toBeVisible();
	// what the first section shows is not repeated; the busy one first
	await expect(pop.getByTestId('missed-row')).toHaveCount(2);
	await expect(pop.getByTestId('missed-row').nth(0)).toContainText(popular.title);
	await expect(pop.getByTestId('missed-row').nth(1)).toContainText(quiet.title);
	await expect(page.getByText(`Reader's own ${RUN}`)).toHaveCount(0);

	// a digest, not an Unread list: each row is its title, category, author and time, no counts,
	// no marks, nothing to mark as read
	const row = followed.getByTestId('missed-row').first();
	await expect(row.locator('a')).toHaveCount(3);
	await expect(row.locator('time')).toHaveCount(1);
	await expect(row).not.toContainText(/\d+\s*(new|replies|reactions)/i);
	await expect(page.getByTestId('missed-page').getByRole('button')).toHaveCount(0);

	// a row opens its thread
	await rowTitles(followed).click();
	await page.waitForURL((u) => u.pathname === followedByTag.url);
});

/** The banner's text for `n` new threads. */
const bannerText = (n: number, l: 'en' | 'ar' = 'en') =>
	t('missed.banner', { count: n, n: new Intl.NumberFormat(l).format(n) }, l);

test('after six hours away the home banner counts what is new in what you follow, in every layout', async ({
	browser
}) => {
	const root = await globalAdminToken();
	const page = await signedIn(browser, 'reader');
	try {
		for (const layout of ['default', 'classic', 'saha', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(root, layout);
			await page.goto('/');
			await comeBackAfter(page, 7);
			const b = banner(page);
			await expect(b, layout).toBeVisible();
			await expect(b).toContainText(bannerText(2));
			await b.getByRole('link', { name: t('missed.banner_link') }).click();
			await page.waitForURL((u) => u.pathname === '/missed');
			await expect(
				page.getByRole('heading', { name: t('missed.title'), exact: true }),
				layout
			).toBeVisible();
			await expect(followedSection(page).getByTestId('missed-row')).toHaveCount(2);
			// opening the page put the banner away for this visit
			await page.goto('/');
			await expect(page.getByTestId('missed-banner')).toHaveCount(0);
		}
	} finally {
		await setForumLayout(root, 'default');
	}
});

test('Hide keeps the banner away for the visit, and the next visit brings it back', async ({
	browser
}) => {
	const page = await signedIn(browser, 'reader');
	await page.goto('/');
	await comeBackAfter(page, 7);
	await expect(banner(page)).toBeVisible();
	await banner(page)
		.getByRole('button', { name: t('missed.banner_dismiss') })
		.click();
	await expect(banner(page)).toHaveCount(0);
	// a reload, or another tab, is the same visit
	await page.reload();
	await expect(page.getByTestId('thread-row').first()).toBeVisible();
	await page.waitForTimeout(1500);
	await expect(banner(page)).toHaveCount(0);
	const other = await page.context().newPage();
	opened.other = other;
	await other.goto('/');
	await expect(other.getByTestId('thread-row').first()).toBeVisible();
	await other.waitForTimeout(1500);
	await expect(banner(other)).toHaveCount(0);
	// less than six hours away: no banner
	await comeBackAfter(page, 2);
	await expect(page.getByTestId('thread-row').first()).toBeVisible();
	await page.waitForTimeout(1500);
	await expect(banner(page)).toHaveCount(0);
	// a visit after six hours away: back
	await comeBackAfter(page, 8);
	await expect(banner(page)).toBeVisible();
});

test('the member menu links What you missed, the phone’s “You” menu too', async ({ browser }) => {
	const page = await signedIn(browser, 'reader');
	await page.goto('/');
	await accountMenu(page).click();
	await page.getByRole('menuitem', { name: t('missed.menu') }).click();
	await page.waitForURL((u) => u.pathname === '/missed');

	const phone = await signedIn(browser, 'phone', { viewport: { width: 390, height: 844 } });
	await phone.goto('/');
	await tabBar(phone)
		.getByRole('button', { name: t('shell.you'), exact: true })
		.click();
	await phone.getByRole('menuitem', { name: t('missed.menu') }).click();
	await phone.waitForURL((u) => u.pathname === '/missed');
	await expect(phone.getByRole('heading', { name: t('missed.title'), exact: true })).toBeVisible();
});

test('in Arabic and dark, in Halqa: the banner and the page read right to left', async ({
	browser
}) => {
	const root = await globalAdminToken();
	await setForumLayout(root, 'halqa');
	try {
		const page = await signedIn(browser, 'ar', { locale: 'ar', colorScheme: 'dark' });
		await page.goto('/');
		await comeBackAfter(page, 30);
		await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
		const b = banner(page);
		await expect(b).toBeVisible();
		await expect(b).toContainText(bannerText(2, 'ar'));
		await b.getByRole('link', { name: t('missed.banner_link', {}, 'ar') }).click();
		await page.waitForURL((u) => u.pathname === '/missed');
		await expect(
			page.getByRole('heading', { name: t('missed.title', {}, 'ar'), exact: true })
		).toBeVisible();
		await expect(
			followedSection(page).getByRole('heading', { name: t('missed.followed_title', {}, 'ar') })
		).toBeVisible();
		await expect(followedSection(page).getByTestId('missed-row')).toHaveCount(2);
	} finally {
		await setForumLayout(root, 'default');
	}
});
