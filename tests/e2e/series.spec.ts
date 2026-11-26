// Thread series (round 3, feature 8), end to end on the installed forum: the author puts three of
// their threads (two public, one in a members-only category) into a new series from the opening
// post's menu, then into it; a visitor sees the parts it can read, numbered among them, with
// Previous / Next; every layout shows the box (Arabic too); the author renames the series, puts
// its threads in another order and takes one out from the box; a forum admin deletes it.
// Its own member, threads and members-only category (removed when it is done); it switches the
// forum's layout through every layout and puts Default back.
import type { Browser, Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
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
	seedThread,
	setForumLayout,
	t,
	tPattern,
	test,
	USERS,
	type SeededThread,
	type User
} from './fixtures';

test.describe.configure({ mode: 'serial' });

const RUN = Date.now().toString(36);
const AUTHOR: User = {
	username: 'e2e_seriesauthor',
	email: 'e2e_seriesauthor@e2e.test',
	displayname: 'Series Author'
};
const TITLE = `Home networking ${RUN}`;
const RENAMED = `Home networking, revised ${RUN}`;
const LOUNGE = `series_lounge_${RUN}`.slice(0, 64);

let t1: SeededThread, t2: SeededThread, t3: SeededThread;
let opened: Page[] = [];

const ok = (r: Record<string, unknown>) =>
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

async function signedIn(browser: Browser, user: User, locale: 'en' | 'ar' = 'en'): Promise<Page> {
	const page = await newAppPage(browser, { locale });
	opened.push(page);
	await loginViaUi(page, user, locale);
	return page;
}
async function visitor(browser: Browser): Promise<Page> {
	const page = await newAppPage(browser);
	opened.push(page);
	return page;
}

const box = (page: Page) => page.getByTestId('series-box');
const partText = (n: number, total: number) => t('series.part_of', { n, total });
const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const parts = (page: Page) => box(page).getByRole('listitem');

/** "Add to series" from the opening post's menu. */
async function openAdd(page: Page): Promise<void> {
	await page
		.getByTestId('first-post')
		.getByRole('button', { name: t('post.more_actions') })
		.click();
	await page.getByRole('menuitem', { name: t('series.add'), exact: true }).click();
	await expect(page.getByRole('dialog')).toContainText(t('series.add_title'));
}

test.beforeAll(async ({ browser }, testInfo) => {
	// a visitor reads several thread pages, in every layout: on a /public minute of its own after
	// the specs before it (playwright.config.ts ROUND3_PROJECTS)
	if (!process.env.E2E_ROUND3_ALONE) await freshPublicMinute(testInfo);
	await ensureMember(browser, AUTHOR);
	const root = await globalAdminToken();
	ok(
		await apiRequest(root, 'create', [
			{
				resource_type: 'folder',
				subpath: 'c/mem',
				shortname: LOUNGE,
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
			content('categories', LOUNGE, 'category', {
				key: LOUNGE,
				name: { en: 'Series lounge' },
				description: {},
				icon: 'folder',
				color: '#0369a1',
				order: 9500,
				parent: null,
				post_types: ['discussion'],
				tier: 'mem'
			})
		])
	);
	const token = await apiToken(AUTHOR);
	t1 = await seedThread(token, { title: `Part one: the router ${RUN}` });
	t2 = await seedThread(token, { title: `Part two: the cables ${RUN}` });
	t3 = await seedThread(token, {
		title: `Part three, for members ${RUN}`,
		category: LOUNGE,
		tier: 'mem'
	});
});

test.afterAll(async () => {
	const root = await globalAdminToken();
	await apiRequest(root, 'delete', [
		{
			resource_type: 'content',
			subpath: `c/mem/${LOUNGE}`,
			shortname: t3.shortname,
			attributes: {}
		}
	]);
	await apiRequest(root, 'delete', [
		{ resource_type: 'folder', subpath: 'c/mem', shortname: LOUNGE, attributes: {} },
		{ resource_type: 'content', subpath: 'categories', shortname: LOUNGE, attributes: {} }
	]);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, Object.fromEntries(opened.map((p, i) => [`page${i}`, p])));
	for (const page of opened) await page.context().close();
	opened = [];
});

test('the author starts a series from a thread’s menu, then adds two more threads to it', async ({
	browser
}) => {
	const page = await signedIn(browser, AUTHOR);
	await page.goto(t1.url);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(t1.title);
	await expect(box(page)).toHaveCount(0);

	// no series yet: the dialog goes straight to a new one, and asks for a title
	await openAdd(page);
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('radio', { name: t('series.new') })).toBeChecked();
	await dialog.getByRole('button', { name: t('series.add_submit'), exact: true }).click();
	await expect(dialog.getByText(t('series.title_empty'))).toBeVisible();
	await dialog.getByLabel(t('series.title_label')).fill(TITLE);
	await dialog.getByRole('button', { name: t('series.add_submit'), exact: true }).click();
	await expect(toast(page, t('series.added', { title: TITLE }))).toBeVisible();
	await expect(box(page)).toContainText(TITLE);
	await expect(box(page).getByTestId('series-part')).toHaveText(partText(1, 1));
	// in a series now: the menu offers it no more
	await page
		.getByTestId('first-post')
		.getByRole('button', { name: t('post.more_actions') })
		.click();
	await expect(page.getByRole('menuitem', { name: t('common.edit'), exact: true })).toBeVisible();
	await expect(page.getByRole('menuitem', { name: t('series.add'), exact: true })).toHaveCount(0);
	await page.keyboard.press('Escape');

	// the next two threads join it at the end
	for (const [thread, n] of [
		[t2, 2],
		[t3, 3]
	] as const) {
		await page.goto(thread.url);
		await expect(page.getByRole('heading', { level: 1 })).toContainText(thread.title);
		await openAdd(page);
		await page.getByRole('dialog').getByRole('radio', { name: TITLE }).check();
		await page
			.getByRole('dialog')
			.getByRole('button', { name: t('series.add_submit'), exact: true })
			.click();
		await expect(toast(page, t('series.added', { title: TITLE }))).toBeVisible();
		await expect(box(page).getByTestId('series-part')).toHaveText(partText(n, n));
	}
	await expect(parts(page)).toHaveText([
		new RegExp(t1.title),
		new RegExp(t2.title),
		new RegExp(t3.title)
	]);
	await expect(box(page).getByRole('link', { name: t3.title })).toHaveAttribute(
		'aria-current',
		'page'
	);
	await expect(box(page).getByTestId('series-next')).toHaveCount(0);
	await box(page).getByTestId('series-prev').click();
	await expect(page).toHaveURL(new RegExp(`${t2.url}$`));
	await expect(box(page).getByTestId('series-part')).toHaveText(partText(2, 3));
});

test('a visitor sees the parts it can read, numbered among them, with Previous and Next', async ({
	browser
}) => {
	const page = await visitor(browser);
	await page.goto(t2.url);
	await expect(box(page).getByTestId('series-part')).toHaveText(partText(2, 2));
	await expect(parts(page)).toHaveText([new RegExp(t1.title), new RegExp(t2.title)]);
	await expect(box(page)).not.toContainText(t3.title);
	await expect(box(page).getByTestId('series-next')).toHaveCount(0);
	// nothing to edit or delete
	await expect(box(page).getByRole('button')).toHaveCount(0);
	await box(page).getByTestId('series-prev').click();
	await expect(page).toHaveURL(new RegExp(`${t1.url}$`));
	await expect(box(page).getByTestId('series-part')).toHaveText(partText(1, 2));
	await expect(box(page).getByTestId('series-next')).toHaveAccessibleName(
		t('series.next_label', { title: t2.title })
	);
});

test('every layout shows the box, and Arabic reads it right to left', async ({ browser }) => {
	const admin = await apiToken(USERS.admin);
	const page = await visitor(browser);
	try {
		for (const layout of ['classic', 'saha', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(admin, layout);
			await page.goto(t2.url);
			await expect(page.getByTestId('first-post'), layout).toBeVisible();
			await expect(box(page).getByTestId('series-part'), layout).toHaveText(partText(2, 2));
			await expect(box(page), layout).toContainText(TITLE);
			await expect(box(page).getByTestId('series-prev'), layout).toBeVisible();
		}
	} finally {
		await setForumLayout(admin, 'default');
	}
	const ar = await signedIn(browser, AUTHOR, 'ar');
	await ar.goto(t2.url);
	await expect(ar.locator('html')).toHaveAttribute('dir', 'rtl');
	await expect(box(ar).getByTestId('series-part')).toHaveText(
		tPattern('series.part_of', ['n', 'total'], {}, 'ar')
	);
	await expect(box(ar)).toContainText(t('series.label', {}, 'ar'));
	await expect(box(ar).getByTestId('series-next')).toContainText(t('series.next', {}, 'ar'));
});

test('the author renames the series, puts its threads in order and takes one out', async ({
	browser
}) => {
	const page = await signedIn(browser, AUTHOR);
	await page.goto(t1.url);
	await expect(box(page).getByTestId('series-part')).toHaveText(partText(1, 3));
	await box(page)
		.getByRole('button', { name: t('series.edit') })
		.click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText(t('series.edit_title'));
	const rows = dialog.getByTestId('series-edit-part');
	await expect(rows).toHaveText([new RegExp(t1.title), new RegExp(t2.title), new RegExp(t3.title)]);
	await dialog.getByRole('button', { name: t('series.move_up', { title: t3.title }) }).click();
	await expect(rows).toHaveText([new RegExp(t1.title), new RegExp(t3.title), new RegExp(t2.title)]);
	await dialog.getByRole('button', { name: t('series.remove', { title: t2.title }) }).click();
	await expect(rows).toHaveCount(2);
	await dialog.getByLabel(t('series.title_label')).fill(RENAMED);
	await dialog.getByRole('button', { name: t('common.save'), exact: true }).click();
	await expect(toast(page, t('series.saved'))).toBeVisible();
	await expect(dialog).toHaveCount(0);
	await expect(box(page)).toContainText(RENAMED);
	await expect(box(page).getByTestId('series-part')).toHaveText(partText(1, 2));
	await expect(parts(page)).toHaveText([new RegExp(t1.title), new RegExp(t3.title)]);

	// the thread taken out shows no box, and its menu offers "Add to series" again
	await page.goto(t2.url);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(t2.title);
	await page
		.getByTestId('first-post')
		.getByRole('button', { name: t('post.more_actions') })
		.click();
	await expect(page.getByRole('menuitem', { name: t('series.add'), exact: true })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(box(page)).toHaveCount(0);
});

test('a forum admin deletes the series; its threads stay', async ({ browser }) => {
	const page = await signedIn(browser, USERS.admin);
	await page.goto(t1.url);
	await expect(box(page)).toContainText(RENAMED);
	// not the author's: no editing, only the delete
	await expect(box(page).getByRole('button', { name: t('series.edit') })).toHaveCount(0);
	await box(page)
		.getByRole('button', { name: t('series.delete') })
		.click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText(t('series.delete_confirm', { title: RENAMED }));
	await dialog.getByRole('button', { name: t('series.delete') }).click();
	await expect(toast(page, t('series.deleted'))).toBeVisible();
	await expect(box(page)).toHaveCount(0);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(t1.title);
	await page.goto(t3.url);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(t3.title);
	await expect(box(page)).toHaveCount(0);
});
