// Slow mode (round 3) with Montada's dmart plugins: the plugin-on run only (E2E_PLUGINS=1).
// The admin sets a category of this spec's own to 10 s on its admin page. Carol sees the chip on
// the category page and in the reply box; after her reply the box counts down and holds its send
// button. In a second tab (no countdown there) her next reply is refused by montada_guard: the
// box keeps her text and counts down from the seconds dmart said were left.
import type { Browser, Page } from '@playwright/test';
import {
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	deleteCategoryEntries,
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
const CAT = { key: `slow${RUN}`, name: `Slow ${RUN}` };
const VALUE = t('slowmode.seconds', { n: 10 });

let opened: Record<string, Page> = {};

async function signedIn(browser: Browser, name: string): Promise<Page> {
	const page = await newAppPage(browser);
	opened[name] = page;
	await loginViaUi(page, USERS.carol);
	return page;
}

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

test.beforeAll(async ({ browser }) => {
	for (const u of [USERS.alice, USERS.carol]) await ensureMember(browser, u);
	const root = await globalAdminToken();
	for (const r of [
		{
			resource_type: 'folder',
			subpath: 'c/pub',
			shortname: CAT.key,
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
		content('categories', CAT.key, 'category', {
			key: CAT.key,
			name: { en: CAT.name },
			description: {},
			icon: 'folder',
			color: '#0369a1',
			order: 9700,
			parent: null,
			post_types: ['discussion'],
			tier: 'pub'
		})
	]) {
		const j = await apiRequest(root, 'create', [r]);
		expect(j.status, JSON.stringify(j.error ?? null)).toBe('success');
	}
});

test.afterAll(async () => {
	const root = await globalAdminToken();
	await deleteCategoryEntries(root, [CAT.key]);
	await apiRequest(root, 'delete', [
		{ resource_type: 'folder', subpath: 'c/pub', shortname: CAT.key, attributes: {} }
	]);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test('a slow category: the chip, the countdown after a reply, and the server’s refusal', async ({
	browser,
	adminPage
}) => {
	test.setTimeout(120_000);
	opened.admin = adminPage;
	// the admin sets 10 s on the category's page
	await adminPage.goto(`/admin/categories/${CAT.key}`);
	await adminPage.getByTestId('category-slow-mode').selectOption('10');
	await adminPage
		.locator('form')
		.getByRole('button', { name: t('customize.save'), exact: true })
		.click();
	await expect(toast(adminPage, t('customize.category_saved'))).toBeVisible();
	// montada_guard trusts what it read of the category for a few seconds
	await adminPage.waitForTimeout(5_500);

	const thread = await seedThread(await apiToken(USERS.alice), {
		title: `Slow thread ${RUN}`,
		category: CAT.key
	});

	const carol = await signedIn(browser, 'carol');
	await carol.goto(`/c/${CAT.key}`);
	await expect(carol.getByTestId('slow-mode-chip')).toHaveText(
		t('slowmode.chip', { value: VALUE })
	);

	await carol.goto(thread.url);
	const composer = carol.getByRole('region', { name: t('post.reply_composer') });
	await expect(composer.getByTestId('slow-mode-chip')).toBeVisible();
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	const box = composer.getByRole('textbox', { name: t('post.reply_label'), exact: true });
	const send = composer.getByRole('button', { name: t('post.reply_submit'), exact: true });
	await box.fill(`First ${RUN}`);
	await send.click();
	await expect(toast(carol, t('post.reply_posted'))).toBeVisible();
	// the next one waits: a countdown, and the send button held
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	await expect(composer.getByTestId('slow-mode-wait')).toContainText(
		t('slowmode.wait', { time: '0:' }).replace(/0:$/, '')
	);
	await expect(send).toBeDisabled();

	// a second tab knows of no countdown: dmart refuses, the text stays, the countdown starts
	const other = await signedIn(browser, 'carol2');
	await other.goto(thread.url);
	const composer2 = other.getByRole('region', { name: t('post.reply_composer') });
	await composer2.getByRole('button', { name: t('post.reply_placeholder') }).click();
	const box2 = composer2.getByRole('textbox', { name: t('post.reply_label'), exact: true });
	await box2.fill(`Second ${RUN}`);
	await composer2.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(toast(other, t('slowmode.refused'))).toBeVisible();
	await expect(box2).toContainText(`Second ${RUN}`);
	await expect(composer2.getByTestId('slow-mode-wait')).toContainText(':0');

	// once it ends, the send button is back
	await expect(send).toBeEnabled({ timeout: 15_000 });

	// staff give the thread its own slow mode from its moderation menu
	await adminPage.goto(thread.url);
	await adminPage.getByTestId('mod-menu').first().click();
	await adminPage.getByTestId('mod-slow-mode').click();
	await adminPage
		.getByRole('menuitemradio', { name: t('slowmode.seconds', { n: 30 }), exact: true })
		.click();
	await expect(toast(adminPage, t('slowmode.set_done'))).toBeVisible();
	await carol.reload();
	await expect(
		carol.getByRole('region', { name: t('post.reply_composer') }).getByTestId('slow-mode-chip')
	).toHaveText(t('slowmode.chip', { value: t('slowmode.seconds', { n: 30 }) }));
});
