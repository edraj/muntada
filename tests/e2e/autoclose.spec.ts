// Auto-close, end to end without Montada's plugins (the montada_jobs plugin's closing is proven
// against dmart by tests/integration/autoclose.int.test.ts): the admin sets a category to close
// threads after 30 days on its page, which says the server plugin isn't running; a thread the
// plugin closed (its mark written here through the API) says why in every layout, in English and
// Arabic; a moderator reopening it from the thread's menu takes the mark away; the moderation log
// names an automatic close's days. The spec makes its own category and removes it when done.
import type { Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	apiRequest,
	captureOnFailure,
	content,
	DMART_URL,
	deleteCategoryEntries,
	expect,
	freshPublicMinute,
	globalAdminToken,
	newAppPage,
	setForumLayout,
	seedThread,
	SPACE,
	t,
	test,
	type Json
} from './fixtures';

const RUN = Date.now().toString(36);
const CAT = { key: `autoclose${RUN}`, name: `Quiet room ${RUN}` };
/** The category the admin makes through the new-category form. */
const MADE = { key: `autoclosenew${RUN}`, name: `Slow room ${RUN}` };

let opened: Record<string, Page> = {};

async function makeCategory(): Promise<void> {
	const root = await globalAdminToken();
	const folder = {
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
	};
	const entry = content('categories', CAT.key, 'category', {
		key: CAT.key,
		name: { en: CAT.name },
		description: {},
		icon: 'folder',
		color: '#0369a1',
		order: 9400,
		parent: null,
		post_types: ['discussion'],
		tier: 'pub'
	});
	for (const r of [folder, entry]) {
		const j = await apiRequest(root, 'create', [r]);
		expect(j.status, JSON.stringify(j.error ?? null)).toBe('success');
	}
}

async function stored(subpath: string, shortname: string): Promise<Json> {
	const root = await globalAdminToken();
	const res = await fetch(
		`${DMART_URL}/managed/entry/content/${SPACE}/${subpath}/${shortname}?retrieve_json_payload=true`,
		{ headers: { authorization: `Bearer ${root}` } }
	);
	const j = (await res.json()) as { payload?: { body?: Json } };
	return j.payload?.body ?? {};
}

/** What the montada_jobs plugin writes when it closes a thread. */
async function markClosed(subpath: string, shortname: string, days: number): Promise<void> {
	const r = await apiRequest(await globalAdminToken(), 'patch', [
		{
			resource_type: 'content',
			subpath,
			shortname,
			attributes: {
				payload: {
					content_type: 'json',
					body: { locked: true, closed_reason: 'auto', closed_days: days }
				}
			}
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

test.beforeAll(async () => {
	await makeCategory();
});

test.afterAll(async () => {
	const root = await globalAdminToken();
	await setForumLayout(root, 'default');
	await deleteCategoryEntries(root, [CAT.key, MADE.key]);
	for (const key of [CAT.key, MADE.key])
		await apiRequest(root, 'delete', [
			{ resource_type: 'folder', subpath: 'c/pub', shortname: key, attributes: {} }
		]);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

test('the admin sets a category to close threads after 30 days; the form says the plugin isn’t running', async ({
	adminPage
}) => {
	opened.admin = adminPage;
	await adminPage.goto(`/admin/categories/${CAT.key}`);
	const field = adminPage.getByLabel(t('autoclose.field'), { exact: true });
	await expect(field).toHaveValue('');
	// Never, then the offered days
	await expect(field.locator('option')).toHaveText([
		t('autoclose.off'),
		...[7, 14, 30, 60, 90, 180, 365].map((d) => t('autoclose.days', { count: d, n: d }))
	]);
	// no montada_jobs in this run: said under the select, which still saves
	await expect(adminPage.getByTestId('auto-close-needs-plugin')).toHaveText(
		t('autoclose.needs_plugin')
	);
	await field.selectOption('30');
	const save = adminPage.locator('form').getByRole('button', { name: t('customize.save') });
	await save.click();
	await expect(toast(adminPage, t('customize.category_saved'))).toBeVisible();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	expect((await stored('categories', CAT.key)).auto_close_days).toBe(30);

	// and back to never: taken away
	await adminPage.goto(`/admin/categories/${CAT.key}`);
	await expect(field).toHaveValue('30');
	await field.selectOption('');
	await save.click();
	await expect(toast(adminPage, t('customize.category_saved'))).toBeVisible();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	expect((await stored('categories', CAT.key)).auto_close_days ?? null).toBeNull();

	// a new category starts at Never, and takes a setting from the start
	await adminPage.goto('/admin/categories/new');
	const form = adminPage.getByRole('main').locator('form').first();
	await expect(field).toHaveValue('');
	await form.getByLabel(t('customize.field_key'), { exact: true }).fill(MADE.key);
	await form
		.getByRole('group', { name: t('customize.field_name'), exact: true })
		.getByLabel(t('customize.lang_en'), { exact: true })
		.fill(MADE.name);
	await field.selectOption('14');
	await form.getByRole('button', { name: t('customize.create'), exact: true }).click();
	await expect(toast(adminPage, t('customize.category_created'))).toBeVisible();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	expect((await stored('categories', MADE.key)).auto_close_days).toBe(14);
});

test('a thread auto-close closed says why in every layout and in Arabic; a moderator reopens it', async ({
	browser,
	adminPage
}, testInfo) => {
	await freshPublicMinute(testInfo);
	const root = await globalAdminToken();
	const thread = await seedThread(root, { title: `Gone quiet ${RUN}`, category: CAT.key });
	const manual = await seedThread(root, { title: `Locked by hand ${RUN}`, category: CAT.key });
	await markClosed(thread.subpath, thread.shortname, 30);
	const lock = await apiRequest(root, 'patch', [
		{
			resource_type: 'content',
			subpath: manual.subpath,
			shortname: manual.shortname,
			attributes: { payload: { content_type: 'json', body: { locked: true } } }
		}
	]);
	expect(lock.status).toBe('success');

	const visitor = await newAppPage(browser);
	opened.visitor = visitor;
	const banner = visitor.getByTestId('lock-banner');
	const why = t('autoclose.banner', { count: 30, n: 30 });
	try {
		for (const layout of ['default', 'classic', 'saha', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(root, layout);
			await visitor.goto(thread.url);
			await expect(banner, layout).toHaveText(why);
			await expect(banner, layout).toHaveAttribute('data-reason', 'auto');
			// a moderator's own lock reads as before
			await visitor.goto(manual.url);
			await expect(banner, layout).toHaveText(t('front.locked_banner'));
			await expect(banner, layout).not.toHaveAttribute('data-reason');
		}
	} finally {
		await setForumLayout(root, 'default');
	}

	// in Arabic, right to left
	const ar = await newAppPage(browser, { locale: 'ar' });
	opened.ar = ar;
	await ar.goto(thread.url);
	await expect(ar.locator('html')).toHaveAttribute('dir', 'rtl');
	await expect(ar.getByTestId('lock-banner')).toHaveText(
		t('autoclose.banner', { count: 30, n: 30 }, 'ar')
	);

	// a moderator reopens it from the thread's menu: the mark goes with the lock
	opened.admin = adminPage;
	await adminPage.goto(thread.url);
	await expect(adminPage.getByTestId('lock-banner')).toHaveText(why);
	await adminPage.getByTestId('mod-menu').first().click();
	await adminPage.getByRole('menuitem', { name: t('moderation.unlock') }).click();
	await expect(toast(adminPage, t('moderation.unlocked_done'))).toBeVisible();
	await expect
		.poll(async () => {
			const b = await stored(thread.subpath, thread.shortname);
			return { locked: b.locked, reason: b.closed_reason ?? null, days: b.closed_days ?? null };
		})
		.toEqual({ locked: false, reason: null, days: null });
	await adminPage.reload();
	await expect(adminPage.getByTestId('first-post')).toBeVisible();
	await expect(adminPage.getByTestId('lock-banner')).toHaveCount(0);
});

test('the moderation log names an automatic close’s days', async ({ adminPage }) => {
	opened.admin = adminPage;
	const root = await globalAdminToken();
	const thread = await seedThread(root, { title: `Logged close ${RUN}`, category: CAT.key });
	const r = await apiRequest(root, 'create', [
		content('modlog', 'auto', 'mod_log', {
			action: 'lock',
			member: null,
			target: { subpath: `/${thread.subpath}`, shortname: thread.shortname },
			title: thread.title,
			category: CAT.key,
			reason: '',
			detail: { auto: true, days: 90 },
			private: false
		})
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
	await adminPage.goto('/admin/moderation');
	await adminPage.getByTestId('open-modlog').click();
	const entry = adminPage.getByTestId('modlog-entry').filter({ hasText: thread.title });
	await expect(entry).toHaveAttribute('data-action', 'lock');
	await expect(entry.getByTestId('modlog-auto-close')).toHaveText(
		t('autoclose.modlog_detail', { count: 90, n: 90 })
	);
});
