// Wiki posts (round 2, feature 10), end to end on the installed forum (Default layout): a member
// starts a thread and makes it a wiki from its menu; another member sees the "Wiki" mark, edits
// the text ("Edit the wiki": the text only, no title), and the edit history names both of them
// (the author's original, the other member's wiki edit). In a category where members only read
// (staff start threads and reply), a member sees the mark on a wiki thread but no way to edit it.
// Its own two members and threads; needs only the installed forum.
import type { Browser, Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	apiCreate,
	apiToken,
	captureOnFailure,
	content,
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

const RUN = Date.now().toString(36);
const AUTHOR: User = {
	username: 'e2e_wikiauthor',
	email: 'e2e_wikiauthor@e2e.test',
	displayname: 'Wiki Author'
};
const EDITOR: User = {
	username: 'e2e_wikieditor',
	email: 'e2e_wikieditor@e2e.test',
	displayname: 'Wiki Editor'
};
const EDITED = `Steps collected by the community (${RUN}).`;

let thread: SeededThread | undefined;
let opened: Record<string, Page> = {};

async function signedIn(browser: Browser, user: User): Promise<Page> {
	const page = await newAppPage(browser);
	opened[user.username] = page;
	await loginViaUi(page, user);
	return page;
}

const firstPost = (page: Page) => page.getByTestId('first-post');
const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const badge = (page: Page) => page.getByTestId('wiki-badge');
async function openMenu(page: Page): Promise<void> {
	await firstPost(page)
		.getByRole('button', { name: t('post.more_actions') })
		.click();
}

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, AUTHOR);
	await ensureMember(browser, EDITOR);
	thread = await seedThread(await apiToken(AUTHOR), {
		title: `A community guide ${RUN}`,
		body: 'The first steps, by the author.'
	});
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test('the author makes the thread a wiki from its menu', async ({ browser }) => {
	const page = await signedIn(browser, AUTHOR);
	await page.goto(thread!.url);
	await expect(firstPost(page)).toContainText('The first steps, by the author.');
	await expect(badge(page)).toHaveCount(0);
	await openMenu(page);
	await page.getByRole('menuitem', { name: t('wiki.make'), exact: true }).click();
	await expect(toast(page, t('wiki.made'))).toBeVisible();
	await expect(badge(page)).toBeVisible();
	await expect(badge(page)).toContainText(t('wiki.badge'));
	// the author's menu now offers to stop it, and its own edit is the usual one
	await openMenu(page);
	await expect(page.getByRole('menuitem', { name: t('wiki.unmake'), exact: true })).toBeVisible();
	await expect(page.getByRole('menuitem', { name: t('common.edit'), exact: true })).toBeVisible();
	await expect(page.getByRole('menuitem', { name: t('wiki.edit'), exact: true })).toHaveCount(0);
});

test('another member sees the mark, edits the text, and the history names both', async ({
	browser
}) => {
	const page = await signedIn(browser, EDITOR);
	await page.goto(thread!.url);
	await expect(badge(page)).toBeVisible();
	await openMenu(page);
	// a member who isn't the author: no ordinary edit, no wiki switch, only the wiki edit
	await expect(page.getByRole('menuitem', { name: t('common.edit'), exact: true })).toHaveCount(0);
	await expect(page.getByRole('menuitem', { name: t('wiki.make'), exact: true })).toHaveCount(0);
	await expect(page.getByRole('menuitem', { name: t('wiki.unmake'), exact: true })).toHaveCount(0);
	await page.getByRole('menuitem', { name: t('wiki.edit'), exact: true }).click();
	const first = firstPost(page);
	await expect(first.getByText(t('wiki.edit_hint'))).toBeVisible();
	// the text only: no title, fields or tags
	await expect(first.getByLabel(t('post.title'), { exact: true })).toHaveCount(0);
	await expect(first.getByLabel(t('post.tags'), { exact: true })).toHaveCount(0);
	await first.getByRole('textbox', { name: t('post.body'), exact: true }).fill(EDITED);
	await first.getByRole('button', { name: t('common.save'), exact: true }).click();
	await expect(toast(page, t('wiki.edit_saved'))).toBeVisible();
	await expect(first).toContainText(EDITED);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(thread!.title);

	// the edit history: the editor's wiki edit, then the author's original
	const opens = t('post.history_open', { date: '@' }).split('@')[1];
	await page.getByRole('button', { name: opens }).first().click();
	const history = page.getByRole('dialog', { name: t('post.history_title') });
	const items = history.locator('ol > li');
	await expect(items).toHaveCount(2);
	await expect(items.nth(0)).toContainText(t('post.history_current'));
	await expect(items.nth(0).getByTestId('history-by')).toContainText(EDITOR.displayname);
	await expect(items.nth(0)).toContainText(t('wiki.history_wiki'));
	await expect(items.nth(0)).toContainText(EDITED);
	await expect(items.nth(1)).toContainText(t('post.history_original'));
	await expect(items.nth(1).getByTestId('history-by')).toContainText(AUTHOR.displayname);
	await expect(items.nth(1)).toContainText('The first steps, by the author.');
});

test('in a category where members only read, a member sees the mark and no way to edit', async ({
	browser
}) => {
	// the admin's wiki thread in Announcements (staff start threads and reply there)
	const [rec] = await apiCreate(await apiToken(USERS.admin), [
		content('c/pubstaff/announcements', 'auto', 'thread_announcement', {
			title: `Staff wiki ${RUN}`,
			body: 'Only staff edit this one.',
			tags: [],
			deleted: false,
			accepted_reply: null,
			poll: null,
			fields: {},
			wiki: true
		})
	]);
	const page = await signedIn(browser, EDITOR);
	await page.goto(`/t/announcements/${rec.shortname}`);
	await expect(firstPost(page)).toContainText('Only staff edit this one.');
	await expect(badge(page)).toBeVisible();
	await openMenu(page);
	await expect(page.getByRole('menuitem', { name: t('post.report'), exact: true })).toBeVisible();
	await expect(page.getByRole('menuitem', { name: t('wiki.edit'), exact: true })).toHaveCount(0);
	await expect(page.getByRole('menuitem', { name: t('common.edit'), exact: true })).toHaveCount(0);
});

test('every layout shows the mark and offers the wiki edit, in English and Arabic', async ({
	browser
}) => {
	const admin = await apiToken(USERS.admin);
	const page = await signedIn(browser, EDITOR);
	try {
		for (const layout of ['classic', 'saha', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(admin, layout);
			await page.goto(thread!.url);
			await expect(firstPost(page), layout).toContainText(EDITED);
			await expect(badge(page), layout).toBeVisible();
			await openMenu(page);
			await expect(
				page.getByRole('menuitem', { name: t('wiki.edit'), exact: true }),
				layout
			).toBeVisible();
			await page.keyboard.press('Escape');
		}
		// right to left: the mark and the item in Arabic
		await setForumLayout(admin, 'default');
		const ar = await newAppPage(browser, { locale: 'ar' });
		opened.ar = ar;
		await loginViaUi(ar, EDITOR, 'ar');
		await ar.goto(thread!.url);
		await expect(badge(ar)).toContainText(t('wiki.badge', {}, 'ar'));
		await firstPost(ar)
			.getByRole('button', { name: t('post.more_actions', {}, 'ar') })
			.click();
		await expect(
			ar.getByRole('menuitem', { name: t('wiki.edit', {}, 'ar'), exact: true })
		).toBeVisible();
	} finally {
		await setForumLayout(admin, 'default');
	}
});
