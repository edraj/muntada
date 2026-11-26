// Spec §10/§13/§16: the admin promotes a moderator, creates a staff category and turns on
// email-code sign-in; the moderator (signed in with a code) pins, locks and moves the member's
// thread; the admin's theme change reaches an open session live; require-login goes on and,
// through the elevated csdmart sign-in, off again; a banned member can no longer sign in.
// The back office's categories and post types: new and edited ones on pages of their own,
// "leave this page?" for unsaved edits, and lists paged 20 top-level categories at a time.
import type { Locator, Page } from '@playwright/test';
import {
	accountMenu,
	ALICE_THREAD,
	captureOnFailure,
	deleteCategoryEntries,
	expect,
	loginViaUi,
	loginWithCodeViaUi,
	newAppPage,
	pageToken,
	png,
	rail,
	secrets,
	seedCategoryEntries,
	t,
	test,
	userPassword,
	USERS
} from './fixtures';

test.describe.configure({ mode: 'serial' });

const STAFF_ROOM = {
	key: 'staff_room',
	name: 'Staff room',
	description: 'Where the moderators talk things over.'
};
const NOTE_TYPE = { key: 'e2e_note', label: 'Note' };
const NEW_PRIMARY = '#be123c';

let alice: Page | undefined;
let bob: Page | undefined;
let visitor: Page | undefined;
let admin: Page | undefined;
let threadUrl = '';

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => captureOnFailure(testInfo, { alice, bob, visitor, admin }));
test.afterAll(async () => {
	for (const p of [alice, bob, visitor]) await p?.context().close();
});

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const userRow = (page: Page, user: string) =>
	page.locator(`[data-testid="user-row"][data-user="${user}"]`);
const modMenu = (page: Page) => page.getByTestId('first-post').getByTestId('mod-menu');
const categoryRow = (page: Page, key: string) => page.locator(`li#category-${key}`);
const topLevelRows = (page: Page) => page.locator('li[data-depth="0"]');
const formField = (page: Page, group: string, lang = t('customize.lang_en')) =>
	page.locator('form').getByRole('group', { name: group }).getByLabel(lang, { exact: true });
const primary = (page: Page) =>
	page.evaluate(() =>
		getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
	);

test('the admin promotes the second member to moderator', async ({ adminPage }) => {
	admin = adminPage;
	await adminPage.goto('/admin/users');
	const row = userRow(adminPage, USERS.bob.username);
	await expect(row).toContainText(t('admin.users_role_member'));
	await row
		.getByRole('button', { name: t('admin.users_actions_for', { name: USERS.bob.displayname }) })
		.click();
	await adminPage.getByRole('menuitem', { name: t('admin.users_make_moderator') }).click();
	await adminPage.getByRole('button', { name: t('admin.users_role_confirm') }).click();
	await expect(
		toast(
			adminPage,
			t('admin.users_role_done', {
				name: USERS.bob.displayname,
				role: t('admin.users_role_moderator')
			})
		)
	).toBeVisible();
	await adminPage.reload();
	await expect(row).toContainText(t('admin.users_role_moderator'));
});

test('the admin creates a staff-only category that takes questions', async ({ adminPage }) => {
	admin = adminPage;
	await adminPage.goto('/admin/categories');
	// "New category" is a link to a page of its own
	await adminPage.getByRole('link', { name: t('customize.category_new') }).click();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories/new');
	await expect(
		adminPage.getByRole('heading', { level: 1, name: t('customize.category_new') })
	).toBeVisible();
	const form = adminPage.locator('form');
	await form.getByLabel(t('customize.field_key'), { exact: true }).fill(STAFF_ROOM.key);
	await formField(adminPage, t('customize.field_name')).fill(STAFF_ROOM.name);
	await form.getByRole('checkbox', { name: 'Question', exact: true }).check();
	await form.getByRole('radio', { name: new RegExp(`^${t('common.tier_staff')}`) }).check({
		force: true
	});
	await form.getByRole('button', { name: t('customize.create'), exact: true }).click();
	await expect(toast(adminPage, t('customize.category_created'))).toBeVisible();

	// back on the list, which shows the new category
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	const item = categoryRow(adminPage, STAFF_ROOM.key);
	await expect(item).toContainText(STAFF_ROOM.name);
	await expect(item).toContainText(t('common.tier_staff'));
	await expect(item).toContainText('Question');
});

test('the admin edits a category on its own page', async ({ adminPage }) => {
	admin = adminPage;
	await adminPage.goto('/admin/categories');
	await categoryRow(adminPage, STAFF_ROOM.key)
		.getByRole('link', { name: t('customize.category_edit', { name: STAFF_ROOM.name }) })
		.click();
	await adminPage.waitForURL((u) => u.pathname === `/admin/categories/${STAFF_ROOM.key}`);
	await expect(
		adminPage.getByRole('heading', {
			level: 1,
			name: t('customize.category_edit', { name: STAFF_ROOM.name })
		})
	).toBeVisible();
	const description = formField(adminPage, t('customize.field_description'));
	await description.fill(STAFF_ROOM.description);
	await adminPage
		.locator('form')
		.getByRole('button', { name: t('customize.save'), exact: true })
		.click();
	await expect(toast(adminPage, t('customize.category_saved'))).toBeVisible();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	await expect(categoryRow(adminPage, STAFF_ROOM.key)).toBeVisible();

	// the edit was stored
	await adminPage.goto(`/admin/categories/${STAFF_ROOM.key}`);
	await expect(description).toHaveValue(STAFF_ROOM.description);
});

const loadedWidth = (img: Locator) =>
	img.evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : -1));
const PICTURE_ROOM = { key: 'picture_room', name: 'Picture room' };
const picturePicker = (page: Page) => page.locator('form').getByLabel(t('customize.field_picture'));
const editCategory = async (page: Page, key: string, name: string) => {
	await page.goto('/admin/categories');
	await categoryRow(page, key)
		.getByRole('link', { name: t('customize.category_edit', { name }) })
		.click();
	await page.waitForURL((u) => u.pathname === `/admin/categories/${key}`);
};
const deletePictureRoom = async (page: Page) =>
	deleteCategoryEntries(await pageToken(page), [PICTURE_ROOM.key]);

test('the admin gives a category a picture, replaces it and removes it', async ({ adminPage }) => {
	admin = adminPage;
	const form = adminPage.locator('form');
	const save = form.getByRole('button', { name: t('customize.save'), exact: true });
	try {
		await adminPage.goto('/admin/categories/new');
		await form.getByLabel(t('customize.field_key'), { exact: true }).fill(PICTURE_ROOM.key);
		await formField(adminPage, t('customize.field_name')).fill(PICTURE_ROOM.name);
		await form.getByRole('checkbox', { name: 'Question', exact: true }).check();
		await picturePicker(adminPage).setInputFiles({
			name: 'pic.png',
			mimeType: 'image/png',
			buffer: png(24, [200, 30, 30])
		});
		await expect(form.locator('img')).toBeVisible();
		await form.getByRole('button', { name: t('customize.create'), exact: true }).click();
		await expect(toast(adminPage, t('customize.category_created'))).toBeVisible();

		await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
		const image = categoryRow(adminPage, PICTURE_ROOM.key).locator('img');
		await expect(image).toBeVisible();
		await expect.poll(() => loadedWidth(image)).toBe(24);
		const first = await image.getAttribute('src');
		expect(first).toContain(`/categories/${PICTURE_ROOM.key}/picture.`);

		// replace it
		await editCategory(adminPage, PICTURE_ROOM.key, PICTURE_ROOM.name);
		await expect(form.locator('img')).toBeVisible();
		await picturePicker(adminPage).setInputFiles({
			name: 'pic2.png',
			mimeType: 'image/png',
			buffer: png(24, [30, 30, 200])
		});
		await save.click();
		await expect(toast(adminPage, t('customize.category_saved'))).toBeVisible();
		await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
		await expect(categoryRow(adminPage, PICTURE_ROOM.key).locator('img')).toBeVisible();
		await expect
			.poll(() => loadedWidth(categoryRow(adminPage, PICTURE_ROOM.key).locator('img')))
			.toBe(24);
		await expect
			.poll(() => categoryRow(adminPage, PICTURE_ROOM.key).locator('img').getAttribute('src'))
			.not.toBe(first);

		// remove it
		await editCategory(adminPage, PICTURE_ROOM.key, PICTURE_ROOM.name);
		await form.getByRole('button', { name: t('customize.picture_remove') }).click();
		await save.click();
		await expect(toast(adminPage, t('customize.category_saved'))).toBeVisible();
		await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
		const row = categoryRow(adminPage, PICTURE_ROOM.key);
		await expect(row).toBeVisible();
		await expect(row.locator('img')).toHaveCount(0);
		await expect(row.getByTestId('category-icon').locator('svg')).toBeVisible();
	} finally {
		await deletePictureRoom(adminPage);
	}
});

test('a refused or failed picture leaves the category saved and says so', async ({ adminPage }) => {
	admin = adminPage;
	const dialogs: string[] = [];
	const form = adminPage.locator('form');
	await editCategory(adminPage, STAFF_ROOM.key, STAFF_ROOM.name);

	// an SVG is refused, and nothing is previewed
	await picturePicker(adminPage).setInputFiles({
		name: 'x.svg',
		mimeType: 'image/svg+xml',
		buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')
	});
	await expect(adminPage.getByText(t('customize.err_picture_type'))).toBeVisible();
	await expect(form.locator('img')).toHaveCount(0);

	// a picked picture is an unsaved edit
	await picturePicker(adminPage).setInputFiles({
		name: 'pic.png',
		mimeType: 'image/png',
		buffer: png(24)
	});
	await expect(form.locator('img')).toBeVisible();
	adminPage.on('dialog', (d) => {
		dialogs.push(d.message());
		void d.dismiss();
	});
	await adminPage.getByRole('link', { name: t('customize.back_to_categories') }).click();
	await expect.poll(() => dialogs).toEqual([t('customize.leave_unsaved')]);
	await expect(adminPage).toHaveURL(new RegExp(`/admin/categories/${STAFF_ROOM.key}$`));
	adminPage.removeAllListeners('dialog');

	// the category is saved even when the upload fails
	await adminPage.route('**/resource_with_payload**', (r) =>
		r.fulfill({ status: 500, body: '{}' })
	);
	await form.getByRole('button', { name: t('customize.save'), exact: true }).click();
	await expect(toast(adminPage, t('customize.category_saved'))).toBeVisible();
	await expect(toast(adminPage, t('customize.err_picture_not_saved'))).toBeVisible();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	await expect(categoryRow(adminPage, STAFF_ROOM.key)).toBeVisible();
	await expect(categoryRow(adminPage, STAFF_ROOM.key).locator('img')).toHaveCount(0);
	await adminPage.unroute('**/resource_with_payload**');
});

test('leaving a category form with unsaved edits asks first', async ({ adminPage }) => {
	admin = adminPage;
	const dialogs: string[] = [];
	await adminPage.goto('/admin/categories');
	await categoryRow(adminPage, STAFF_ROOM.key)
		.getByRole('link', { name: t('customize.category_edit', { name: STAFF_ROOM.name }) })
		.click();
	const name = formField(adminPage, t('customize.field_name'));
	await expect(name).toHaveValue(STAFF_ROOM.name);

	// an untouched form leaves without asking
	adminPage.on('dialog', (d) => {
		dialogs.push(d.message());
		void d.dismiss();
	});
	await adminPage.getByRole('link', { name: t('customize.back_to_categories') }).click();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	expect(dialogs).toEqual([]);

	// an edited one asks; staying keeps the edit on the page
	await adminPage.goBack();
	await adminPage.waitForURL((u) => u.pathname === `/admin/categories/${STAFF_ROOM.key}`);
	await name.click();
	await name.fill(`${STAFF_ROOM.name} (draft)`);
	await adminPage
		.getByTestId('admin-rail')
		.getByRole('link', { name: t('common.nav_post_types') })
		.click();
	await expect.poll(() => dialogs).toEqual([t('customize.leave_unsaved')]);
	await expect(adminPage).toHaveURL(new RegExp(`/admin/categories/${STAFF_ROOM.key}$`));
	await expect(name).toHaveValue(`${STAFF_ROOM.name} (draft)`);

	// Cancel asks too; leaving anyway drops the edit
	adminPage.removeAllListeners('dialog');
	adminPage.once('dialog', (d) => {
		dialogs.push(d.message());
		void d.accept();
	});
	await adminPage
		.locator('form')
		.getByRole('button', { name: t('customize.cancel'), exact: true })
		.click();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	expect(dialogs).toHaveLength(2);
	await expect(categoryRow(adminPage, STAFF_ROOM.key)).not.toContainText('(draft)');

	// closing the tab with unsaved edits gets the browser's own prompt
	await adminPage.goto(`/admin/categories/${STAFF_ROOM.key}`);
	await name.click();
	await name.fill(`${STAFF_ROOM.name} (draft)`);
	const unload = adminPage.waitForEvent('dialog');
	await adminPage.close({ runBeforeUnload: true });
	const prompt = await unload;
	expect(prompt.type()).toBe('beforeunload');
	await prompt.accept();
});

test('an unknown category or post type shows "not found" with a way back', async ({
	adminPage
}) => {
	admin = adminPage;
	await adminPage.goto('/admin/categories/no_such_category');
	await expect(
		adminPage.getByRole('heading', { level: 1, name: t('listpages.category_not_found') })
	).toBeAttached();
	await expect(adminPage.getByText(t('customize.category_not_found_hint'))).toBeVisible();
	await adminPage.getByRole('link', { name: t('customize.back_to_categories') }).click();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');

	await adminPage.goto('/admin/post-types/no_such_type');
	await expect(adminPage.getByText(t('customize.post_type_not_found_hint'))).toBeVisible();
	await adminPage.getByRole('link', { name: t('customize.back_to_post_types') }).click();
	await adminPage.waitForURL((u) => u.pathname === '/admin/post-types');
});

test('post types are created, edited and deleted on pages of their own', async ({ adminPage }) => {
	admin = adminPage;
	await adminPage.goto('/admin/post-types');
	await adminPage.getByRole('link', { name: t('customize.post_type_new') }).click();
	await adminPage.waitForURL((u) => u.pathname === '/admin/post-types/new');
	await expect(
		adminPage.getByRole('heading', { level: 1, name: t('customize.post_type_new') })
	).toBeVisible();
	const form = adminPage.locator('form');
	await form.getByLabel(t('customize.field_key'), { exact: true }).fill(NOTE_TYPE.key);
	await formField(adminPage, t('customize.post_type_label')).fill(NOTE_TYPE.label);
	await form.getByRole('button', { name: t('customize.create'), exact: true }).click();
	await expect(toast(adminPage, t('customize.post_type_saved'))).toBeVisible();
	await adminPage.waitForURL((u) => u.pathname === '/admin/post-types');
	const row = adminPage.locator(`li#post-type-${NOTE_TYPE.key}`);
	await expect(row).toContainText(NOTE_TYPE.label);

	// Edit is a link to the post type's page, which offers Delete as well
	await row
		.getByRole('link', { name: t('customize.post_type_edit', { name: NOTE_TYPE.label }) })
		.click();
	await adminPage.waitForURL((u) => u.pathname === `/admin/post-types/${NOTE_TYPE.key}`);
	await expect(form.getByLabel(t('customize.field_key'), { exact: true })).toBeDisabled();
	await adminPage.getByRole('button', { name: t('customize.delete'), exact: true }).click();
	await adminPage
		.getByRole('dialog')
		.getByRole('button', { name: t('customize.delete'), exact: true })
		.click();
	await expect(toast(adminPage, t('customize.post_type_deleted'))).toBeVisible();
	await adminPage.waitForURL((u) => u.pathname === '/admin/post-types');
	await expect(row).toHaveCount(0);
});

test('the category list pages by top-level category, and a reorder follows its category', async ({
	adminPage,
	browser
}) => {
	admin = adminPage;
	const token = await pageToken(adminPage);
	await adminPage.goto('/admin/categories');
	const list = adminPage.getByRole('list', { name: t('customize.categories_title') });
	const pager = adminPage.getByRole('navigation', { name: t('customize.categories_pages') });
	await expect(categoryRow(adminPage, STAFF_ROOM.key)).toBeVisible();
	// everything fits on one page: no pager
	await expect(pager).toHaveCount(0);
	const existing = await topLevelRows(adminPage).count();
	expect(existing).toBeLessThan(20);

	// enough top-level categories for two pages, after the existing ones; the last one on
	// page 1 has a sub-forum, which stays with it
	const keys = Array.from({ length: 21 }, (_, i) => `e2e_page_${String(i + 1).padStart(2, '0')}`);
	const lastOnOne = keys[20 - existing - 1];
	const firstOnTwo = keys[20 - existing];
	const kid = 'e2e_page_kid';
	const nameOf = (key: string) => `Paged ${key.slice('e2e_page_'.length)}`;
	const moveUp = (key: string) =>
		categoryRow(adminPage, key).getByRole('button', {
			name: t('customize.move_up', { name: nameOf(key) })
		});
	const pageLink = (n: number, p = pager, l: 'en' | 'ar' = 'en') =>
		p.getByRole('link', { name: t('common.page_n', { n }, l), exact: true });
	let ar: Page | undefined;
	try {
		await seedCategoryEntries(token, [
			...keys.map((key, i) => ({ key, name: nameOf(key), order: 10_000 + i * 10 })),
			{ key: kid, name: nameOf(kid), order: 10, parent: lastOnOne }
		]);
		await adminPage.reload();
		await expect(pager).toBeVisible();
		await expect(pageLink(1)).toHaveAttribute('aria-current', 'page');
		await expect(pager.getByRole('link', { name: t('common.page_previous') })).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		// 20 top-level categories, and the 20th keeps its sub-forum on this page
		await expect(topLevelRows(adminPage)).toHaveCount(20);
		await expect(categoryRow(adminPage, lastOnOne)).toBeVisible();
		await expect(categoryRow(adminPage, kid)).toBeVisible();
		await expect(categoryRow(adminPage, firstOnTwo)).toHaveCount(0);

		// Next: page 2 in the address, the list's top in view and focused
		await pager.getByRole('link', { name: t('common.page_next') }).click();
		await adminPage.waitForURL((u) => u.search === '?page=2');
		await expect(pageLink(2)).toHaveAttribute('aria-current', 'page');
		await expect(topLevelRows(adminPage)).toHaveCount(existing + 21 - 20);
		await expect(categoryRow(adminPage, firstOnTwo)).toBeVisible();
		await expect(list).toBeFocused();
		await expect(list).toBeInViewport();

		// moving the first category of page 2 up takes it to page 1: the list follows it, and
		// the focus stays on its arrow
		await moveUp(firstOnTwo).click();
		await expect(toast(adminPage, t('customize.order_saved'))).toBeVisible();
		await adminPage.waitForURL((u) => u.pathname === '/admin/categories' && u.search === '');
		await expect(pageLink(1)).toHaveAttribute('aria-current', 'page');
		await expect(categoryRow(adminPage, firstOnTwo)).toBeVisible();
		await expect(moveUp(firstOnTwo)).toBeFocused();
		await expect(moveUp(firstOnTwo)).toBeInViewport();
		// the category it passed went to page 2, its sub-forum with it
		await expect(categoryRow(adminPage, lastOnOne)).toHaveCount(0);
		await expect(categoryRow(adminPage, kid)).toHaveCount(0);

		// a page past the end shows the last page; a page that is not a number, the first
		await adminPage.goto('/admin/categories?page=9');
		await expect(pageLink(2)).toHaveAttribute('aria-current', 'page');
		await expect(categoryRow(adminPage, lastOnOne)).toBeVisible();
		await adminPage.goto('/admin/categories?page=abc');
		await expect(pageLink(1)).toHaveAttribute('aria-current', 'page');

		// Edit from page 2 keeps that page for Cancel; Delete on the edit page goes back too
		await adminPage.goto('/admin/categories?page=2');
		const last = keys[20];
		await categoryRow(adminPage, last)
			.getByRole('link', { name: t('customize.category_edit', { name: nameOf(last) }) })
			.click();
		await adminPage.waitForURL((u) => u.pathname === `/admin/categories/${last}`);
		expect(new URL(adminPage.url()).search).toBe('?from=2');
		await adminPage.getByRole('button', { name: t('customize.delete'), exact: true }).click();
		await adminPage
			.getByRole('dialog')
			.getByRole('button', { name: t('customize.delete'), exact: true })
			.click();
		await expect(toast(adminPage, t('customize.category_deleted'))).toBeVisible();
		await adminPage.waitForURL((u) => u.pathname === '/admin/categories' && u.search === '?page=2');
		await expect(categoryRow(adminPage, last)).toHaveCount(0);

		// in Arabic the pager runs right to left: Previous on the right, its arrow mirrored
		ar = await newAppPage(browser, { locale: 'ar' });
		await loginViaUi(ar, USERS.admin, 'ar');
		await ar.goto('/admin/categories?page=2');
		const arPager = ar.getByRole('navigation', { name: t('customize.categories_pages', {}, 'ar') });
		await expect(pageLink(2, arPager, 'ar')).toHaveAttribute('aria-current', 'page');
		const prev = arPager.getByRole('link', { name: t('common.page_previous', {}, 'ar') });
		const next = arPager.getByRole('link', { name: t('common.page_next', {}, 'ar') });
		const prevBox = (await prev.boundingBox())!;
		const nextBox = (await next.boundingBox())!;
		const oneBox = (await pageLink(1, arPager, 'ar').boundingBox())!;
		expect(prevBox.x).toBeGreaterThan(oneBox.x);
		expect(oneBox.x).toBeGreaterThan(nextBox.x);
		// Tailwind's -scale-x-100 sets the CSS `scale` property
		const mirrored = (link: typeof prev) =>
			link.locator('svg').evaluate((svg) => {
				const css = getComputedStyle(svg);
				return css.scale && css.scale !== 'none'
					? Number(css.scale.split(' ')[0])
					: new DOMMatrix(css.transform).a;
			});
		expect(await mirrored(prev)).toBe(-1);
		expect(await mirrored(next)).toBe(-1);
		// and Previous goes back to page 1
		await prev.click();
		await ar.waitForURL((u) => u.pathname === '/admin/categories' && u.search === '');
	} finally {
		await ar?.context().close();
		await deleteCategoryEntries(token, [kid, ...keys]);
	}
	await adminPage.reload();
	await expect(categoryRow(adminPage, STAFF_ROOM.key)).toBeVisible();
	await expect(pager).toHaveCount(0);
});

test('the admin turns on email-code sign-in', async ({ adminPage }) => {
	admin = adminPage;
	await adminPage.goto('/admin/settings');
	const otp = adminPage.getByRole('switch', { name: t('customize.auth_otp') });
	await expect(otp).toHaveAttribute('aria-checked', 'false');
	await otp.click();
	await adminPage.getByRole('button', { name: t('customize.save'), exact: true }).click();
	await expect(toast(adminPage, t('customize.settings_saved'))).toBeVisible();
	await adminPage.reload();
	await expect(otp).toHaveAttribute('aria-checked', 'true');
});

test('the admin makes Top this week the home page and back', async ({ adminPage, browser }) => {
	admin = adminPage;
	const save = async (radio: string, onlyIfChanged = false) => {
		await adminPage.goto('/admin/settings');
		const choice = adminPage.getByRole('radio', { name: t(radio) });
		// restoring: when the first save never stored Top, Latest is checked and Save stays disabled
		if (onlyIfChanged && (await choice.isChecked())) return;
		await choice.check();
		await adminPage.getByRole('button', { name: t('customize.save'), exact: true }).click();
		await expect(toast(adminPage, t('customize.settings_saved'))).toBeVisible();
	};
	const guest = await newAppPage(browser);
	try {
		try {
			await save('customize.home_top');
			await guest.goto('/');
			await expect(
				guest.getByRole('heading', { level: 1, name: t('shell.list_top') })
			).toBeVisible();
			await expect(rail(guest).getByRole('link', { name: t('shell.list_top') })).toHaveAttribute(
				'aria-current',
				'page'
			);
			await expect(rail(guest).getByRole('link', { name: t('shell.list_latest') })).toHaveAttribute(
				'href',
				'/latest'
			);
		} finally {
			await save('customize.home_latest', true);
		}
		await guest.goto('/');
		await expect(rail(guest).getByRole('link', { name: t('shell.list_latest') })).toHaveAttribute(
			'href',
			'/'
		);
	} finally {
		await guest.context().close();
	}
});

test('with two sign-in methods, the method tabs sit above the sign-in form', async ({
	browser
}) => {
	// UI-1: the tabs stack through `data-[orientation=horizontal]:flex-col` (bits-ui marks the root
	// `data-orientation="horizontal"`; a bare `data-horizontal:` variant never matched).
	const page = await newAppPage(browser);
	try {
		await page.goto('/login');
		const tabs = page.getByRole('tablist');
		const form = page.getByRole('tabpanel');
		await expect(tabs).toBeVisible();
		const tabsBox = (await tabs.boundingBox())!;
		const formBox = (await form.boundingBox())!;
		expect(tabsBox.y + tabsBox.height).toBeLessThanOrEqual(formBox.y + 1);
	} finally {
		await page.context().close();
	}
});

test('the moderator signs in with an emailed code', async ({ browser }) => {
	bob = await newAppPage(browser);
	await loginWithCodeViaUi(bob, USERS.bob);
	// staff see the admin entry (the moderation queue) in the account menu
	await bob.getByRole('button', { name: t('common.account_menu') }).click();
	await expect(bob.getByRole('menuitem', { name: t('common.admin') })).toBeVisible();
	await bob.keyboard.press('Escape');
	// the category and post type pages are admin-only, like the rest but the queue
	for (const path of ['/admin/categories/new', `/admin/categories/${STAFF_ROOM.key}`]) {
		await bob.goto(path);
		await bob.waitForURL((u) => u.pathname === '/admin/moderation');
	}
	await bob.goto('/admin/post-types/question');
	await bob.waitForURL((u) => u.pathname === '/admin/moderation');
});

test("the moderator pins and locks the member's thread", async ({ browser }) => {
	alice = await newAppPage(browser);
	await loginViaUi(alice, USERS.alice);
	await alice.goto('/c/qa');
	await alice.getByRole('link', { name: ALICE_THREAD.title }).click();
	await alice.waitForURL(/\/t\/qa\//);
	threadUrl = new URL(alice.url()).pathname;
	await expect(alice.getByRole('region', { name: t('post.reply_composer') })).toBeVisible();

	await bob!.goto(threadUrl);
	await modMenu(bob!).click();
	await bob!.getByRole('menuitem', { name: t('moderation.pin'), exact: true }).click();
	await expect(toast(bob!, t('moderation.pinned_done'))).toBeVisible();
	await modMenu(bob!).click();
	await bob!.getByRole('menuitem', { name: t('moderation.lock'), exact: true }).click();
	await expect(toast(bob!, t('moderation.locked_done'))).toBeVisible();
	await expect(bob!.getByTestId('lock-banner')).toBeVisible();

	// the category lists the thread pinned and locked (Daftar's meta line says "Closed")
	await bob!.goto('/c/qa');
	const row = bob!.getByTestId('thread-row').filter({ hasText: ALICE_THREAD.title });
	await expect(row).toContainText(t('lists.pinned'));
	await expect(row).toContainText(t('lists.closed'));
	// pinned threads come first on a category page
	await expect(bob!.getByTestId('thread-row').first()).toContainText(ALICE_THREAD.title);
});

test("the composer disappears from the author's open page without a reload", async () => {
	// the "locked your thread" notification reaches the author's inbox and refreshes the thread
	await expect(alice!.getByTestId('lock-banner')).toBeVisible();
	await expect(alice!.getByRole('region', { name: t('post.reply_composer') })).toHaveCount(0);
});

test('after a reload the author sees the lock banner and no composer', async () => {
	await alice!.reload();
	await expect(alice!.getByTestId('lock-banner')).toBeVisible();
	await expect(alice!.getByRole('region', { name: t('post.reply_composer') })).toHaveCount(0);
	await expect(alice!.getByTestId('mod-menu')).toHaveCount(0);
});

test('the admin changes the primary color', async ({ adminPage }) => {
	admin = adminPage;
	expect(await primary(alice!)).not.toBe(NEW_PRIMARY);
	await adminPage.goto('/admin/theme');
	const value = adminPage
		.getByRole('tabpanel')
		.getByLabel(t('customize.color_value', { name: t('customize.token_primary') }), {
			exact: true
		});
	await value.fill(NEW_PRIMARY);
	await value.press('Tab');
	await adminPage.getByRole('button', { name: t('customize.save'), exact: true }).click();
	await expect(toast(adminPage, t('customize.theme_saved'))).toBeVisible();
	await expect.poll(() => primary(adminPage)).toBe(NEW_PRIMARY);
});

test("the member's open page takes the new primary color without a reload", async () => {
	// LIVE-1, not fixable app-side on csdmart v1.7.12: dmart keeps ONE realtime channel per user
	// (WsConnectionManager.Subscribe drops the user's other channels) and publishes only to non-root
	// subpath prefixes, so a member cannot hear both their inbox and /settings. The app spends the
	// channel on the inbox; settings refresh when the window regains focus or becomes visible and
	// they are older than 30 s, which this idle page never does within the window below.
	test.fail();
	await expect.poll(() => primary(alice!), { timeout: 10_000 }).toBe(NEW_PRIMARY);
});

test('after a reload the member has the new primary color', async () => {
	await alice!.reload();
	await expect(accountMenu(alice!)).toBeVisible();
	await expect.poll(() => primary(alice!)).toBe(NEW_PRIMARY);
});

test('the moderator moves the thread to the staff category, replies and image included', async () => {
	const page = bob!;
	await page.goto(threadUrl);
	await modMenu(page).click();
	await page.getByRole('menuitem', { name: t('moderation.move') }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel(t('moderation.move_to')).selectOption({ label: STAFF_ROOM.name });
	await dialog.getByRole('button', { name: t('moderation.move_submit'), exact: true }).click();
	await expect(toast(page, t('moderation.move_done'))).toBeVisible({ timeout: 30_000 });
	await page.waitForURL(new RegExp(`/t/${STAFF_ROOM.key}/`));

	await expect(page.getByRole('heading', { level: 1 })).toContainText(ALICE_THREAD.title);
	// the reply moved along (the accepted answer also shows a copy of it under the question)
	await expect(
		page.locator('section[aria-labelledby="replies-heading"]').getByTestId('reply-card')
	).toHaveCount(1);
	await expect(page.getByRole('region', { name: t('front.accepted_answer') })).toBeVisible();
	const img = page.getByTestId('first-post').locator('.md img');
	await expect(img).toHaveCount(1);
	await expect
		.poll(() =>
			img.evaluate((i) =>
				(i as HTMLImageElement).complete ? (i as HTMLImageElement).naturalWidth : -1
			)
		)
		.toBe(24);
	// The picture moved with the thread, but the text keeps the URL it was written with: the page
	// must read it from the new category. This browser cached the old URL before the move, so the
	// loaded size above proves nothing alone; with this address (never loaded before the move) it
	// proves the picture loads from where the thread is now.
	expect(await img.getAttribute('src')).toContain(`/${STAFF_ROOM.key}/`);
	threadUrl = new URL(page.url()).pathname;
});

test('require-login goes on, then off through the csdmart admin sign-in', async ({
	adminPage,
	browser
}) => {
	admin = adminPage;
	visitor = await newAppPage(browser);
	await visitor.goto('/c/general');
	await expect(visitor).toHaveURL(/\/c\/general/);

	await adminPage.goto('/admin/settings');
	const sw = adminPage.getByRole('switch', { name: t('customize.require_login') });
	await expect(sw).toHaveAttribute('aria-checked', 'false');
	await sw.click();
	await adminPage
		.getByRole('dialog')
		.getByRole('button', { name: t('customize.require_login_on_confirm') })
		.click();
	await expect(toast(adminPage, t('customize.require_login_now_on'))).toBeVisible();
	await expect(sw).toHaveAttribute('aria-checked', 'true');

	// a visitor is sent to the (branded) sign-in page
	await visitor.goto('/c/general');
	await visitor.waitForURL(/\/login\?next=/);
	await expect(visitor.getByRole('heading', { name: t('auth.login_title') })).toBeVisible();
	// the sign-in page stays branded (settings stay readable to visitors)
	await expect(visitor.getByText(t('auth.login_intro', { name: 'Montada' }))).toBeVisible();

	await sw.click();
	const dialog = adminPage.getByRole('dialog');
	await expect(
		dialog.getByRole('heading', { name: t('customize.require_login_off_title') })
	).toBeVisible();
	await dialog.getByLabel(t('roles.prompt_username'), { exact: true }).fill('dmart');
	await dialog
		.getByLabel(t('roles.prompt_password'), { exact: true })
		.fill(secrets().adminPassword);
	await dialog.getByRole('button', { name: t('customize.require_login_off_confirm') }).click();
	await expect(toast(adminPage, t('customize.require_login_now_off'))).toBeVisible();
	await expect(sw).toHaveAttribute('aria-checked', 'false');

	await visitor.goto('/c/general');
	await expect(visitor).toHaveURL(/\/c\/general/);
	await expect(visitor.getByRole('heading', { name: 'General' })).toBeVisible();
});

test('the admin bans the member, after which her sign-in fails', async ({ adminPage, browser }) => {
	admin = adminPage;
	await adminPage.goto('/admin/users');
	const row = userRow(adminPage, USERS.alice.username);
	await row
		.getByRole('button', {
			name: t('admin.users_actions_for', { name: USERS.alice.displayname })
		})
		.click();
	await adminPage.getByRole('menuitem', { name: t('admin.users_ban') }).click();
	await adminPage.getByRole('button', { name: t('admin.users_ban_confirm'), exact: true }).click();
	await expect(
		toast(adminPage, t('admin.users_banned_done', { name: USERS.alice.displayname }))
	).toBeVisible();
	await expect(row).toContainText(t('admin.users_status_banned'));

	const fresh = await newAppPage(browser);
	try {
		await fresh.goto('/login');
		await fresh.getByLabel(t('auth.identifier'), { exact: true }).fill(USERS.alice.username);
		await fresh
			.getByRole('textbox', { name: t('auth.password'), exact: true })
			.fill(userPassword());
		await fresh.getByRole('button', { name: t('auth.sign_in'), exact: true }).click();
		await expect(fresh.getByRole('alert')).toBeVisible();
		await expect(fresh).toHaveURL(/\/login/);
		await expect(fresh.getByRole('button', { name: t('common.account_menu') })).toHaveCount(0);
	} finally {
		await fresh.context().close();
	}
});

test("the ban ends the member's open session", async () => {
	// "They are signed out at once" (admin.users_ban_body): her open page loses its session on
	// its next request to dmart. That is usually the reload below, which leaves her on the thread
	// as a visitor. But the page writes her read marks a few seconds after it loads (the reload
	// two tests up), and when that write comes after the ban it finds the session gone first and
	// sends her to the sign-in page, where the reload keeps her. Either way she is signed out.
	await alice!.reload();
	const signInLink = alice!.getByRole('link', { name: t('common.sign_in'), exact: true });
	const signInPage = alice!.getByRole('heading', {
		level: 1,
		name: t('auth.login_title'),
		exact: true
	});
	await expect(signInLink.or(signInPage)).toBeVisible();
	await expect(accountMenu(alice!)).toHaveCount(0);
	expect(await alice!.evaluate(() => localStorage.getItem('montada.token'))).toBeNull();
});
