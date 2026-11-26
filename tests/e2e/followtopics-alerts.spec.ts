// New-thread alerts for followed categories and tags (round 2), with Montada's dmart plugins: the
// plugin-on run only (E2E_PLUGINS=1). A member follows a category of this spec's own from its
// page and another follows a tag; Carol starts a thread there with that tag, and each one's bell
// shows the alert live, named by what they follow, with the thread's title; Carol, its author,
// gets none.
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
const CAT = `alerts_${RUN}`;
const CAT_NAME = `Alerts ${RUN}`;
const TAG = `news${RUN}`;
/** Members of their own, so the bells count this spec's alerts only. */
const FAN: User = { username: 'e2e_catfan', email: 'e2e_catfan@e2e.test', displayname: 'Cat Fan' };
const TAGFAN: User = {
	username: 'e2e_tagfan',
	email: 'e2e_tagfan@e2e.test',
	displayname: 'Tag Fan'
};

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

test.beforeAll(async ({ browser }) => {
	for (const u of [FAN, TAGFAN, USERS.carol]) await ensureMember(browser, u);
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
				order: 9600,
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

test('a new thread in a followed category or with a followed tag rings the followers’ bells', async ({
	browser
}) => {
	const fan = await signedIn(browser, FAN);
	await fan.goto(`/c/${CAT}`);
	const follow = fan.getByTestId('follow-topic');
	// the plugin runs, so the button promises notifications
	await expect(follow).toHaveAttribute('title', t('followtopics.follow_category_hint_alerts'));
	await follow.click();
	await expect(follow).toHaveText(t('followtopics.following'));
	await expect(follow).toBeEnabled(); // saved
	await expect(bell(fan)).toHaveAccessibleName(t('engage.bell'));

	const tagFan = await signedIn(browser, TAGFAN);
	await tagFan.goto(`/tag/${TAG}`);
	await tagFan.getByTestId('follow-topic').click();
	await expect(tagFan.getByTestId('follow-topic')).toHaveText(t('followtopics.following'));
	await expect(tagFan.getByTestId('follow-topic')).toBeEnabled(); // saved

	const carol = await signedIn(browser, USERS.carol);
	const title = `Road report ${RUN}`;
	await seedThread(await apiToken(USERS.carol), { title, category: CAT, tags: [TAG] });

	// live: the bell rises and a toast names the alert, without a reload
	await expect(bell(fan)).toHaveAccessibleName(t('engage.bell_unread', { count: 1, n: 1 }));
	await expect(
		fan
			.locator('[data-sonner-toast]')
			.filter({ hasText: t('followtopics.notif_follow_thread_category') })
			.first()
	).toBeVisible();
	await fan.goto('/notifications');
	const item = fan
		.getByRole('listitem')
		.filter({ hasText: t('followtopics.notif_follow_thread_category') });
	await expect(item).toHaveCount(1);
	await expect(item).toContainText(USERS.carol.displayname);
	await expect(item).toContainText(title);
	// it leads to the thread
	await item.getByRole('link').first().click();
	await expect(fan.getByRole('heading', { name: title })).toBeVisible();

	await expect(bell(tagFan)).toHaveAccessibleName(t('engage.bell_unread', { count: 1, n: 1 }));
	await tagFan.goto('/notifications');
	await expect(
		tagFan.getByRole('listitem').filter({ hasText: t('followtopics.notif_follow_thread_tag') })
	).toHaveCount(1);

	// the author: nothing
	await carol.goto('/notifications');
	await expect(
		carol.getByRole('listitem').filter({ hasText: t('followtopics.notif_follow_thread_category') })
	).toHaveCount(0);
});
