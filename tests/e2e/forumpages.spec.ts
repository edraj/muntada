// The Rules and About pages (Admin › Settings › Pages), end to end: the admin writes both in the
// Pages card (with its preview); Default's rail, Classic's and Jawab's footers, Saha's nav and
// Halqa's categories menu link them; /rules draws the Markdown under its title with its own head;
// the new-thread page links the rules; sign-up asks for agreement while Rules has text (the link
// opens it in a new tab) before it sends the code, and a visitor of a forum that requires sign-in
// still reads it; with no Rules there is no checkbox. No account is made. Every test puts back
// what it changes (no pages, no flags, Default, the forum open), so the specs after it register
// members without a checkbox.
import type { Browser, Page } from '@playwright/test';
import {
	apiRequest,
	captureOnFailure,
	expect,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	setForumLayout,
	t,
	test,
	userPassword,
	USERS,
	type Json
} from './fixtures';

/** Makes this run's text and names unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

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
});

const settingsUpdate = (body: Json): Json => ({
	resource_type: 'content',
	subpath: 'settings',
	shortname: 'forum',
	attributes: { payload: { content_type: 'json', body } }
});

/** Stores both pages and their flags through the API, as the card's save does. */
async function setPages(root: string, pages: { rules: string; about: string }): Promise<void> {
	const rec = (type: 'create' | 'update') =>
		apiRequest(root, type, [
			{
				resource_type: 'content',
				subpath: 'settings',
				shortname: 'pages',
				attributes: {
					is_active: true,
					payload: { content_type: 'json', schema_shortname: 'forum_pages', body: pages }
				}
			}
		]);
	const r = await rec('update');
	if (r.status !== 'success') {
		const made = await rec('create');
		expect(made.status, JSON.stringify(made.error ?? null)).toBe('success');
	}
	const flags = { rules: !!pages.rules.trim(), about: !!pages.about.trim() };
	const s = await apiRequest(root, 'update', [settingsUpdate({ pages: flags })]);
	expect(s.status, JSON.stringify(s.error ?? null)).toBe('success');
}

/** Require-login on or off: the public role switched off or on, then the settings (as the app). */
async function setRequireLogin(root: string, on: boolean): Promise<void> {
	const role = await apiRequest(
		root,
		'update',
		[
			{
				resource_type: 'role',
				subpath: 'roles',
				shortname: 'montada_public',
				attributes: { is_active: !on }
			}
		],
		'management'
	);
	expect(role.status, JSON.stringify(role.error ?? null)).toBe('success');
	const s = await apiRequest(root, 'update', [
		settingsUpdate({ access: { require_login_to_read: on, signup: 'open' } })
	]);
	expect(s.status, JSON.stringify(s.error ?? null)).toBe('success');
}

test('the admin writes Rules and About; every layout links them; /rules draws them', async ({
	browser
}) => {
	const root = await globalAdminToken();
	try {
		const admin = await openPage(browser, 'admin');
		await loginViaUi(admin, USERS.admin);
		await admin.goto('/admin/settings');
		const card = admin.getByTestId('pages-card');
		await expect(card.getByText(t('sitepages.admin_title'), { exact: true })).toBeVisible();
		// the install wrote the marker: no update hint, the fields are on
		await expect(card.getByTestId('member-tags-needs-update')).toHaveCount(0);
		const rules = card.getByLabel(t('sitepages.rules'), { exact: true });
		await expect(rules).toBeEnabled();
		await rules.fill(`## Be kind\n\nNo **spam**, ${RUN}.`);
		await card
			.getByLabel(t('sitepages.about'), { exact: true })
			.fill(`A forum about *bread* ${RUN}.`);
		await card.getByText(t('sitepages.preview'), { exact: true }).first().click();
		await expect(card.getByTestId('pages-preview-rules').locator('strong')).toHaveText('spam');
		await card.getByRole('button', { name: t('sitepages.save'), exact: true }).click();
		await expect(admin.getByText(t('sitepages.saved'))).toBeVisible();

		// a visitor: Default's rail links both, and /rules draws the Markdown with its own head
		const visitor = await openPage(browser, 'visitor');
		await visitor.goto('/');
		const rail = visitor.getByTestId('rail');
		await expect(rail.getByTestId('nav-about')).toBeVisible();
		await rail.getByTestId('nav-rules').click();
		await visitor.waitForURL((u) => u.pathname === '/rules');
		const page = visitor.getByTestId('forum-page-rules');
		await expect(
			page.getByRole('heading', { level: 1, name: t('sitepages.rules_title') })
		).toBeVisible();
		await expect(page.locator('.md h2')).toHaveText('Be kind');
		await expect(page.locator('.md strong')).toHaveText('spam');
		await expect(rail.getByTestId('nav-rules')).toHaveAttribute('aria-current', 'page');
		await expect(visitor).toHaveTitle(new RegExp(`^${t('sitepages.rules_title')} · `));
		await expect(visitor.locator('link[rel="canonical"]')).toHaveAttribute(
			'href',
			/^http:\/\/[^/]+\/rules$/
		);
		await expect(visitor.locator('meta[name="robots"]')).toHaveCount(0);

		// Classic links them in its footer
		await setForumLayout(root, 'classic');
		await visitor.goto('/');
		const footer = visitor.getByRole('navigation', { name: t('sitepages.nav'), exact: true });
		await expect(footer.getByTestId('nav-rules')).toBeVisible();
		await footer.getByTestId('nav-about').click();
		await expect(visitor.getByTestId('forum-page-about').locator('.md em')).toHaveText('bread');

		// Jawab's footer, Saha's nav, and Halqa's categories menu
		await setForumLayout(root, 'jawab');
		await visitor.goto('/');
		await expect(footer.getByTestId('nav-rules')).toBeVisible();
		await expect(footer.getByTestId('nav-about')).toBeVisible();
		await setForumLayout(root, 'saha');
		await visitor.goto('/');
		const saha = visitor.getByTestId('saha-nav');
		await expect(saha.getByTestId('nav-rules')).toBeVisible();
		await expect(saha.getByTestId('nav-about')).toBeVisible();
		await setForumLayout(root, 'halqa');
		await visitor.goto('/');
		await visitor.getByTestId('halqa-rail-categories').click();
		const menu = visitor.getByTestId('halqa-categories');
		await expect(menu.getByTestId('nav-about')).toBeVisible();
		await menu.getByTestId('nav-rules').click();
		await expect(visitor.getByTestId('forum-page-rules').locator('.md h2')).toHaveText('Be kind');

		// the new-thread page links the rules, in a new tab
		await admin.goto('/new');
		const read = admin.getByTestId('new-thread-rules');
		await expect(read).toHaveAttribute('href', '/rules');
		await expect(read).toHaveAttribute('target', '_blank');
	} finally {
		await setForumLayout(root, 'default');
		await setPages(root, { rules: '', about: '' });
	}
});

test('sign-up asks for agreement while the forum has rules; without rules there is no checkbox', async ({
	browser
}) => {
	const root = await globalAdminToken();
	const user = `e2e_pg_${RUN}`;
	try {
		await setPages(root, { rules: `Be kind, ${RUN}.`, about: '' });
		const visitor = await openPage(browser, 'visitor');
		await visitor.goto('/register');
		await visitor.getByLabel(t('auth.username'), { exact: true }).fill(user);
		await expect(visitor.getByText(t('auth.username_available'))).toBeVisible();
		await visitor.getByLabel(t('auth.displayname'), { exact: true }).fill('Pages E2E');
		await visitor.getByLabel(t('auth.email'), { exact: true }).fill(`${user}@e2e.test`);
		await visitor
			.getByRole('textbox', { name: t('auth.password'), exact: true })
			.fill(userPassword());
		await visitor.getByLabel(t('auth.password_confirm'), { exact: true }).fill(userPassword());

		const agree = visitor.getByRole('checkbox', { name: t('sitepages.agree'), exact: true });
		await expect(agree).not.toBeChecked();
		const read = visitor.getByRole('link', { name: t('sitepages.read_rules') });
		await expect(read).toHaveAttribute('href', '/rules');
		await expect(read).toHaveAttribute('target', '_blank');
		const next = visitor.getByRole('button', { name: t('auth.continue'), exact: true });
		await next.click();
		await expect(visitor.getByText(t('sitepages.agree_required'))).toBeVisible();
		await expect(visitor.getByLabel(t('auth.code'), { exact: true })).toHaveCount(0);

		// ticked: the code is sent (no account is made: the agreement is the form's own check)
		await agree.check();
		await expect(visitor.getByText(t('sitepages.agree_required'))).toHaveCount(0);
		await next.click();
		await expect(visitor.getByLabel(t('auth.code'), { exact: true })).toBeVisible();

		// a forum that requires sign-in: its visitors still read the rules sign-up links to
		await setRequireLogin(root, true);
		const closed = await openPage(browser, 'closed');
		await closed.goto('/rules');
		await expect(closed.getByTestId('forum-page-rules')).toContainText(`Be kind, ${RUN}.`);
		await expect(closed).toHaveURL(/\/rules$/);
		await setRequireLogin(root, false);

		// no rules: no checkbox
		await setPages(root, { rules: '', about: '' });
		const other = await openPage(browser, 'other');
		await other.goto('/register');
		await expect(other.getByLabel(t('auth.username'), { exact: true })).toBeVisible();
		await expect(other.getByRole('checkbox')).toHaveCount(0);
		await expect(other.getByRole('link', { name: t('sitepages.read_rules') })).toHaveCount(0);
		// and /rules is not found (noindex)
		await other.goto('/rules');
		await expect(other.getByText(t('pages.not_found_title'))).toBeVisible();
		await expect(other.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
	} finally {
		await setRequireLogin(root, false);
		await setPages(root, { rules: '', about: '' });
	}
});
