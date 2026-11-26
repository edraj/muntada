// The activity calendar on profiles (round 3, feature 3), end to end: a member of this run's own
// posts a thread and two replies; a visitor opening their profile sees a year of days with today
// holding the 3 posts (each day a named grid cell, a legend naming each shade's counts, the totals
// and streaks), moves through the days with the keyboard, and sees the same calendar in every
// layout; in Arabic the weeks start on Saturday and run right to left; on a phone the grid
// scrolls inside its card and starts at today (in either direction); with dmart's counts stubbed, the shades and the
// longest and current streaks over a year; and a member who deleted their account has no
// calendar. This project needs only the installed forum (setup); it puts the Default layout back.
import type { Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	DMART_URL,
	apiRequest,
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	freshPublicMinute,
	globalAdminToken,
	newAppPage,
	seedThread,
	setForumLayout,
	t,
	test,
	type User
} from './fixtures';

/** Makes this run's names unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
/** This run's member: their posts are exactly the 3 this spec makes. */
const ACTIVE: User = {
	username: `e2e_active_${RUN}`,
	email: `e2e_active_${RUN}@e2e.test`,
	displayname: `Active ${RUN}`
};
/** This run's member who deletes their account. */
const LEAVER: User = {
	username: `e2e_act_leaver_${RUN}`,
	email: `e2e_act_leaver_${RUN}@e2e.test`,
	displayname: `Activity leaver ${RUN}`
};

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};

test.beforeAll(async ({ browser }, testInfo) => {
	await ensureMember(browser, ACTIVE);
	await seedThread(await apiToken(ACTIVE), {
		title: `Busy day ${RUN}`,
		replies: ['A first word.', 'And a second.']
	});

	// LEAVER: a thread, then the account deleted as "Delete my account" does it (deleteAccount.ts):
	// the profile wiped and marked inactive, then dmart's own delete
	await ensureMember(browser, LEAVER);
	const leaver = await apiToken(LEAVER);
	await seedThread(leaver, { title: `Leaving ${RUN}` });
	const wiped = await apiRequest(leaver, 'update', [
		{
			resource_type: 'content',
			subpath: `profiles/${LEAVER.username}`,
			shortname: 'profile',
			attributes: {
				is_active: false,
				payload: {
					content_type: 'json',
					body: {
						displayname: t('yourdata.deleted_name'),
						bio: '',
						signature: '',
						locale: null,
						show_online: false
					}
				}
			}
		}
	]);
	expect(wiped.status, JSON.stringify(wiped.error ?? null)).toBe('success');
	const gone = await fetch(`${DMART_URL}/user/delete`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${leaver}` },
		body: '{}'
	});
	expect(gone.ok, await gone.text()).toBe(true);

	// its visitors' pages (a profile in every layout) read from /public: on a minute of their own
	// after the spec before it (playwright.config.ts ROUND3_PROJECTS)
	if (!process.env.E2E_ROUND3_ALONE) await freshPublicMinute(testInfo);
});

test.afterAll(async () => {
	await setForumLayout(await globalAdminToken(), 'default');
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

const DAY_MS = 86_400_000;
/** Today's day number (days since 1970-01-01), by the browser's (and dmart's) local date. */
const todayNumber = () => {
	const d = new Date();
	return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
};
const keyOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** How the page writes a day (a day number) in a cell's name: "March 12, 2026". */
async function dateIn(page: Page, day: number, ar = false): Promise<string> {
	return page.evaluate(
		([day, ar]) => {
			const u = new Date(day * 86_400_000);
			return new Intl.DateTimeFormat(ar ? 'ar-u-nu-latn' : 'en', {
				day: 'numeric',
				month: 'long',
				year: 'numeric'
			}).format(new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate()));
		},
		[day, ar] as const
	);
}

const dayLabel = async (page: Page, count: number, day: number, ar = false) =>
	t(
		'activity.day',
		{ count, n: String(count), date: await dateIn(page, day, ar) },
		ar ? 'ar' : 'en'
	);

const days = (n: number, l: 'en' | 'ar' = 'en') =>
	t('activity.days', { count: n, n: String(n) }, l);

test('a visitor sees the member’s year: today’s posts, the totals and streaks, a legend', async ({
	browser
}) => {
	const page = await newAppPage(browser);
	opened.visitor = page;
	await page.goto(`/u/${ACTIVE.username}`);
	const cal = page.getByTestId('activity-calendar');
	await expect(cal.getByRole('heading', { name: t('activity.title') })).toBeVisible();
	await expect(cal.getByTestId('activity-total')).toHaveText('3');
	await expect(cal.getByTestId('activity-longest')).toHaveText(days(1));
	await expect(cal.getByTestId('activity-current')).toHaveText(days(1));

	// a year of days, each a named cell; today holds the 3 posts, darkest, and is the tab stop
	const grid = cal.getByRole('grid', { name: t('activity.grid') });
	const cells = grid.getByRole('gridcell');
	expect(await cells.count()).toBeGreaterThanOrEqual(365);
	expect(await cells.count()).toBeLessThanOrEqual(371);
	const today = todayNumber();
	const todayCell = grid.getByRole('gridcell', { name: await dayLabel(page, 3, today) });
	await expect(todayCell).toHaveAttribute('tabindex', '0');
	await expect(todayCell).toHaveAttribute('data-level', '3');
	await expect(grid.locator('[tabindex="0"]')).toHaveCount(1);
	await expect(cal.getByTestId('activity-day')).toHaveText(await dayLabel(page, 3, today));

	// the legend names each shade's counts (the busiest day had 3: one count per shade)
	const legend = cal.getByRole('list', { name: t('activity.legend') }).getByRole('listitem');
	await expect(legend).toHaveText([
		t('activity.level_none'),
		t('activity.level_one', { count: 1, n: '1' }),
		t('activity.level_one', { count: 2, n: '2' }),
		t('activity.level_one', { count: 3, n: '3' }),
		t('activity.level_from', { n: '4' })
	]);

	// the keyboard: a week back (left, left to right), a day up, back to today with End
	await todayCell.focus();
	await page.keyboard.press('ArrowLeft');
	const weekAgo = await dayLabel(page, 0, today - 7);
	await expect(page.locator(':focus')).toHaveAccessibleName(weekAgo);
	await expect(cal.getByTestId('activity-day')).toHaveText(weekAgo);
	await page.keyboard.press('ArrowUp');
	await expect(page.locator(':focus')).toHaveAccessibleName(await dayLabel(page, 0, today - 8));
	await page.keyboard.press('End');
	await expect(page.locator(':focus')).toHaveAccessibleName(await dayLabel(page, 3, today));
	// still one tab stop, where the reader left it
	await page.keyboard.press('Home');
	await expect(grid.locator('[tabindex="0"]')).toHaveCount(1);
	await expect(grid.locator('[tabindex="0"]')).toBeFocused();
});

test('shades and streaks over a year (dmart’s counts stubbed)', async ({ browser }) => {
	const page = await newAppPage(browser);
	opened.stubbed = page;
	const today = todayNumber();
	// up to yesterday (today has none yet: the streak still counts), and 5 days in a row before
	const stub: Record<string, number> = {
		[keyOf(today - 1)]: 2,
		[keyOf(today - 2)]: 1,
		[keyOf(today - 3)]: 1,
		[keyOf(today - 40)]: 1,
		[keyOf(today - 39)]: 7,
		[keyOf(today - 38)]: 1,
		[keyOf(today - 37)]: 1,
		[keyOf(today - 36)]: 1
	};
	await page.route(`${DMART_URL}/**/query`, async (route) => {
		const q = route.request().postDataJSON() as {
			type?: string;
			subpath?: string;
			search?: string;
			aggregation_data?: { group_by?: string[] };
		};
		if (
			q?.type !== 'aggregation' ||
			q.aggregation_data?.group_by?.[0] !== '@created_at|day' ||
			!q.search?.includes(`@owner_shortname:${ACTIVE.username} `)
		)
			return route.fallback();
		// the public scope holds them all; any other scope, none
		const rows = q.subpath?.replace(/^\//, '') === 'c/pub' ? Object.entries(stub) : [];
		await route.fulfill({
			json: {
				status: 'success',
				records: rows.map(([created_at_day, n]) => ({
					resource_type: 'content',
					shortname: 'aggregation',
					subpath: 'c',
					attributes: { created_at_day, n }
				})),
				attributes: { total: rows.length, returned: rows.length }
			}
		});
	});
	await page.goto(`/u/${ACTIVE.username}`);
	const cal = page.getByTestId('activity-calendar');
	await expect(cal.getByTestId('activity-total')).toHaveText('15');
	await expect(cal.getByTestId('activity-longest')).toHaveText(days(5));
	await expect(cal.getByTestId('activity-current')).toHaveText(days(3));
	const grid = cal.getByRole('grid');
	const cell = async (count: number, day: number) =>
		grid.getByRole('gridcell', { name: await dayLabel(page, count, day) });
	// shades relative to the busiest day (7): 7 → 4, 2 → 2, 1 → 1, none → 0
	await expect(await cell(7, today - 39)).toHaveAttribute('data-level', '4');
	await expect(await cell(2, today - 1)).toHaveAttribute('data-level', '2');
	await expect(await cell(1, today - 40)).toHaveAttribute('data-level', '1');
	await expect(await cell(0, today)).toHaveAttribute('data-level', '0');
	await expect(grid.locator('[data-level="4"]')).toHaveCount(1);
	const legend = cal.getByRole('list', { name: t('activity.legend') }).getByRole('listitem');
	await expect(legend).toHaveText([
		t('activity.level_none'),
		t('activity.level_one', { count: 1, n: '1' }),
		t('activity.level_range', { from: '2', to: '3' }),
		t('activity.level_range', { from: '4', to: '5' }),
		t('activity.level_range', { from: '6', to: '7' })
	]);
});

test('every layout shows the calendar on profiles', async ({ browser }) => {
	const page = await newAppPage(browser);
	opened.layouts = page;
	const admin = await globalAdminToken();
	// each layout marked by a part of its own shell, so Default's view never answers for it
	const MARK: Record<string, string> = {
		saha: 'saha-nav',
		classic: 'classic-band',
		jawab: 'jawab-nav',
		halqa: 'halqa-shell'
	};
	try {
		for (const layout of ['saha', 'classic', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(admin, layout);
			await page.goto(`/u/${ACTIVE.username}`);
			await expect(page.getByTestId(MARK[layout]).first(), layout).toBeAttached();
			const cal = page.getByTestId('activity-calendar');
			await expect(cal.getByTestId('activity-total'), layout).toHaveText('3');
			await expect(
				cal.getByRole('gridcell', { name: await dayLabel(page, 3, todayNumber()) }),
				layout
			).toBeVisible();
		}
	} finally {
		await setForumLayout(admin, 'default');
	}
});

test('in Arabic the weeks start on Saturday and run right to left', async ({ browser }) => {
	const page = await newAppPage(browser, { locale: 'ar' });
	opened.ar = page;
	await page.goto(`/u/${ACTIVE.username}`);
	const cal = page.getByTestId('activity-calendar');
	await expect(cal.getByRole('heading', { name: t('activity.title', {}, 'ar') })).toBeVisible();
	await expect(cal.getByTestId('activity-current')).toHaveText(days(1, 'ar'));
	const grid = cal.getByRole('grid', { name: t('activity.grid', {}, 'ar') });
	const today = todayNumber();
	const todayCell = grid.getByRole('gridcell', { name: await dayLabel(page, 3, today, true) });
	await expect(todayCell).toBeVisible();
	// the first row is Saturdays (1970-01-01, day 0, was a Thursday)
	const first = Number(
		await grid.locator('tbody tr').first().locator('[data-day]').first().getAttribute('data-day')
	);
	expect((first + 4) % 7).toBe(6);
	// the oldest week is on the right, today's on the left
	expect(await grid.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
	const oldest = await grid.locator(`[data-day="${first}"]`).boundingBox();
	const newest = await todayCell.boundingBox();
	expect(oldest!.x).toBeGreaterThan(newest!.x);
	// ArrowRight goes back a week there
	await todayCell.focus();
	await page.keyboard.press('ArrowRight');
	await expect(page.locator(':focus')).toHaveAccessibleName(
		await dayLabel(page, 0, today - 7, true)
	);
});

for (const locale of ['en', 'ar'] as const) {
	test(`on a phone the grid scrolls inside its card, starting at today, in dark mode too (${locale})`, async ({
		browser
	}) => {
		const page = await newAppPage(browser, {
			locale,
			viewport: { width: 375, height: 812 },
			colorScheme: 'dark'
		});
		opened.phone = page;
		await page.goto(`/u/${ACTIVE.username}`);
		const cal = page.getByTestId('activity-calendar');
		const todayCell = cal.getByRole('gridcell', {
			name: await dayLabel(page, 3, todayNumber(), locale === 'ar')
		});
		// the page scrolled down to the grid (its own scroll left as the app set it)
		await cal.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY));
		await expect(todayCell).toBeInViewport();
		// the page itself never scrolls sideways
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= document.documentElement.clientWidth
			)
		).toBe(true);
		// the oldest days are scrolled out of the card (to the left, or to the right in Arabic)
		const oldest = cal.locator('tbody tr').first().locator('[data-day]').first();
		await expect(oldest).not.toBeInViewport();
	});
}

test('a deleted member’s profile has no calendar', async ({ browser }) => {
	const page = await newAppPage(browser);
	opened.leaver = page;
	await page.goto(`/u/${LEAVER.username}`);
	await expect(page.getByTestId('profile-deleted')).toBeVisible();
	await expect(page.getByTestId('activity-calendar')).toHaveCount(0);
});
