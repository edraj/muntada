// Spec §11/§16: the setup wizard installs the forum on an empty dmart, and an account
// registered meanwhile is made the forum admin (the `adminPage` of the later specs); on the
// installed forum /setup then updates it (review C1), and creates a second forum admin's
// account on the spot, who signs in with the password given there. Daftar
// (spec §6.1, §8): the public pages carry the rail, and with no montada_follow plugin next to
// dmart the wizard's checklist says follow alerts are off. In the plugin-on run (E2E_PLUGINS=1:
// global-setup installed Montada's plugins next to the e2e dmart) it says they are on, and turns
// them on.
import {
	accountMenu,
	captureOnFailure,
	expect,
	loginViaUi,
	newAppPage,
	png,
	rail,
	registerViaUi,
	secrets,
	t,
	test,
	userPassword,
	USERS,
	type User
} from './fixtures';
import type { Page } from '@playwright/test';

/** The forum admin the wizard creates on the spot on the installed forum (no display name). */
const OWNER: User = {
	username: 'e2e_owner',
	email: 'e2e_owner@e2e.test',
	displayname: 'e2e_owner'
};

/** What the wizard's plugin check says: on in the plugin-on run (E2E_PLUGINS), else off. */
const FOLLOW_NOTE = process.env.E2E_PLUGINS ? 'followstatus.wizard_on' : 'followstatus.wizard_off';

let wizard: Page | undefined;
let member: Page | undefined;

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => captureOnFailure(testInfo, { wizard, member }));
test.afterAll(async () => {
	await wizard?.context().close();
	await member?.context().close();
});

test('the wizard installs the forum and makes a forum admin', async ({ browser }) => {
	wizard = await newAppPage(browser);
	const page = wizard;
	const next = page.getByRole('button', { name: t('setup.next'), exact: true });

	await test.step('an empty dmart sends the visitor to /setup', async () => {
		await page.goto('/');
		await page.waitForURL('**/setup');
		await expect(page.getByRole('heading', { name: t('setup.title') })).toBeVisible();
	});

	await test.step('1. sign in as the dmart global admin', async () => {
		await page.getByLabel(t('setup.admin_username'), { exact: true }).fill('dmart');
		await page.getByLabel(t('setup.admin_password'), { exact: true }).fill(secrets().adminPassword);
		await page.getByRole('button', { name: t('setup.signin_submit'), exact: true }).click();
		const code = page.getByLabel(t('setup.admin_code'), { exact: true });
		await expect(
			code.or(page.getByRole('heading', { name: t('setup.basics_title') }))
		).toBeVisible();
		if (await code.isVisible()) {
			await code.fill(secrets().mockOtp);
			await page.getByRole('button', { name: t('setup.signin_submit'), exact: true }).click();
		}
		await expect(page.getByRole('heading', { name: t('setup.basics_title') })).toBeVisible();
	});

	await test.step('2. forum basics', async () => {
		await page.getByLabel(t('setup.name_en'), { exact: true }).fill('Montada');
		await page.getByLabel(t('setup.name_ar'), { exact: true }).fill('منتدى');
		await page.getByLabel(t('setup.logo'), { exact: true }).setInputFiles({
			name: 'logo.png',
			mimeType: 'image/png',
			buffer: png(64, [180, 83, 9])
		});
		await expect(page.getByRole('img', { name: t('setup.logo_preview') })).toBeVisible();
		await next.click();
	});

	await test.step('3. the default starter categories', async () => {
		await expect(page.getByRole('heading', { name: t('setup.categories_title') })).toBeVisible();
		const names = page.getByLabel(t('setup.category_name_en'), { exact: true });
		await expect(names).toHaveCount(3);
		expect(await names.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual(
			['General', 'Announcements', 'Q&A']
		);
		await next.click();
	});

	await test.step('4. install', async () => {
		await page.getByRole('button', { name: t('setup.install_start'), exact: true }).click();
		await expect(page.getByText(t('setup.install_done'))).toBeVisible({ timeout: 90_000 });
		await expect(page.getByText(t('setup.status_failed'))).toHaveCount(0);
		// the checklist's rows are categories (setup/checklist.ts); the logo is a row of its own
		await expect(page.getByTestId('install-group')).toHaveCount(8);
		await expect(
			page.getByTestId('install-group').filter({ hasText: t('setup.install.logo') })
		).toContainText(t('setup.status_created'));
		await next.click();
	});

	await test.step('5. server checklist', async () => {
		await expect(page.getByRole('heading', { name: t('setup.checklist_title') })).toBeVisible();
		await expect(
			page.getByText('USER_CREATE_DEFAULT_ROLE', { exact: false }).first()
		).toBeVisible();
		// custom roles need dmart's folder content rules on; the optional shortcut is explained
		await expect(
			page.getByText('ENFORCE_FOLDER_CONTENT_POLICY=true', { exact: true })
		).toBeVisible();
		await expect(page.getByText(t('setup.line_enforce'), { exact: true })).toBeVisible();
		await expect(page.getByTestId('roles-shortcut-note')).toContainText(
			t('setup.roles_shortcut_note')
		);
		// without Montada's plugins (the usual run) the step says follow alerts are off (and turns them
		// off); with them (E2E_PLUGINS) that they are on
		await expect(page.getByText(t('followstatus.wizard_title'), { exact: true })).toBeVisible();
		await expect(page.getByText(t(FOLLOW_NOTE))).toBeVisible();
		await next.click();
	});

	await test.step('a visitor registers while the wizard is open, and reads the forum', async () => {
		member = await newAppPage(browser);
		await registerViaUi(member, USERS.admin);
		// a member is not sent to /setup now that the forum is installed
		await expect(member).not.toHaveURL(/\/setup/);
		// the rail carries the forum's identity: its logo (named after the forum) links home
		await expect(member.getByRole('link', { name: 'Montada' })).toBeVisible();
		await expect(rail(member).getByRole('img', { name: 'Montada' })).toBeVisible();
	});

	await test.step('6. make that account the forum admin', async () => {
		await expect(page.getByRole('heading', { name: t('setup.admin_title') })).toBeVisible();
		// the existing account's tab is the open one (the other tab's fields are hidden)
		await page
			.getByRole('tabpanel')
			.getByLabel(t('setup.admin_user'), { exact: true })
			.fill(USERS.admin.username);
		await page.getByRole('button', { name: t('setup.admin_submit'), exact: true }).click();
		await expect(
			page.getByText(t('setup.admin_done', { user: USERS.admin.username }))
		).toBeVisible();
	});

	await test.step('finish: the home page lists General', async () => {
		await page.getByRole('button', { name: t('setup.finish'), exact: true }).click();
		await page.waitForURL((u) => u.pathname === '/');
		// the global admin is signed out by Finish
		await expect(page.getByRole('link', { name: t('common.sign_in'), exact: true })).toBeVisible();
		// the rail lists the categories under "Categories", whose heading opens the index
		const categories = rail(page).getByRole('region', { name: t('shell.categories'), exact: true });
		await expect(categories.getByRole('link', { name: 'General', exact: true })).toBeVisible();
		await categories.getByRole('link', { name: t('shell.categories'), exact: true }).click();
		await page.waitForURL((u) => u.pathname === '/categories');
		await expect(
			page.getByTestId('category-row').getByRole('link', { name: 'General', exact: true })
		).toBeVisible();
	});

	await test.step('the new forum admin shows the Admin tag at once (ruling R18)', async () => {
		// before anyone opens the Users page (whose repair would add it later)
		await page.goto(`/u/${USERS.admin.username}`);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(USERS.admin.displayname);
		await expect(page.getByTestId('member-tags').locator('[data-tag="admin"]')).toHaveText('Admin');
	});
});

// Review C1: an installed forum is updated from /setup (the installer with its stored settings),
// then the plugin is checked; making an admin stays optional.
test('on the installed forum, /setup updates it and creates a forum admin on the spot', async ({
	browser
}) => {
	await wizard?.context().close();
	const page = await newAppPage(browser);
	wizard = page;
	await page.goto('/setup');
	await expect(page.getByText(t('setup.already_installed'))).toBeVisible();
	await page.getByRole('button', { name: t('setup.make_admin'), exact: true }).click();
	await expect(page.getByRole('heading', { name: t('setup.make_admin_title') })).toBeVisible();

	await page.getByLabel(t('setup.admin_username'), { exact: true }).fill('dmart');
	await page.getByLabel(t('setup.admin_password'), { exact: true }).fill(secrets().adminPassword);
	await page.getByRole('button', { name: t('setup.signin_submit'), exact: true }).click();
	const code = page.getByLabel(t('setup.admin_code'), { exact: true });
	const update = page.getByRole('heading', { name: t('setup.update_title'), exact: true });
	await expect(code.or(update)).toBeVisible();
	if (await code.isVisible()) {
		await code.fill(secrets().mockOtp);
		await page.getByRole('button', { name: t('setup.signin_submit'), exact: true }).click();
	}
	await expect(update).toBeVisible();

	await page.getByRole('button', { name: t('setup.update_start'), exact: true }).click();
	await expect(page.getByText(t('setup.update_done'))).toBeVisible({ timeout: 90_000 });
	await expect(page.getByText(t('setup.status_failed'))).toHaveCount(0);
	// an up-to-date forum: every installer step finds what it needs in place (the reports
	// backfill too, and the members directory: the install already unlisted the global admin's
	// profile). The checklist shows 7 categories, their 39 steps (the installer's 37, then custom
	// roles and member tags, which always update) listed inside them.
	const groups = page.getByTestId('install-group');
	await expect(groups).toHaveCount(7);
	await expect(page.getByTestId('install-step')).toHaveCount(39);
	await expect(
		page.getByTestId('install-step').filter({ hasText: t('setup.status_exists') })
	).toHaveCount(37);
	await expect(groups.filter({ hasText: t('setup.group.basics') })).toContainText(
		t('setup.status_exists')
	);
	// a category opens to list its steps
	const basics = groups.filter({ hasText: t('setup.group.basics') });
	await expect(basics.getByText(t('setup.install.folders'))).toBeHidden();
	await basics.getByText(t('setup.group.basics')).click();
	await expect(basics.getByText(t('setup.install.folders'))).toBeVisible();
	await expect(page.getByTestId('follow-alerts-note')).toContainText(t(FOLLOW_NOTE));

	await page.getByRole('button', { name: t('setup.next'), exact: true }).click();
	await expect(page.getByRole('heading', { name: t('setup.admin_title') })).toBeVisible();

	// No account yet: the step creates one (username, email, password, then dmart's emailed
	// code) and makes it the forum admin, without leaving the wizard
	await page.getByRole('tab', { name: t('setup.admin_tab_new'), exact: true }).click();
	const panel = page.getByRole('tabpanel');
	await panel.getByLabel(t('auth.username'), { exact: true }).fill(OWNER.username);
	await expect(panel.getByText(t('auth.username_available'))).toBeVisible();
	await panel.getByLabel(t('auth.email'), { exact: true }).fill(OWNER.email);
	await panel.getByRole('textbox', { name: t('auth.password'), exact: true }).fill(userPassword());
	await panel.getByRole('button', { name: t('auth.send_code'), exact: true }).click();
	await panel.getByLabel(t('auth.code'), { exact: true }).fill(secrets().mockOtp);
	await panel.getByRole('button', { name: t('setup.create_submit'), exact: true }).click();
	await expect(page.getByText(t('setup.admin_done', { user: OWNER.username }))).toBeVisible();
	// the form is empty again, ready for another account
	await expect(panel.getByLabel(t('auth.username'), { exact: true })).toHaveValue('');

	await page.getByRole('button', { name: t('setup.finish'), exact: true }).click();
	await page.waitForURL((u) => u.pathname === '/');
	await expect(page.getByRole('link', { name: t('common.sign_in'), exact: true })).toBeVisible();
	await page.context().close();
	wizard = undefined;

	// the new account signs in with that password, and runs the forum
	const owner = await newAppPage(browser);
	try {
		await loginViaUi(owner, OWNER);
		await owner.goto('/admin/users');
		await expect(owner.getByRole('heading', { name: t('admin.users_title') })).toBeVisible();
	} finally {
		await owner.context().close();
	}
});

test('the wizard-made admin reaches the back office', async ({ adminPage }) => {
	await adminPage.goto('/admin/users');
	await expect(adminPage.getByRole('heading', { name: t('admin.users_title') })).toBeVisible();
	await expect(accountMenu(adminPage)).toBeVisible();
	await expect(
		adminPage.locator(`[data-testid="user-row"][data-user="${USERS.admin.username}"]`)
	).toContainText(t('admin.users_role_admin'));
});
