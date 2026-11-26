// Spec §15/§16: Arabic RTL smoke test. The page runs right-to-left with the brand at the right
// edge (Daftar: in the rail, which mirrors to the right); an Arabic username registers, resolves
// at /u/<name> and is notified of @mentions; a thread page has no horizontal scroll on a 375 px
// phone.
import type { Page } from '@playwright/test';
import {
	captureOnFailure,
	expect,
	loginViaUi,
	newAppPage,
	rail,
	registerViaUi,
	t,
	test,
	USERS
} from './fixtures';

test.describe.configure({ mode: 'serial' });

const THREAD = {
	title: 'مرحبا بالجميع في المنتدى',
	body: 'أهلا وسهلا بكم. هذه أول مشاركة لي هنا، شكرا لكم جميعا على الترحيب الحار.'
};
const MENTION = {
	title: 'Welcome to our Arabic-speaking members',
	body: `Hello @${USERS.saeed.username}, glad to have you here.`
};

let reader: Page | undefined;
let saeed: Page | undefined;
let phone: Page | undefined;
let mentioner: Page | undefined;
let threadUrl = '';

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) =>
	captureOnFailure(testInfo, { reader, saeed, phone, mentioner })
);
test.afterAll(async () => {
	for (const p of [reader, saeed, phone, mentioner]) await p?.context().close();
});

test('with locale ar the page is right-to-left and the logo sits at the right edge', async ({
	browser
}) => {
	reader = await newAppPage(browser, { locale: 'ar' });
	await reader.goto('/');
	await expect(reader.locator('html')).toHaveAttribute('dir', 'rtl');
	await expect(reader.locator('html')).toHaveAttribute('lang', 'ar');
	// the home page is Latest: the rail marks it as the current list
	await expect(
		rail(reader).getByRole('link', { name: t('shell.list_latest', {}, 'ar'), exact: true })
	).toHaveAttribute('aria-current', 'page');

	// Daftar has no header bar: the rail carries the brand, and it mirrors to the right edge
	const bar = rail(reader);
	const brand = bar.getByRole('link', { name: 'منتدى' });
	await expect(brand).toHaveAccessibleName('منتدى');
	const logo = brand.getByRole('img');
	await expect(logo).toBeVisible();

	const width = reader.viewportSize()!.width;
	const barBox = (await bar.boundingBox())!;
	const brandBox = (await brand.boundingBox())!;
	const logoBox = (await logo.boundingBox())!;
	// the rail hugs the page's right edge…
	expect(Math.abs(barBox.x + barBox.width - width)).toBeLessThanOrEqual(1);
	expect(barBox.x).toBeGreaterThan(width / 2);
	// …the logo's right edge is the brand link's content edge on the right…
	const padding = await brand.evaluate((el) => parseFloat(getComputedStyle(el).paddingInlineStart));
	const contentRight = brandBox.x + brandBox.width - padding;
	expect(Math.abs(logoBox.x + logoBox.width - contentRight)).toBeLessThanOrEqual(2);
	// …and it is on the right half of the page
	expect(logoBox.x).toBeGreaterThan(width / 2);
});

test('an Arabic username registers and resolves at /u/<name>', async ({ browser }) => {
	saeed = await newAppPage(browser, { locale: 'ar' });
	await registerViaUi(saeed, USERS.saeed, 'ar');
	await saeed.goto(`/u/${encodeURIComponent(USERS.saeed.username)}`);
	await expect(saeed.getByRole('heading', { level: 1 })).toHaveText(USERS.saeed.displayname);
	await expect(saeed.getByText(t('front.user_not_found', {}, 'ar'))).toHaveCount(0);
});

test('the Arabic user posts a thread', async () => {
	const page = saeed!;
	await page.goto('/new?category=general');
	await page.getByLabel(t('post.title', {}, 'ar'), { exact: true }).fill(THREAD.title);
	await page
		.getByRole('textbox', { name: t('post.body', {}, 'ar'), exact: true })
		.fill(THREAD.body);
	await page.getByRole('button', { name: t('post.create_submit', {}, 'ar'), exact: true }).click();
	await page.waitForURL(/\/t\/general\//);
	threadUrl = new URL(page.url()).pathname;
	await expect(page.getByRole('heading', { level: 1 })).toContainText(THREAD.title);
	await expect(page.getByTestId('first-post')).toContainText(THREAD.body);
	// the author's name links to the Arabic profile, which resolves
	await page.getByTestId('first-post').getByRole('link', { name: USERS.saeed.displayname }).click();
	await page.waitForURL(/\/u\//);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(USERS.saeed.displayname);
});

test('another member @mentions the Arabic username and its owner is notified', async ({
	browser
}) => {
	mentioner = await newAppPage(browser);
	await loginViaUi(mentioner, USERS.bob);
	await mentioner.goto('/new?category=general');
	await mentioner.getByLabel(t('post.title'), { exact: true }).fill(MENTION.title);
	await mentioner.getByRole('textbox', { name: t('post.body'), exact: true }).fill(MENTION.body);
	await mentioner.getByRole('button', { name: t('post.create_submit'), exact: true }).click();
	await mentioner.waitForURL(/\/t\/general\//);

	const page = saeed!;
	await page.goto('/notifications');
	const item = page.getByRole('listitem').filter({ hasText: t('engage.notif_mention', {}, 'ar') });
	await expect(item).toHaveCount(1);
	await expect(item).toContainText(USERS.bob.displayname);
	await item.getByRole('link').first().click();
	await page.waitForURL(/\/t\/general\//);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(MENTION.title);
});

test('a thread page has no horizontal scroll at 375 px', async ({ browser }) => {
	phone = await newAppPage(browser, { locale: 'ar', viewport: { width: 375, height: 812 } });
	await phone.goto(threadUrl);
	await expect(phone.getByRole('heading', { level: 1 })).toContainText(THREAD.title);
	await expect(phone.getByTestId('first-post')).toBeVisible();
	await expect(phone.locator('html')).toHaveAttribute('dir', 'rtl');
	const overflow = await phone.evaluate(() => ({
		scroll: document.documentElement.scrollWidth,
		width: document.documentElement.clientWidth
	}));
	expect(overflow.scroll).toBeLessThanOrEqual(overflow.width);
});
