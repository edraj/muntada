// Invite links with Montada's plugins (the E2E_PLUGINS=1 run): montada_signup holds every
// self-registration to the forum's sign-up mode. The admin's Invite links page says the server
// checks; a sign-up through a good link is let in and counted once. A sign-up the page lets
// through with a link that is used up by then (its check answered from a stale copy here) is
// locked by the server as soon as it is made: the page says to ask an admin, sign-in answers
// "locked", and the admin's Users page shows why and lets it in with Activate…. In closed mode a
// sign-up straight through dmart's API is locked too. Every test puts the forum back in `open`.
import type { Browser, Page } from '@playwright/test';
import {
	DMART_URL,
	apiRequest,
	captureOnFailure,
	expect,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	secrets,
	t,
	test,
	userPassword,
	type User
} from './fixtures';

const RUN = Date.now().toString(36);
const person = (n: string): User => ({
	username: `e2e_invp_${RUN}_${n}`,
	email: `e2e_invp_${RUN}_${n}@e2e.test`,
	displayname: `Plugin invitee ${n.toUpperCase()}`
});

let opened: Record<string, Page> = {};

async function openPage(browser: Browser, name: string): Promise<Page> {
	const page = await newAppPage(browser);
	opened[name] = page;
	return page;
}

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
	await setSignup(await globalAdminToken(), 'open');
});

async function setSignup(root: string, signup: 'open' | 'invite' | 'closed'): Promise<void> {
	const s = await apiRequest(root, 'update', [
		{
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'forum',
			attributes: {
				payload: {
					content_type: 'json',
					body: { access: { require_login_to_read: false, signup } }
				}
			}
		}
	]);
	expect(s.status, JSON.stringify(s.error ?? null)).toBe('success');
}

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const inviteRow = (page: Page, code: string) =>
	page.locator(`[data-testid="invite-row"][data-code="${code}"]`);
const userRow = (page: Page, user: string) =>
	page.locator(`[data-testid="user-row"][data-user="${user}"]`);

/** Fills the sign-up form on `page` and sends it (no wait for the outcome). */
async function fillSignUp(page: Page, user: User): Promise<void> {
	await page.getByLabel(t('auth.username'), { exact: true }).fill(user.username);
	await expect(page.getByText(t('auth.username_available'))).toBeVisible();
	await page.getByLabel(t('auth.displayname'), { exact: true }).fill(user.displayname);
	await page.getByLabel(t('auth.email'), { exact: true }).fill(user.email);
	await page.getByRole('textbox', { name: t('auth.password'), exact: true }).fill(userPassword());
	await page.getByLabel(t('auth.password_confirm'), { exact: true }).fill(userPassword());
	await page.getByRole('button', { name: t('auth.continue'), exact: true }).click();
	await page.getByLabel(t('auth.code'), { exact: true }).fill(secrets().mockOtp);
	await page.getByRole('button', { name: t('auth.register_submit'), exact: true }).click();
}

/** dmart's sign-in answer for `user` (no browser). */
async function apiSignIn(user: string): Promise<{ status?: string; error?: { code?: number } }> {
	const r = await fetch(`${DMART_URL}/user/login`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ shortname: user, password: userPassword() })
	});
	return r.json();
}

test('the server checks: a good link is let in and counted once; one used up meanwhile is locked, and the admin lets it in', async ({
	adminPage,
	browser
}) => {
	const root = await globalAdminToken();
	await setSignup(root, 'invite');
	await adminPage.goto('/admin/users/invites');
	await expect(adminPage.getByTestId('invites-enforcement')).toHaveAttribute(
		'data-enforcement',
		'server'
	);
	await expect(adminPage.getByTestId('invites-enforcement')).toHaveText(
		t('invitesadmin.enforced_server')
	);
	await adminPage.getByLabel(t('invitesadmin.uses_label'), { exact: true }).fill('1');
	await adminPage.getByTestId('invite-create').click();
	const link = await adminPage.getByTestId('invite-created-link').inputValue();
	const code = new URL(link).searchParams.get('invite')!;

	// a good link: in, and counted once (the plugin's record and the member's own)
	const a = await openPage(browser, 'a');
	await a.goto(`/register?invite=${code}`);
	await fillSignUp(a, person('a'));
	await a.waitForURL((u) => !u.pathname.startsWith('/register'));
	await adminPage.reload();
	await expect(inviteRow(adminPage, code).getByTestId('invite-uses-count')).toHaveText('1 / 1');
	await expect(inviteRow(adminPage, code)).toHaveAttribute('data-state', 'used_up');

	// a page that still thinks the link is good (its check answered from a stale copy)
	const b = await openPage(browser, 'b');
	await b.route(`**/public/entry/content/montada/invites/${code}*`, (route) =>
		route.fulfill({
			json: {
				shortname: code,
				payload: { content_type: 'json', schema_shortname: 'invite', body: { max_uses: 1 } }
			}
		})
	);
	await b.goto(`/register?invite=${code}`);
	await expect(b.getByTestId('invite-note')).toBeVisible();
	await fillSignUp(b, person('b'));
	await expect(
		b.getByRole('alert').filter({ hasText: t('invites.locked_at_signup') })
	).toBeVisible();
	await expect(b).toHaveURL(/\/register/);
	expect((await apiSignIn(person('b').username)).error?.code).toBe(110);

	// the admin sees why, and lets it in
	await adminPage.goto('/admin/users');
	await adminPage.getByLabel(t('admin.users_search'), { exact: true }).fill(person('b').username);
	const row = userRow(adminPage, person('b').username);
	await expect(row.getByTestId('user-signup-locked')).toHaveAttribute(
		'title',
		t('invitesadmin.lock_used_up')
	);
	await row
		.getByRole('button', {
			name: t('admin.users_actions_for', { name: person('b').displayname })
		})
		.click();
	await adminPage.getByTestId('user-activate-item').click();
	await adminPage.getByTestId('user-activate-confirm').click();
	await expect(
		toast(adminPage, t('invitesadmin.activated_done', { name: person('b').displayname }))
	).toBeVisible();
	const back = await openPage(browser, 'back');
	await loginViaUi(back, person('b'));
});

test("closed: a sign-up straight through dmart's API is locked as soon as it is made", async () => {
	const root = await globalAdminToken();
	await setSignup(root, 'closed');
	const who = person('api');
	const otp = await fetch(`${DMART_URL}/user/otp-request`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ purpose: 'register', email: who.email })
	});
	expect(otp.ok).toBe(true);
	const made = await (
		await fetch(`${DMART_URL}/user/create`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				shortname: who.username,
				attributes: {
					email: who.email,
					password: userPassword(),
					email_otp: secrets().mockOtp,
					displayname: who.displayname
				}
			})
		})
	).json();
	expect(made.status).toBe('success');
	expect((await apiSignIn(who.username)).error?.code).toBe(110);
});
