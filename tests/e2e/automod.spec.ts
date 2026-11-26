// Auto-moderation (round 3) with Montada's dmart plugins: the plugin-on run only (E2E_PLUGINS=1).
// The admin sets a blocked and a held word in Settings, where the card says the server checks
// them. Carol's reply with the blocked word is refused, saying why, and her text stays in the
// box; her reply with the held word goes to the approval queue, where the admin sees why it
// waits. The rules are emptied again at the end.
import type { Browser, Page } from '@playwright/test';
import {
	apiQuery,
	apiRequest,
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	seedThread,
	t,
	test,
	USERS
} from './fixtures';

const RUN = Date.now().toString(36);
/** Words no other spec writes, so only this spec's posts meet the rules. */
const BLOCKED = `zonk${RUN}`;
const HELD = `holdzz${RUN}`;
/** Longer than montada_automod trusts the rules it read (plugins/montada/lib/context.mjs). */
const RULES_TTL = 5_500;

let opened: Record<string, Page> = {};

async function signedIn(browser: Browser, user: typeof USERS.carol): Promise<Page> {
	const page = await newAppPage(browser);
	opened[user.username] = page;
	await loginViaUi(page, user);
	return page;
}

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test.afterAll(async () => {
	// no rules for the specs after this one
	const root = await globalAdminToken();
	await apiRequest(root, 'update', [
		{
			resource_type: 'content',
			subpath: 'automod',
			shortname: 'rules',
			attributes: {
				payload: {
					content_type: 'json',
					schema_shortname: 'automod',
					body: { blocked: [], held: [], links_min_posts: null }
				}
			}
		}
	]);
});

test('the server refuses a blocked word and holds a held one, and the app says so', async ({
	browser,
	adminPage
}) => {
	test.setTimeout(120_000);
	for (const u of [USERS.alice, USERS.carol]) await ensureMember(browser, u);

	// the admin's card: the plugin runs, and the rules are saved
	await adminPage.goto('/admin/settings');
	const card = adminPage.getByTestId('automod-card');
	await expect(card.getByTestId('automod-enforcement')).toHaveAttribute(
		'data-enforcement',
		'server'
	);
	await card.getByLabel(t('automod.blocked_label'), { exact: true }).fill(BLOCKED);
	await card.getByLabel(t('automod.held_label'), { exact: true }).fill(HELD);
	await card.getByRole('button', { name: t('automod.save'), exact: true }).click();
	await expect(toast(adminPage, t('automod.saved'))).toBeVisible();
	await adminPage.waitForTimeout(RULES_TTL);

	const thread = await seedThread(await apiToken(USERS.alice), {
		title: `Automod ${RUN}`
	});
	const carol = await signedIn(browser, USERS.carol);
	await carol.goto(thread.url);
	const composer = carol.getByRole('region', { name: t('post.reply_composer') });
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	const box = composer.getByRole('textbox', { name: t('post.reply_label'), exact: true });

	// a blocked word: refused, saying why; the text stays for her to change
	const refused = `This has ${BLOCKED.toUpperCase()} in it`;
	await box.fill(refused);
	await composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(toast(carol, t('automod.blocked'))).toBeVisible();
	await expect(box).toContainText(refused);
	// nothing was posted under the thread
	const replies = await apiQuery(await globalAdminToken(), {
		type: 'search',
		subpath: `${thread.subpath}/${thread.shortname}`,
		exact_subpath: true,
		filter_types: ['content'],
		limit: 10
	});
	expect(replies.records ?? []).toEqual([]);

	// a held word: it waits for review
	const held = `Please ${HELD} this one`;
	await box.fill(held);
	// the refusal's toast covers the button: the keyboard sends it
	await box.press('Control+Enter');
	await expect(toast(carol, t('automod.held'))).toBeVisible();

	// the admin's queue says why it waits
	await adminPage.goto('/admin/moderation');
	await adminPage.getByTestId('tab-waiting').click();
	const item = adminPage.getByTestId('waiting-item').filter({ hasText: held });
	await expect(item).toBeVisible();
	await expect(item.getByTestId('held-reason')).toHaveText(t('automod.held_words'));
});
