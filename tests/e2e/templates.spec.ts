// Post templates, end to end: the admin gives a category a starting text for new threads on its
// own page; a member who picks that category in the new-thread form finds the body filled in,
// with a note naming the category; switching category swaps an untouched starting text (and
// empties it for a category without one) but never the member's own text; Clear empties it. A
// restored draft wins over the starting text, and an untouched one is nothing a draft keeps.
// The spec makes its own two categories (unique to the run) and removes them when done.
import type { Locator, Page } from '@playwright/test';
import {
	apiRequest,
	captureOnFailure,
	content,
	deleteCategoryEntries,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	markdownOf,
	newAppPage,
	t,
	test,
	USERS
} from './fixtures';

/** Makes this run's categories unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
const BUGS = { key: `tplbugs${RUN}`, name: `Bug reports ${RUN}` };
const IDEAS = { key: `tplideas${RUN}`, name: `Ideas ${RUN}` };
const BUG = '## Steps to reproduce\n\n1. \n\n## What happened\n';
const IDEA = '## The idea\n\n## Who it helps\n';

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};

/** A public, Discussion-only category: its thread folder and its entry, as the global admin. */
async function makeCategory(c: { key: string; name: string }, order: number): Promise<void> {
	const root = await globalAdminToken();
	const folder = {
		resource_type: 'folder',
		subpath: 'c/pub',
		shortname: c.key,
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
	};
	const entry = content('categories', c.key, 'category', {
		key: c.key,
		name: { en: c.name },
		description: {},
		icon: 'folder',
		color: '#0369a1',
		order,
		parent: null,
		post_types: ['discussion'],
		tier: 'pub'
	});
	for (const r of [folder, entry]) {
		const j = await apiRequest(root, 'create', [r]);
		expect(j.status, JSON.stringify(j.error ?? null)).toBe('success');
	}
}

async function removeCategory(key: string): Promise<void> {
	const root = await globalAdminToken();
	await deleteCategoryEntries(root, [key]);
	await apiRequest(root, 'delete', [
		{ resource_type: 'folder', subpath: 'c/pub', shortname: key, attributes: {} }
	]);
}

/** A light update of the category's stored body (dmart merges `body` in). */
async function setTemplate(key: string, template: string | null): Promise<void> {
	const r = await apiRequest(await globalAdminToken(), 'update', [
		{
			resource_type: 'content',
			subpath: 'categories',
			shortname: key,
			attributes: { payload: { content_type: 'json', body: { template } } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, USERS.carol);
	await makeCategory(BUGS, 9300);
	await makeCategory(IDEAS, 9310);
});

test.afterAll(async () => {
	await removeCategory(BUGS.key);
	await removeCategory(IDEAS.key);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const bodyBox = (page: Page) => page.getByRole('textbox', { name: t('post.body'), exact: true });
const note = (page: Page) => page.getByTestId('template-note');
const pick = (page: Page, key: string) =>
	page.getByLabel(t('post.category'), { exact: true }).selectOption(key);
const body = (box: Locator) => expect.poll(() => markdownOf(box));

async function carolOn(browser: Parameters<typeof newAppPage>[0], path: string): Promise<Page> {
	const page = await newAppPage(browser);
	opened.carol = page;
	await loginViaUi(page, USERS.carol);
	await page.goto(path);
	return page;
}

test('the admin sets a starting text; picking the category fills the body, switching swaps it, Clear empties it', async ({
	adminPage,
	browser
}) => {
	opened.admin = adminPage;
	await adminPage.goto(`/admin/categories/${BUGS.key}`);
	const field = adminPage.getByLabel(t('templates.field'), { exact: true });
	await expect(field).toHaveValue('');
	await field.fill(BUG);
	await adminPage
		.locator('form')
		.getByRole('button', { name: t('customize.save'), exact: true })
		.click();
	await expect(toast(adminPage, t('customize.category_saved'))).toBeVisible();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	// it was stored
	await adminPage.goto(`/admin/categories/${BUGS.key}`);
	await expect(field).toHaveValue(BUG);
	await setTemplate(IDEAS.key, IDEA);

	const carol = await carolOn(browser, '/new');
	const box = bodyBox(carol);
	await expect(box).toBeVisible();
	await body(box).toBe('');
	await expect(note(carol)).toHaveCount(0);

	await pick(carol, BUGS.key);
	await body(box).toBe(BUG);
	await expect(note(carol)).toContainText(t('templates.from', { category: BUGS.name }));

	// an untouched starting text follows the category
	await pick(carol, IDEAS.key);
	await body(box).toBe(IDEA);
	await expect(note(carol)).toContainText(t('templates.from', { category: IDEAS.name }));
	// a category without one empties it
	await pick(carol, 'general');
	await body(box).toBe('');
	await expect(note(carol)).toHaveCount(0);

	// Clear empties it, and the caret is in the body
	await pick(carol, BUGS.key);
	await body(box).toBe(BUG);
	await note(carol)
		.getByRole('button', { name: t('templates.clear_label') })
		.click();
	await body(box).toBe('');
	await expect(note(carol)).toHaveCount(0);
	await expect(box).toBeFocused();

	// the member's own text is never replaced
	await box.fill('My own words');
	await pick(carol, IDEAS.key);
	await body(box).toBe('My own words');
	await expect(note(carol)).toHaveCount(0);
});

test('a restored draft wins over the starting text; an untouched one is not a draft', async ({
	browser
}) => {
	await setTemplate(BUGS.key, BUG);
	const path = `/new?category=${BUGS.key}`;
	const carol = await carolOn(browser, path);
	const box = bodyBox(carol);
	await body(box).toBe(BUG);
	await expect(note(carol)).toBeVisible();

	// nothing typed: coming back is a fresh form, not a restored draft
	await carol.waitForTimeout(1000);
	await carol.reload();
	await body(box).toBe(BUG);
	await expect(carol.getByTestId('draft-note')).toHaveCount(0);

	// a title kept with the untouched starting text: the draft comes back with it filled in again
	const title = `Crash on save ${RUN}`;
	await carol.getByLabel(t('post.title'), { exact: true }).fill(title);
	await expect
		.poll(() => carol.evaluate((s) => JSON.stringify(localStorage).includes(s), title))
		.toBe(true);
	await carol.reload();
	await expect(carol.getByTestId('draft-note')).toBeVisible();
	await expect(carol.getByLabel(t('post.title'), { exact: true })).toHaveValue(title);
	await body(box).toBe(BUG);
	await expect(note(carol)).toBeVisible();

	// the member's own body is what the draft restores, even in a category with a starting text
	const own = `${BUG}It crashes on save.`;
	await box.fill(own);
	await expect
		.poll(() => carol.evaluate(() => JSON.stringify(localStorage).includes('It crashes on save.')))
		.toBe(true);
	await carol.reload();
	await expect(carol.getByTestId('draft-note')).toBeVisible();
	await body(box).toBe(own);
	await expect(note(carol)).toHaveCount(0);

	// discarding the draft starts over: the starting text again
	await carol
		.getByTestId('draft-note')
		.getByRole('button', { name: t('post.draft_discard') })
		.click();
	await body(box).toBe(BUG);
	await expect(note(carol)).toBeVisible();
	await expect(carol.getByLabel(t('post.title'), { exact: true })).toHaveValue('');
});
