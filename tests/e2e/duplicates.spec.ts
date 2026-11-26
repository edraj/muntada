// Duplicate questions (round 3, feature 9), end to end on the installed forum: the forum admin
// marks a member's thread "Duplicate of…" another one from the thread's moderator menu, picking
// it in the dialog's search; the thread shows the banner with a link to the original and is
// locked; the category list says "Duplicate"; the author's inbox has the alert. Every layout draws
// the banner (Jawab's in its own words) and the list's mark. "Not a duplicate" takes it all off
// and unlocks the thread. Its own member and threads; puts the Default layout back.
import type { Browser, Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	loginViaUi,
	newAppPage,
	seedThread,
	setForumLayout,
	t,
	test,
	USERS,
	type SeededThread,
	type User
} from './fixtures';

test.describe.configure({ mode: 'serial' });

// letters only: the picker looks for whole words of letters
const RUN = Date.now()
	.toString(36)
	.replace(/[0-9]/g, (d) => 'abcdefghij'[Number(d)]);
const AUTHOR: User = {
	username: 'e2e_dupauthor',
	email: 'e2e_dupauthor@e2e.test',
	displayname: 'Dup Author'
};
const ASKER: User = {
	username: 'e2e_dupasker',
	email: 'e2e_dupasker@e2e.test',
	displayname: 'Dup Asker'
};

let original: SeededThread | undefined;
let repeat: SeededThread | undefined;
let opened: Record<string, Page> = {};

async function signedIn(browser: Browser, user: User): Promise<Page> {
	const page = await newAppPage(browser);
	opened[user.username] = page;
	await loginViaUi(page, user);
	return page;
}

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const modMenu = (page: Page) => page.getByTestId('first-post').getByTestId('mod-menu');
const banner = (page: Page) => page.getByTestId('duplicate-banner');
const row = (page: Page, title: string) =>
	page.getByTestId('thread-row').filter({ hasText: title });

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, AUTHOR);
	await ensureMember(browser, ASKER);
	original = await seedThread(await apiToken(AUTHOR), {
		title: `Sourdough ${RUN} starter keeps failing`,
		body: 'My starter never rises.'
	});
	repeat = await seedThread(await apiToken(ASKER), {
		title: `Why does my ${RUN} sourdough starter not rise`,
		body: 'Same problem as everyone, probably.'
	});
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test('staff mark a thread a duplicate of another, picked in the dialog', async ({ browser }) => {
	const admin = await signedIn(browser, USERS.admin);
	await admin.goto(repeat!.url);
	await expect(banner(admin)).toHaveCount(0);
	await modMenu(admin).click();
	await expect(admin.getByRole('menuitem', { name: t('duplicates.unmark') })).toHaveCount(0);
	await admin.getByRole('menuitem', { name: t('duplicates.mark'), exact: true }).click();
	const dialog = admin.getByTestId('duplicate-dialog');
	await expect(dialog).toBeVisible();
	// the search starts from the thread's own title; the thread itself is never offered
	const options = dialog.getByTestId('duplicate-option');
	await expect(options.filter({ hasText: original!.title })).toBeVisible();
	await expect(options.filter({ hasText: repeat!.title })).toHaveCount(0);
	// a pasted link finds exactly that thread
	await dialog.getByLabel(t('duplicates.search_label')).fill(`${original!.url}`);
	await expect(options).toHaveCount(1);
	await options.filter({ hasText: original!.title }).click();
	await dialog.getByTestId('duplicate-confirm').click();
	await expect(toast(admin, t('duplicates.marked_done'))).toBeVisible();

	// the banner links the original; the thread is locked
	await expect(banner(admin)).toContainText(t('duplicates.banner_thread'));
	await expect(banner(admin).getByTestId('duplicate-original')).toHaveText(original!.title);
	await expect(admin.getByTestId('lock-banner')).toBeVisible();
	await banner(admin).getByTestId('duplicate-original').click();
	await expect(admin).toHaveURL(new RegExp(`${original!.url}$`));
	await expect(banner(admin)).toHaveCount(0);
});

test('the author sees the banner, the list’s mark and the alert', async ({ browser }) => {
	const asker = await signedIn(browser, ASKER);
	await asker.goto(repeat!.url);
	await expect(banner(asker)).toBeVisible();
	await expect(asker.getByTestId('lock-banner')).toBeVisible();
	// no moderator menu for the author
	await expect(modMenu(asker)).toHaveCount(0);
	await asker.goto('/c/general');
	await expect(row(asker, repeat!.title).getByTestId('duplicate-chip')).toBeVisible();
	await expect(row(asker, repeat!.title)).not.toContainText(t('lists.closed'));
	await expect(row(asker, original!.title).getByTestId('duplicate-chip')).toHaveCount(0);
	await asker.goto('/notifications');
	const alert = asker
		.getByRole('listitem')
		.filter({ hasText: t('duplicates.notif_duplicate') })
		.first();
	await expect(alert).toContainText(repeat!.title);
	await expect(alert).toContainText(USERS.admin.displayname);
});

test('every layout draws the banner and the list’s mark', async ({ browser }) => {
	const admin = await apiToken(USERS.admin);
	const asker = await signedIn(browser, ASKER);
	try {
		for (const layout of ['classic', 'saha', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(admin, layout);
			await asker.goto(repeat!.url);
			await expect(banner(asker), layout).toContainText(
				t(layout === 'jawab' ? 'duplicates.banner_answer' : 'duplicates.banner_thread')
			);
			await expect(banner(asker).getByTestId('duplicate-original'), layout).toHaveText(
				original!.title
			);
			await asker.goto('/c/general');
			await expect(row(asker, repeat!.title).getByTestId('duplicate-chip'), layout).toBeVisible();
		}
	} finally {
		await setForumLayout(admin, 'default');
	}
});

test('"Not a duplicate" takes the mark off and unlocks the thread', async ({ browser }) => {
	const admin = await signedIn(browser, USERS.admin);
	await admin.goto(repeat!.url);
	await expect(banner(admin)).toBeVisible();
	await modMenu(admin).click();
	await expect(admin.getByRole('menuitem', { name: t('duplicates.mark') })).toHaveCount(0);
	await admin.getByRole('menuitem', { name: t('duplicates.unmark'), exact: true }).click();
	await expect(toast(admin, t('duplicates.unmarked_done'))).toBeVisible();
	await expect(banner(admin)).toHaveCount(0);
	await expect(admin.getByTestId('lock-banner')).toHaveCount(0);
	await admin.goto('/c/general');
	await expect(row(admin, repeat!.title)).toBeVisible();
	await expect(row(admin, repeat!.title).getByTestId('duplicate-chip')).toHaveCount(0);
});
