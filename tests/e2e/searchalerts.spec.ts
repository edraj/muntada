// Search alerts (round 3), with Montada's dmart plugins: the plugin-on run only (E2E_PLUGINS=1).
// A member saves a search from the search page ("Alert me about new matches"), sees it on the
// Following page; Carol starts a thread whose words match it as search normalizes them (another
// spelling of an Arabic word), and the member's bell shows the alert live, naming the saved
// words, with the thread's title. A member who follows the category and saved a matching search
// gets one alert, about the category. Carol, the author, gets none. Removing the search on the
// Following page turns the search page's button back.
import type { Browser, Page } from '@playwright/test';
import {
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	seedThread,
	t,
	test,
	USERS,
	type User
} from './fixtures';

/** Makes this run's names unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
const CAT = `salerts_${RUN}`;
const CAT_NAME = `Search alerts ${RUN}`;
/** Members of their own, so the bells count this spec's alerts only. */
const SEEKER: User = {
	username: 'e2e_seeker',
	email: 'e2e_seeker@e2e.test',
	displayname: 'Seeker'
};
const BOTH: User = {
	username: 'e2e_bothfan',
	email: 'e2e_bothfan@e2e.test',
	displayname: 'Both Fan'
};
/** The saved words: an Arabic word as one spelling has it, and this run's own word. */
const WORDS = `اسطنبول trip${RUN}`;
/** The thread's title: the same Arabic word spelled with its hamza, and the run's word. */
const TITLE = `رحلة إلى إسطنبول، Trip${RUN} report`;
const PHRASE = t('searchalerts.notif_follow_search').split('‘')[0].trim();

let opened: Record<string, Page> = {};

const ok = (r: Record<string, unknown>) =>
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

async function signedIn(browser: Browser, user: User): Promise<Page> {
	const page = await newAppPage(browser);
	opened[user.username] = page;
	await loginViaUi(page, user);
	return page;
}

const bell = (page: Page) => page.getByTestId('notification-bell');
const searchHref = `/search?q=${encodeURIComponent(WORDS)}&category=${CAT}`;

/** Saves the search the page shows from its "Alert me" button. */
async function alertMe(page: Page): Promise<void> {
	await page.goto(searchHref);
	const button = page.getByTestId('search-alert');
	// the plugin runs and the forum is up to date: the button offers alerts
	await expect(button).toHaveText(t('searchalerts.alert_me'));
	await expect(button).toHaveAttribute('title', t('searchalerts.alert_me_hint'));
	await expect(button).toBeEnabled();
	await button.click();
	await expect(button).toHaveText(t('searchalerts.alert_on'));
	await expect(button).toBeEnabled(); // saved
}

test.beforeAll(async ({ browser }) => {
	for (const u of [SEEKER, BOTH, USERS.carol]) await ensureMember(browser, u);
	const root = await globalAdminToken();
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
				order: 9700,
				parent: null,
				post_types: ['discussion'],
				tier: 'pub'
			})
		])
	);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test('a new thread matching a saved search rings the member’s bell, once per thread', async ({
	browser
}) => {
	const seeker = await signedIn(browser, SEEKER);
	await alertMe(seeker);
	await expect(bell(seeker)).toHaveAccessibleName(t('engage.bell'));
	// listed on the Following page, with its category
	await seeker.goto('/following');
	const panel = seeker.getByTestId('search-alerts');
	await expect(panel.getByRole('heading', { name: t('searchalerts.panel_title') })).toBeVisible();
	const row = panel.getByTestId('search-alert-item');
	await expect(row).toHaveCount(1);
	await expect(row).toContainText(WORDS);
	await expect(row).toContainText(CAT_NAME);

	// a member who follows the category and saved a matching search too
	const both = await signedIn(browser, BOTH);
	await both.goto(`/c/${CAT}`);
	await both.getByTestId('follow-topic').click();
	await expect(both.getByTestId('follow-topic')).toHaveText(t('followtopics.following'));
	await expect(both.getByTestId('follow-topic')).toBeEnabled(); // saved
	await alertMe(both);
	await both.goto('/notifications');

	const carol = await signedIn(browser, USERS.carol);
	await seedThread(await apiToken(USERS.carol), {
		title: TITLE,
		category: CAT,
		body: 'Notes from the road.'
	});

	// live: the bell rises and a toast names the alert, without a reload
	await expect(bell(seeker)).toHaveAccessibleName(t('engage.bell_unread', { count: 1, n: 1 }));
	await expect(
		seeker.locator('[data-sonner-toast]').filter({ hasText: PHRASE }).first()
	).toBeVisible();
	await seeker.goto('/notifications');
	const item = seeker.getByRole('listitem').filter({ hasText: PHRASE });
	await expect(item).toHaveCount(1);
	await expect(item).toContainText(USERS.carol.displayname);
	await expect(item).toContainText(WORDS);
	await expect(item).toContainText(TITLE);
	// it leads to the thread
	await item.getByRole('link').first().click();
	await expect(seeker.getByRole('heading', { name: TITLE })).toBeVisible();

	// one alert for the member who follows the category and saved the search: the category's
	await expect(bell(both)).toHaveAccessibleName(t('engage.bell_unread', { count: 1, n: 1 }));
	await both.reload();
	const rows = both.getByRole('listitem').filter({ hasText: TITLE });
	await expect(rows).toHaveCount(1);
	await expect(rows).toContainText(t('followtopics.notif_follow_thread_category'));

	// the author: nothing
	await carol.goto('/notifications');
	await expect(carol.getByRole('listitem').filter({ hasText: PHRASE })).toHaveCount(0);
});

test('removing a saved search on the Following page turns the search page’s button back', async ({
	browser
}) => {
	const seeker = await signedIn(browser, SEEKER);
	await seeker.goto('/following');
	const panel = seeker.getByTestId('search-alerts');
	await panel
		.getByRole('button', { name: t('searchalerts.remove_named', { query: `⁨${WORDS}⁩` }) })
		.click();
	await expect(panel.getByTestId('search-alert-item')).toHaveCount(0);
	await expect(panel).toContainText(t('searchalerts.panel_empty'));
	await seeker.goto(searchHref);
	await expect(seeker.getByTestId('search-alert')).toHaveText(t('searchalerts.alert_me'));
});
