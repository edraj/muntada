// Invite links (round 2), end to end without Montada's plugins (the usual run): the admin opens
// Users › Invite links, which says the links work in invite mode and that only the sign-up page
// checks them; makes a link of two uses and copies it; two people sign up with it (the form says
// they come with a link) and the list counts each; the third meets "used up". A wrong code, an
// expired and a revoked link each get their own message; invite mode without a link, and closed
// mode, refuse; open mode ignores the code. An account the sign-up plugin locked shows on the
// Users page with why, and Activate… lets it sign in. Every test puts the forum back in `open`.
import type { Browser, Page } from '@playwright/test';
import {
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
	USERS,
	type Json,
	type User
} from './fixtures';

/** Makes this run's names unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
const person = (n: string): User => ({
	username: `e2e_inv_${RUN}_${n}`,
	email: `e2e_inv_${RUN}_${n}@e2e.test`,
	displayname: `Invitee ${n.toUpperCase()}`
});

/** Pages opened by the running test: captured when it fails, then closed. */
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

/** The forum's sign-up mode, as Admin › Settings saves it. */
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

/** An invite written straight to dmart (as the admin's page stores it). */
async function apiInvite(root: string, body: Json): Promise<string> {
	const code = Array.from(crypto.getRandomValues(new Uint8Array(15)), (b) =>
		b.toString(16).padStart(2, '0')
	).join('');
	const r = await apiRequest(root, 'create', [
		{
			resource_type: 'content',
			subpath: 'invites',
			shortname: code,
			attributes: {
				is_active: true,
				payload: { content_type: 'json', schema_shortname: 'invite', body }
			}
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
	return code;
}

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const inviteRow = (page: Page, code: string) =>
	page.locator(`[data-testid="invite-row"][data-code="${code}"]`);
const userRow = (page: Page, user: string) =>
	page.locator(`[data-testid="user-row"][data-user="${user}"]`);
const codeOf = (link: string) => new URL(link).searchParams.get('invite') ?? '';

/** Opens Users › Invite links from the Users page. */
async function openInvites(admin: Page): Promise<void> {
	await admin.goto('/admin/users');
	await admin.getByTestId('open-invites').click();
	await admin.waitForURL((u) => u.pathname === '/admin/users/invites');
	await expect(
		admin.getByRole('heading', { level: 1, name: t('invitesadmin.title'), exact: true })
	).toBeVisible();
}

/** Makes a link on the open Invite links page; resolves with it. */
async function makeLink(admin: Page, uses: number, expiry: string): Promise<string> {
	await admin.getByLabel(t('invitesadmin.uses_label'), { exact: true }).fill(String(uses));
	await admin.getByLabel(t('invitesadmin.expiry_label'), { exact: true }).selectOption({
		label: t(`invitesadmin.expiry_${expiry}`)
	});
	await admin.getByTestId('invite-create').click();
	const link = admin.getByTestId('invite-created-link');
	await expect(link).toHaveValue(/\/register\?invite=[0-9a-f]{30}$/);
	return link.inputValue();
}

/** Signs `user` up on `page`, already on a sign-up form, and waits until signed in. */
async function signUpHere(page: Page, user: User): Promise<void> {
	await page.getByLabel(t('auth.username'), { exact: true }).fill(user.username);
	await expect(page.getByText(t('auth.username_available'))).toBeVisible();
	await page.getByLabel(t('auth.displayname'), { exact: true }).fill(user.displayname);
	await page.getByLabel(t('auth.email'), { exact: true }).fill(user.email);
	await page.getByRole('textbox', { name: t('auth.password'), exact: true }).fill(userPassword());
	await page.getByLabel(t('auth.password_confirm'), { exact: true }).fill(userPassword());
	await page.getByRole('button', { name: t('auth.continue'), exact: true }).click();
	await page.getByLabel(t('auth.code'), { exact: true }).fill(secrets().mockOtp);
	await page.getByRole('button', { name: t('auth.register_submit'), exact: true }).click();
	await page.waitForURL((u) => !u.pathname.startsWith('/register'));
}

/** The sign-up page's refusal: its card's text. */
const refusal = (page: Page, key: string) => page.getByText(t(key), { exact: true });

test('the admin makes a link; two people sign up with it and it counts each; the third finds it used up', async ({
	adminPage,
	browser
}) => {
	const root = await globalAdminToken();
	await setSignup(root, 'invite');
	await openInvites(adminPage);
	await expect(adminPage.getByTestId('invites-mode')).toHaveText(t('invitesadmin.mode_invite'));
	// no montada_signup here, and a forum admin can't read dmart's plugin list
	await expect(adminPage.getByTestId('invites-enforcement')).toHaveAttribute(
		'data-enforcement',
		'unknown'
	);
	await expect(adminPage.getByTestId('invites-enforcement')).toHaveText(
		t('invitesadmin.enforced_unknown')
	);
	// the form refuses a number out of range
	await adminPage.getByLabel(t('invitesadmin.uses_label'), { exact: true }).fill('101');
	await adminPage.getByTestId('invite-create').click();
	await expect(adminPage.getByText(t('invitesadmin.err_uses', { max: 100 }))).toBeVisible();

	const link = await makeLink(adminPage, 2, '7');
	const code = codeOf(link);
	const row = inviteRow(adminPage, code);
	await expect(row).toHaveAttribute('data-state', 'valid');
	await expect(row.getByTestId('invite-uses-count')).toHaveText('0 / 2');
	await expect(row).toContainText(code.slice(0, 6));
	await expect(row).toContainText(USERS.admin.username);

	for (const n of ['a', 'b']) {
		const visitor = await openPage(browser, `visitor-${n}`);
		await visitor.goto(new URL(link).pathname + new URL(link).search);
		await expect(visitor.getByTestId('invite-note')).toHaveText(t('invites.with_invite'));
		await signUpHere(visitor, person(n));
	}
	await adminPage.reload();
	await expect(row.getByTestId('invite-uses-count')).toHaveText('2 / 2');
	await expect(row).toHaveAttribute('data-state', 'used_up');
	await expect(row.getByTestId('invite-status')).toHaveText(t('invitesadmin.status_used_up'));
	await expect(row.getByTestId('invite-uses-count')).toHaveAttribute(
		'title',
		t('invitesadmin.used_by', {
			names: [person('a'), person('b')].map((p) => p.username).join(', ')
		})
	);

	const third = await openPage(browser, 'visitor-c');
	await third.goto(`/register?invite=${code}`);
	await expect(refusal(third, 'invites.used_up')).toBeVisible();
	await expect(third.getByLabel(t('auth.username'), { exact: true })).toHaveCount(0);
});

test('a wrong, expired or revoked link each says so; invite mode without one, and closed mode, refuse; open ignores it', async ({
	adminPage,
	browser
}) => {
	const root = await globalAdminToken();
	await setSignup(root, 'invite');
	const expired = await apiInvite(root, { max_uses: 3, expires_at: Date.now() - 60_000 });
	await openInvites(adminPage);
	const link = await makeLink(adminPage, 5, 'never');
	const code = codeOf(link);
	const row = inviteRow(adminPage, code);
	await expect(row).toContainText(t('invitesadmin.never'));
	await row.getByTestId('invite-revoke').click();
	await expect(
		adminPage.getByRole('heading', { name: t('invitesadmin.revoke_title') })
	).toBeVisible();
	await adminPage.getByTestId('invite-revoke-confirm').click();
	await expect(toast(adminPage, t('invitesadmin.revoked_done'))).toBeVisible();
	await expect(row).toHaveAttribute('data-state', 'revoked');
	await expect(row.getByTestId('invite-revoke')).toHaveCount(0);
	await expect(row.getByTestId('invite-copy')).toHaveCount(0);
	await expect(inviteRow(adminPage, expired)).toHaveAttribute('data-state', 'expired');

	const v = await openPage(browser, 'visitor');
	const cases: [string, string][] = [
		['ab'.repeat(15), 'invites.invalid'],
		['not-a-code', 'invites.invalid'],
		[expired, 'invites.expired'],
		[code, 'invites.revoked']
	];
	for (const [c, key] of cases) {
		await v.goto(`/register?invite=${c}`);
		await expect(refusal(v, key), c).toBeVisible();
		await expect(v.getByLabel(t('auth.username'), { exact: true })).toHaveCount(0);
	}
	await v.goto('/register');
	await expect(refusal(v, 'auth.signup_invite')).toBeVisible();

	await setSignup(root, 'closed');
	await v.goto(`/register?invite=${code}`);
	await expect(refusal(v, 'auth.signup_closed')).toBeVisible();
	await openInvites(adminPage);
	await expect(adminPage.getByTestId('invites-mode')).toContainText(t('invitesadmin.mode_closed'));

	await setSignup(root, 'open');
	await v.goto(`/register?invite=${code}`);
	await expect(v.getByLabel(t('auth.username'), { exact: true })).toBeVisible();
	await expect(v.getByTestId('invite-note')).toHaveCount(0);
});

test('the Users page shows an account locked at sign-up, and Activate… lets it in', async ({
	adminPage,
	browser
}) => {
	const root = await globalAdminToken();
	const who = person('locked');
	const page = await openPage(browser, 'member');
	await page.goto('/register');
	await signUpHere(page, who);
	// what montada_signup leaves on a sign-up that broke the rules (written here by hand)
	const lock = await apiRequest(
		root,
		'update',
		[
			{
				resource_type: 'user',
				subpath: 'users',
				shortname: who.username,
				attributes: {
					is_active: false,
					payload: {
						content_type: 'json',
						body: { signup_lock: { reason: 'used_up', at: Date.now() } }
					}
				}
			}
		],
		'management'
	);
	expect(lock.status, JSON.stringify(lock.error ?? null)).toBe('success');

	await adminPage.goto('/admin/users');
	await adminPage.getByLabel(t('admin.users_search'), { exact: true }).fill(who.username);
	const row = userRow(adminPage, who.username);
	await expect(row.getByTestId('user-signup-locked')).toHaveText(t('invitesadmin.status_locked'));
	await expect(row.getByTestId('user-signup-locked')).toHaveAttribute(
		'title',
		t('invitesadmin.lock_used_up')
	);
	await row
		.getByRole('button', { name: t('admin.users_actions_for', { name: who.displayname }) })
		.click();
	await adminPage.getByTestId('user-activate-item').click();
	await expect(
		adminPage.getByRole('heading', {
			name: t('invitesadmin.activate_title', { name: who.displayname })
		})
	).toBeVisible();
	await expect(
		adminPage.getByRole('dialog').getByText(t('invitesadmin.lock_used_up'))
	).toBeVisible();
	await adminPage.getByTestId('user-activate-confirm').click();
	await expect(
		toast(adminPage, t('invitesadmin.activated_done', { name: who.displayname }))
	).toBeVisible();
	await expect(row).toContainText(t('admin.users_status_active'));

	const back = await openPage(browser, 'back');
	await loginViaUi(back, who);
});
