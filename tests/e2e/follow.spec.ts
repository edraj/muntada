// Follow alerts with Montada's dmart plugins: the plugin-on run only (E2E_PLUGINS=1; global-setup
// installs plugins/montada next to the e2e dmart, and the setup spec's wizard turns follow
// alerts on). Bob follows Dave's thread, Carol replies through the app, and Bob's bell shows the
// alert live; Dave, the owner, gets one notice for it, not two. A locked thread refuses a
// member's reply sent straight to dmart (montada_guard). The dashboard lists the plugins.
import type { Browser, Page } from '@playwright/test';
import {
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	ensureMember,
	expect,
	loginViaUi,
	newAppPage,
	seedThread,
	t,
	test,
	USERS,
	type User
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

let opened: Record<string, Page> = {};
/** Pages owned by fixtures (captured on failure, closed by their fixture). */
let borrowed: Record<string, Page> = {};

async function signedIn(browser: Browser, user: User): Promise<Page> {
	const page = await newAppPage(browser);
	opened[user.username] = page;
	await loginViaUi(page, user);
	return page;
}

const bell = (page: Page) => page.getByTestId('notification-bell');

test.beforeAll(async ({ browser }) => {
	for (const u of [USERS.bob, USERS.carol, USERS.dave]) await ensureMember(browser, u);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, { ...opened, ...borrowed });
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
	borrowed = {};
});

test("Bob follows a thread, Carol replies, and Bob's bell shows the alert", async ({ browser }) => {
	const thread = await seedThread(await apiToken(USERS.dave), { title: `Followed ${RUN}` });

	const bob = await signedIn(browser, USERS.bob);
	await bob.goto(thread.url);
	// the plugin runs, so the button promises alerts
	await bob
		.getByRole('button', { name: t('thread.follow'), exact: true })
		.first()
		.click();
	await expect(
		bob.getByRole('button', { name: t('thread.following'), exact: true }).first()
	).toBeVisible();
	await expect(bell(bob)).toHaveAccessibleName(t('engage.bell'));

	const carol = await signedIn(browser, USERS.carol);
	await carol.goto(thread.url);
	const text = `Carol answers ${RUN}`;
	const composer = carol.getByRole('region', { name: t('post.reply_composer') });
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	await composer.getByRole('textbox', { name: t('post.reply_label'), exact: true }).fill(text);
	await composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(carol.getByText(t('post.reply_posted'))).toBeVisible();

	// live: the bell rises and a toast names the alert, without a reload
	await expect(bell(bob)).toHaveAccessibleName(t('engage.bell_unread', { count: 1, n: 1 }));
	await expect(
		bob
			.locator('[data-sonner-toast]')
			.filter({ hasText: t('engage.notif_follow_reply') })
			.first()
	).toBeVisible();
	await bob.goto('/notifications');
	const item = bob
		.getByRole('listitem')
		.filter({ hasText: t('engage.notif_follow_reply') })
		.filter({ hasText: USERS.carol.displayname });
	await expect(item).toHaveCount(1);

	// the owner: one notice for that reply (the plugin's), none from Carol's browser
	const dave = await signedIn(browser, USERS.dave);
	await dave.goto('/notifications');
	await expect(dave.getByRole('listitem').filter({ hasText: USERS.carol.displayname })).toHaveCount(
		1
	);
	await expect(bell(dave)).toHaveAccessibleName(t('engage.bell_unread', { count: 1, n: 1 }));
	// and the replier none
	await expect(bell(carol)).toHaveAccessibleName(t('engage.bell'));
});

test("a locked thread refuses a member's reply sent straight to dmart, not a moderator's", async () => {
	const admin = await apiToken(USERS.admin);
	const thread = await seedThread(await apiToken(USERS.dave), { title: `Locked ${RUN}` });
	const lock = await apiRequest(admin, 'patch', [
		{
			resource_type: 'content',
			subpath: thread.subpath,
			shortname: thread.shortname,
			attributes: { payload: { content_type: 'json', body: { locked: true } } }
		}
	]);
	expect(lock.status, JSON.stringify(lock.error ?? null)).toBe('success');

	const replyAs = (token: string) =>
		apiRequest(token, 'create', [
			content(`${thread.subpath}/${thread.shortname}`, 'auto', 'reply', {
				body: 'Sent around the app',
				quote_of: null,
				deleted: false
			})
		]);
	const refused = await replyAs(await apiToken(USERS.carol));
	expect(refused.status).toBe('failed');
	expect(JSON.stringify(refused.error)).toContain('plugin rejected create: thread is locked');
	const staff = await replyAs(admin);
	expect(staff.status, JSON.stringify(staff.error ?? null)).toBe('success');
});

test('the dashboard lists the plugins that run, and follow alerts are on', async ({
	adminPage
}) => {
	borrowed.admin = adminPage;
	await adminPage.goto('/admin');
	const card = adminPage.getByTestId('server-plugins');
	await expect(card).toContainText(t('followstatus.plugins_title'));
	for (const name of ['montada_api', 'montada_follow', 'montada_guard'])
		await expect(card.getByText(name, { exact: true })).toBeVisible();
	await expect(card).toContainText(t('followstatus.plugin_montada_guard'));
	await expect(adminPage.getByTestId('follow-alerts-tile')).not.toContainText(
		t('followstatus.tile_off')
	);
	await expect(adminPage.getByTestId('plugins-update-hint')).toHaveCount(0);
});
