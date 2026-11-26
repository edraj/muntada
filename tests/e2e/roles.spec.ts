// Custom roles and private categories (custom roles spec, "Tests → E2E"), end to end: the admin
// makes a private category and roles through the server-admin prompt (dmart's global admin,
// answering the emailed code with the mock one when asked), gives them to people directly or
// through a group, and those people read, start threads and moderate where the roles say, while
// the others don't. Cancelling the prompt writes nothing; a dropped server write leaves a role
// Not applied until Apply now. The powers matrix mirrors in Arabic and becomes one select per
// category on phones.
// Rana, Sami and Mona are this spec's own members, registered before anything here is posted
// (so every thread seeded here counts as unread for them). The tests build on each other (the
// categories and roles of one are used by the next), so they run in order.
// A "dropped server write" is the app's own request to dmart, aborted by Playwright (page.route).
import type { Browser, Locator, Page, Route } from '@playwright/test';
import {
	apiQuery,
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	DMART_URL,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	rail,
	secrets,
	seedThread,
	SPACE,
	t,
	test,
	USERS,
	type AppContextOptions,
	type Json,
	type SeededThread,
	type User
} from './fixtures';

test.describe.configure({ mode: 'serial' });

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
const randomLetter = () => String.fromCharCode(97 + Math.floor(Math.random() * 26));
/** A search word no other post has (with a digit: dmart matches all-letter words loosely). */
const searchWord = () => `qk7${Array.from({ length: 8 }, randomLetter).join('')}`;

const RANA: User = { username: 'e2e_rana', email: 'e2e_rana@e2e.test', displayname: 'Rana E2E' };
const SAMI: User = { username: 'e2e_sami', email: 'e2e_sami@e2e.test', displayname: 'Sami E2E' };
const MONA: User = { username: 'e2e_mona', email: 'e2e_mona@e2e.test', displayname: 'Mona E2E' };

type Tier = 'pub' | 'pubstaff' | 'mem' | 'memstaff' | 'staff' | 'priv';
interface Cat {
	key: string;
	name: string;
	tier: Tier;
}
const LOUNGE: Cat = { key: 'founders_lounge', name: "Founders' lounge", tier: 'priv' };
const AREA_A: Cat = { key: 'area_a', name: 'Area A', tier: 'pub' };
const AREA_B: Cat = { key: 'area_b', name: 'Area B', tier: 'pub' };
const AREA_C: Cat = { key: 'area_c', name: 'Area C', tier: 'pub' };
const NOTICES: Cat = { key: 'notices', name: 'Notices', tier: 'memstaff' };

const FOUNDERS = { en: 'Founders', ar: 'المؤسسون' };
const AC_MODS = { en: 'A and C moderators' };
const WRITERS = { en: 'Notice writers' };
const GROUP = `Area mods ${RUN}`;

/** Unicode isolates around a name in a sentence (the app's `isolate`). */
const iso = (s: string) => `⁨${s}⁩`;

/* ------------------------------------------------------------------ pages */

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};
/** Pages owned by fixtures (captured on failure, closed by their fixture). */
let borrowed: Record<string, Page> = {};
/** Uncaught exceptions of the running test's pages: a test passes only without any. */
let crashes: string[] = [];

function watch(name: string, page: Page): Page {
	page.on('pageerror', (e) => crashes.push(`${name}: ${e.message}`));
	return page;
}

async function openPage(browser: Browser, name: string, opts: AppContextOptions = {}) {
	const page = watch(name, await newAppPage(browser, opts));
	opened[name] = page;
	return page;
}

function borrow(name: string, page: Page): Page {
	borrowed[name] = watch(name, page);
	return page;
}

async function signedIn(browser: Browser, user: User, opts: AppContextOptions = {}) {
	const page = await openPage(browser, user.username, opts);
	await loginViaUi(page, user, opts.locale);
	return page;
}

test.beforeAll(async ({ browser }) => {
	// before anything is posted here: every thread this spec seeds is new to them
	for (const u of [RANA, SAMI, MONA]) await ensureMember(browser, u);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, { ...opened, ...borrowed });
	for (const page of Object.values(opened)) await page.context().close();
	const seen = crashes;
	opened = {};
	borrowed = {};
	crashes = [];
	expect(seen, 'uncaught exceptions in the pages').toEqual([]);
});

/* ------------------------------------------------------------------ locators */

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const mainForm = (page: Page) => page.getByRole('main').locator('form').first();
/** A form's name field in one language. */
const nameField = (page: Page, lang: 'en' | 'ar') =>
	mainForm(page)
		.getByRole('group', { name: t('customize.field_name'), exact: true })
		.getByLabel(t(`customize.lang_${lang}`), { exact: true });
const userRow = (page: Page, user: string) =>
	page.locator(`[data-testid="user-row"][data-user="${user}"]`);
const roleRow = (page: Page, name: string) =>
	page.getByTestId('role-row').filter({ hasText: name });
const threadRow = (page: Page, title: string) =>
	page
		.getByTestId('thread-row')
		.filter({ has: page.getByRole('link', { name: title, exact: true }) });
const modMenu = (page: Page) => page.getByTestId('first-post').getByTestId('mod-menu');
const composer = (page: Page) => page.getByRole('region', { name: t('post.reply_composer') });
/** A row's "new to you" marker (the bold title's screen-reader word). */
const isNew = (row: Locator) => row.getByText(t('lists.unread'), { exact: true });
/** The server-admin prompt. */
const prompt = (page: Page) =>
	page
		.getByRole('dialog')
		.filter({ has: page.getByRole('heading', { name: t('roles.prompt_title'), exact: true }) });
/** A checklist entry (Users dialog, group form) by the role's name. */
const roleBox = (list: Locator, name: string) =>
	list.locator('label').filter({ hasText: name }).getByRole('checkbox');

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** An accessible name that starts with `s` (a link's name also carries its counts). */
const startsWith = (s: string) => new RegExp(`^${escapeRe(s)}`);

/* ------------------------------------------------------------------ dmart's side */

type Rec = { shortname: string; attributes?: { payload?: { body?: Json } } & Json };
const records = (j: Json) => (j.records as Rec[] | undefined) ?? [];

function ok(j: Json, what: string): void {
	expect(j.status, `${what}: ${JSON.stringify(j.error ?? null)}`).toBe('success');
}

/** The body of `/<subpath>/<shortname>`, read as `token` (null when it can't be read). */
async function bodyOf(token: string, subpath: string, shortname: string): Promise<Json | null> {
	const j = await apiQuery(token, {
		subpath,
		exact_subpath: true,
		filter_shortnames: [shortname],
		retrieve_json_payload: true
	});
	return records(j).find((r) => r.shortname === shortname)?.attributes?.payload?.body ?? null;
}

interface StoredRole {
	key: string;
	name: { en?: string; ar?: string };
	powers: Record<string, string>;
	applied: Record<string, string> | null;
}

const adminToken = () => apiToken(USERS.admin);

/** The custom roles stored in the forum's settings. */
async function storedRoles(): Promise<StoredRole[]> {
	const s = await bodyOf(await adminToken(), 'settings', 'forum');
	return (s?.custom_roles as StoredRole[] | undefined) ?? [];
}

/** The stored role named `en` in English. */
async function storedRole(en: string): Promise<StoredRole> {
	const r = (await storedRoles()).find((x) => x.name.en === en);
	expect(r, `a stored role named ${en}`).toBeTruthy();
	return r!;
}

/** dmart's role record `<space>_cr_<key>` (its permission names, sorted), as the global admin. */
async function serverRole(key: string): Promise<string[] | null> {
	const j = await apiQuery(
		await globalAdminToken(),
		{ subpath: 'roles', filter_shortnames: [`${SPACE}_cr_${key}`], limit: 1 },
		'management'
	);
	const rec = records(j)[0];
	return rec ? [...((rec.attributes?.permissions as string[] | undefined) ?? [])].sort() : null;
}

/** The permission names of role `key` for `powers`, sorted (as serverRole lists them). */
const permissionsOf = (key: string, powers: string[]) =>
	powers.map((p) => `${SPACE}_crp_${key}_${p}`).sort();

/** Files an open report about `thread` as the token's member, as the app does. */
async function fileReport(token: string, thread: SeededThread, cat: Cat, note: string) {
	ok(
		await apiRequest(token, 'create', [
			content('reports', 'auto', 'report', {
				target: { subpath: thread.subpath, shortname: thread.shortname },
				reason: 'spam',
				note,
				category: cat.key,
				private: cat.tier === 'priv',
				status: 'open',
				resolution: null
			})
		]),
		`report on ${thread.title}`
	);
}

/** A write of only the who's-online heartbeat (`/profiles/<me>/presence`): every page sends it. */
function presenceOnly(body: Json): boolean {
	const records = (body as { records?: { shortname?: string; subpath?: string }[] }).records ?? [];
	return (
		records.length > 0 &&
		records.every((r) => r.shortname === 'presence' && /^\/?profiles\//.test(r.subpath ?? ''))
	);
}

/**
 * Every POST the page sends to dmart's /managed/request (its writes), from now on, but the
 * who's-online heartbeat's (a page load touches it, whatever the page does).
 */
function writesOf(page: Page): Json[] {
	const seen: Json[] = [];
	page.on('request', (r) => {
		if (r.method() !== 'POST' || new URL(r.url()).pathname !== '/managed/request') return;
		const body = r.postDataJSON() as Json;
		if (!presenceOnly(body)) seen.push(body);
	});
	return seen;
}

/** The server admin's writes of a role or its permissions (the management space). */
function serverRoleWrite(route: Route): boolean {
	const req = route.request();
	if (req.method() !== 'POST') return false;
	const body = req.postDataJSON() as {
		space_name?: string;
		records?: { resource_type?: string }[];
	} | null;
	return (
		body?.space_name === 'management' &&
		(body.records ?? []).some((r) => r.resource_type === 'permission' || r.resource_type === 'role')
	);
}

/** Drops the page's server writes of roles and permissions. Returns what lets them through. */
async function dropServerWrites(page: Page): Promise<() => Promise<void>> {
	const url = `${DMART_URL}/managed/request`;
	const handler = (route: Route) =>
		serverRoleWrite(route) ? route.abort('failed') : route.fallback();
	await page.route(url, handler);
	return () => page.unroute(url, handler);
}

/* ------------------------------------------------------------------ flows */

/** Creates a category on its own page: key, English name, access level. */
async function createCategory(admin: Page, c: Cat): Promise<void> {
	await admin.goto('/admin/categories/new');
	const form = mainForm(admin);
	await form.getByLabel(t('customize.field_key'), { exact: true }).fill(c.key);
	await nameField(admin, 'en').fill(c.name);
	await form
		.getByRole('radio', { name: new RegExp(`^${escapeRe(t(`common.tier_${c.tier}`))}`) })
		.check({ force: true });
	await form.getByRole('button', { name: t('customize.create'), exact: true }).click();
	await expect(toast(admin, t('customize.category_created'))).toBeVisible();
	await admin.waitForURL((u) => u.pathname === '/admin/categories');
}

/**
 * Signs dmart's global admin in to the open server-admin prompt and applies; answers the
 * emailed code with the mock one when dmart asks for it. Returns once the change ran: the
 * prompt closed, or it shows a failure.
 */
async function signInAsServerAdmin(page: Page): Promise<void> {
	const dialog = prompt(page);
	await expect(dialog).toBeVisible();
	await dialog.getByLabel(t('roles.prompt_username'), { exact: true }).fill('dmart');
	await dialog
		.getByLabel(t('roles.prompt_password'), { exact: true })
		.fill(secrets().adminPassword);
	const submit = dialog.getByRole('button', { name: t('roles.apply'), exact: true });
	await submit.click();
	const code = dialog.getByLabel(t('roles.prompt_code'), { exact: true });
	const failure = dialog.getByRole('alert');
	const settle = (p: Promise<unknown>, v: string) =>
		p.then(
			() => v,
			() => new Promise<string>(() => {}) // only the first outcome decides
		);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const outcome = await Promise.race([
		settle(code.waitFor({ timeout: 60_000 }), 'code'),
		settle(dialog.waitFor({ state: 'hidden', timeout: 60_000 }), 'closed'),
		settle(failure.waitFor({ timeout: 60_000 }), 'failed'),
		new Promise<string>((r) => (timer = setTimeout(() => r('timeout'), 61_000)))
	]);
	clearTimeout(timer);
	expect(outcome, 'the prompt answers the sign-in').not.toBe('timeout');
	if (outcome !== 'code') return;
	await code.fill(secrets().mockOtp);
	await submit.click();
	await Promise.race([
		settle(dialog.waitFor({ state: 'hidden', timeout: 60_000 }), 'closed'),
		settle(failure.waitFor({ timeout: 60_000 }), 'failed')
	]);
}

/**
 * Creates a role on /admin/roles/new: its names, then the matrix cells `cells`
 * ("<category>-<power>"), through the prompt. Back on the list, Applied.
 */
async function createRole(
	admin: Page,
	name: { en: string; ar?: string },
	cells: string[]
): Promise<StoredRole> {
	await admin.goto('/admin/roles/new');
	await nameField(admin, 'en').fill(name.en);
	if (name.ar) await nameField(admin, 'ar').fill(name.ar);
	for (const cell of cells) {
		const box = admin.getByTestId(`powers-cell-${cell}`);
		await box.click();
		await expect(box).toBeChecked();
	}
	await admin.getByTestId('role-save').click();
	await signInAsServerAdmin(admin);
	await expect(prompt(admin)).toBeHidden();
	await expect(toast(admin, t('roles.created'))).toBeVisible();
	await admin.waitForURL((u) => u.pathname === '/admin/roles');
	await expect(roleRow(admin, name.en).getByTestId('role-status')).toHaveAttribute(
		'data-status',
		'applied'
	);
	return storedRole(name.en);
}

/** The Users page, narrowed to `user` by its search box. */
async function findUser(admin: Page, user: User): Promise<Locator> {
	await admin.goto('/admin/users');
	await admin.getByRole('searchbox', { name: t('admin.users_search') }).fill(user.username);
	const row = userRow(admin, user.username);
	await expect(row).toBeVisible();
	return row;
}

/** Gives `user` the role `name` in their Custom roles… dialog of the Users page. */
async function giveRole(admin: Page, user: User, name: string): Promise<Locator> {
	const row = await findUser(admin, user);
	await row
		.getByRole('button', { name: t('admin.users_actions_for', { name: user.displayname }) })
		.click();
	await admin.getByRole('menuitem', { name: t('membertags.custom_roles_menu') }).click();
	const dialog = admin.getByTestId('user-roles-dialog');
	const box = roleBox(dialog.getByTestId('user-roles-checklist'), name);
	await box.click();
	await expect(box).toBeChecked();
	await dialog.getByTestId('user-roles-save').click();
	await expect(
		toast(admin, t('membertags.custom_roles_saved', { name: user.displayname }))
	).toBeVisible();
	await expect(dialog).toBeHidden();
	return row;
}

/* ------------------------------------------------------------------ reading through a role */

test('the admin makes a private category and a "Founders" role with Read through the prompt; a member given it sees the category in the rail, Latest (new to them) and search; another member does not', async ({
	adminPage,
	browser
}) => {
	const admin = borrow('admin', adminPage);
	await createCategory(admin, LOUNGE);

	// the role, through the prompt: its line names the role and what it reads
	await admin.goto('/admin/roles');
	await admin.getByTestId('role-new').click();
	await admin.waitForURL((u) => u.pathname === '/admin/roles/new');
	await nameField(admin, 'en').fill(FOUNDERS.en);
	await nameField(admin, 'ar').fill(FOUNDERS.ar);
	await admin.getByTestId(`powers-cell-${LOUNGE.key}-read`).click();
	await admin.getByTestId('role-save').click();
	const dialog = prompt(admin);
	await expect(dialog).toContainText(t('roles.prompt_body'));
	await expect(dialog.getByTestId('server-admin-summary')).toHaveText(
		t('roles.prompt_summary', {
			name: iso(FOUNDERS.en),
			powers: t('roles.prompt_read', { categories: iso(LOUNGE.name) })
		})
	);
	await signInAsServerAdmin(admin);
	await expect(dialog).toBeHidden();
	await expect(toast(admin, t('roles.created'))).toBeVisible();
	await admin.waitForURL((u) => u.pathname === '/admin/roles');
	const row = roleRow(admin, FOUNDERS.en);
	await expect(row.getByTestId('role-status')).toHaveAttribute('data-status', 'applied');
	await expect(row.getByTestId('role-powers')).toHaveText(t('roles.summary_read', { count: 1 }));

	// stored Applied, and dmart has the role with its permissions (Read: read and interact)
	const founders = await storedRole(FOUNDERS.en);
	expect(founders).toMatchObject({
		powers: { [LOUNGE.key]: 'read' },
		applied: { [LOUNGE.key]: 'read' }
	});
	expect(await serverRole(founders.key)).toEqual(permissionsOf(founders.key, ['read', 'interact']));

	// the lounge's page lists the role in its Roles section, open there (the category is private):
	// read-only, its level in words and its name a link to the role's own page
	await admin.goto(`/admin/categories/${LOUNGE.key}`);
	const section = admin.getByTestId('category-roles');
	await expect(section).toHaveAttribute('open', '');
	const listed = section.getByTestId(`category-role-${founders.key}`);
	await expect(listed.getByTestId('category-role-level')).toHaveText(t('roles.power_read'));
	await expect(listed.getByTestId('category-role-not-applied')).toHaveCount(0);
	await expect(listed.getByRole('link', { name: FOUNDERS.en, exact: true })).toHaveAttribute(
		'href',
		`/admin/roles/${founders.key}`
	);
	await expect(section.getByRole('checkbox')).toHaveCount(0);

	// a thread in the lounge, and one everyone reads, both with the same search word
	const word = searchWord();
	const token = await adminToken();
	const secret = await seedThread(token, {
		title: `Lounge plans ${word} ${RUN}`,
		category: LOUNGE.key,
		tier: LOUNGE.tier
	});
	const open = await seedThread(token, { title: `Open plans ${word} ${RUN}` });

	// Rana gets the role on the Users page: a chip on her row, and the role's filter lists her
	const rana = await giveRole(admin, RANA, FOUNDERS.en);
	await expect(rana.getByTestId('user-custom-roles')).toContainText(FOUNDERS.en);
	await admin.goto(`/admin/users?role=${founders.key}`);
	await expect(userRow(admin, RANA.username)).toBeVisible();
	await expect(admin.getByTestId('user-row')).toHaveCount(1);
	await admin.goto('/admin/roles');
	await expect(roleRow(admin, FOUNDERS.en).getByTestId('role-people')).toContainText(
		t('roles.people_count', { count: 1 })
	);

	// Rana, signed in afresh: the lounge in the rail (with its lock), both threads in Latest, new
	// to her, and both found by the search word
	const holder = await signedIn(browser, RANA);
	const lounge = rail(holder).getByRole('link', { name: startsWith(LOUNGE.name) });
	await expect(lounge).toBeVisible();
	await expect(lounge).toContainText(t('front.private_category'));
	await expect(threadRow(holder, secret.title)).toBeVisible();
	await expect(threadRow(holder, open.title)).toBeVisible();
	await expect(isNew(threadRow(holder, secret.title))).toHaveCount(1);
	await expect(isNew(threadRow(holder, open.title))).toHaveCount(1);
	await holder.goto(`/search?q=${word}`);
	await expect(threadRow(holder, secret.title)).toBeVisible();
	await expect(threadRow(holder, open.title)).toBeVisible();
	// she reads the thread; her role doesn't let her reply, and the page says so in those words
	await holder.goto(secret.url);
	await expect(holder.getByRole('heading', { level: 1 })).toContainText(secret.title);
	await expect(holder.getByTestId('no-reply-note')).toHaveText(t('front.role_read_only_replies'));
	await expect(composer(holder)).toHaveCount(0);

	// Sami, without the role: no lounge, only the open thread (new to him), one search hit
	const other = await signedIn(browser, SAMI);
	await expect(rail(other).getByRole('link', { name: startsWith('General') })).toBeVisible();
	await expect(rail(other).getByRole('link', { name: startsWith(LOUNGE.name) })).toHaveCount(0);
	await expect(threadRow(other, open.title)).toBeVisible();
	await expect(threadRow(other, secret.title)).toHaveCount(0);
	await expect(isNew(threadRow(other, open.title))).toHaveCount(1);
	await other.goto(`/search?q=${word}`);
	await expect(threadRow(other, open.title)).toBeVisible();
	await expect(threadRow(other, secret.title)).toHaveCount(0);
	await other.goto(secret.url);
	await expect(other.getByText(t('front.thread_not_found'), { exact: true })).toBeVisible();
});

/* ------------------------------------------------------------------ moderating through a group */

test('a group with "A and C moderators": its member sees ModMenu only in A and C threads, the queue shows only A and C reports, and the move dialog offers only A and C', async ({
	adminPage,
	browser
}) => {
	const admin = borrow('admin', adminPage);
	for (const c of [AREA_A, AREA_B, AREA_C]) await createCategory(admin, c);
	await createRole(admin, AC_MODS, [`${AREA_A.key}-moderate`, `${AREA_C.key}-moderate`]);

	// the group form: ticking a custom role is an edit (leaving asks first)
	await admin.goto('/admin/groups/new');
	const form = mainForm(admin);
	const box = roleBox(form.getByTestId('group-roles-checklist'), AC_MODS.en);
	await box.click();
	await expect(box).toBeChecked();
	const asked: string[] = [];
	admin.on('dialog', (d) => {
		asked.push(d.message());
		void d.dismiss();
	});
	await admin.getByRole('link', { name: t('membertags.group_back') }).click();
	await expect.poll(() => asked).toEqual([t('customize.leave_unsaved')]);
	await expect(admin).toHaveURL((u) => u.pathname === '/admin/groups/new');
	admin.removeAllListeners('dialog');

	// the group gives the role to Mona
	await nameField(admin, 'en').fill(GROUP);
	await form.getByRole('searchbox', { name: t('membertags.group_find') }).fill(MONA.displayname);
	await form
		.getByRole('button', { name: t('membertags.group_add_named', { name: MONA.displayname }) })
		.click();
	await expect(form.getByTestId('group-member')).toHaveCount(1);
	await form.getByRole('button', { name: t('customize.create'), exact: true }).click();
	await expect(toast(admin, t('membertags.group_created'))).toBeVisible();
	await admin.waitForURL((u) => u.pathname === '/admin/groups');

	// a thread and a report in each area
	const rana = await apiToken(RANA);
	const threads = new Map<Cat, SeededThread>();
	for (const c of [AREA_A, AREA_B, AREA_C]) {
		const th = await seedThread(rana, { title: `In ${c.name} ${RUN}`, category: c.key });
		threads.set(c, th);
		await fileReport(rana, th, c, `Report about ${c.name} ${RUN}`);
	}

	// Mona moderates A and C, not B
	const mona = await signedIn(browser, MONA);
	for (const c of [AREA_A, AREA_B, AREA_C]) {
		const th = threads.get(c)!;
		await mona.goto(th.url);
		await expect(mona.getByRole('heading', { level: 1 })).toContainText(th.title);
		await expect(modMenu(mona)).toHaveCount(c === AREA_B ? 0 : 1);
	}

	// the queue names her categories and lists only their reports
	await mona.goto('/admin/moderation');
	await expect(mona.getByRole('heading', { level: 1, name: t('moderation.title') })).toBeVisible();
	const both = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format([
		AREA_A.name,
		AREA_C.name
	]);
	await expect(mona.getByTestId('queue-scope')).toHaveText(
		t('moderation.queue_scope', { categories: both })
	);
	const reports = mona.getByTestId('report');
	await expect(reports.filter({ hasText: `Report about ${AREA_A.name} ${RUN}` })).toHaveCount(1);
	await expect(reports.filter({ hasText: `Report about ${AREA_C.name} ${RUN}` })).toHaveCount(1);
	await expect(reports.filter({ hasText: `Report about ${AREA_B.name} ${RUN}` })).toHaveCount(0);
	await expect(reports).toHaveCount(2);

	// moving the A thread offers C only (A is where it is)
	const inA = threads.get(AREA_A)!;
	await mona.goto(inA.url);
	await modMenu(mona).click();
	await mona.getByRole('menuitem', { name: t('moderation.move'), exact: true }).click();
	const move = mona.getByRole('dialog').filter({ hasText: t('moderation.move_title') });
	const targets = move.getByLabel(t('moderation.move_to')).locator('option:not([value=""])');
	await expect(targets).toHaveCount(1);
	await expect(targets).toHaveText(AREA_C.name);
	await mona.keyboard.press('Escape');
	await expect(move).toBeHidden();

	// she locks it, and still replies under the lock banner (she moderates it)
	await modMenu(mona).click();
	await mona.getByRole('menuitem', { name: t('moderation.lock'), exact: true }).click();
	await expect(toast(mona, t('moderation.locked_done'))).toBeVisible();
	await expect(mona.getByTestId('lock-banner')).toBeVisible();
	const text = `A moderator's word on the locked thread ${RUN}.`;
	await composer(mona)
		.getByRole('button', { name: t('post.reply_placeholder') })
		.click();
	await composer(mona)
		.getByRole('textbox', { name: t('post.reply_label'), exact: true })
		.fill(text);
	await composer(mona)
		.getByRole('button', { name: t('post.reply_submit'), exact: true })
		.click();
	await expect(mona.getByTestId('reply-card').filter({ hasText: text })).toBeVisible();

	// a member sees the lock banner and no composer there
	const member = await signedIn(browser, SAMI);
	await member.goto(inA.url);
	await expect(member.getByTestId('lock-banner')).toBeVisible();
	await expect(member.getByTestId('reply-card').filter({ hasText: text })).toBeVisible();
	await expect(composer(member)).toHaveCount(0);
});

/* ------------------------------------------------------------------ starting threads */

test('Start threads through a role in a members-read, staff-post category: the composer offers it', async ({
	adminPage,
	browser
}) => {
	const admin = borrow('admin', adminPage);
	await createCategory(admin, NOTICES);
	await createRole(admin, WRITERS, [`${NOTICES.key}-start`]);
	await giveRole(admin, SAMI, WRITERS.en);

	const option = (page: Page, name: string) =>
		page.getByLabel(t('post.category'), { exact: true }).locator('option', { hasText: name });

	// Rana, without the role, reads Notices but can't start a thread there
	const rana = await signedIn(browser, RANA);
	await rana.goto('/new');
	await expect(option(rana, 'General')).toHaveCount(1);
	await expect(option(rana, NOTICES.name)).toHaveCount(0);

	// Sami's composer offers it, and the thread goes through
	const sami = await signedIn(browser, SAMI);
	await sami.goto('/new');
	await expect(option(sami, NOTICES.name)).toHaveCount(1);
	const title = `A notice from Sami ${RUN}`;
	await sami.goto(`/new?category=${NOTICES.key}`);
	await sami.getByLabel(t('post.title'), { exact: true }).fill(title);
	await sami
		.getByRole('textbox', { name: t('post.body'), exact: true })
		.fill('Posted through the Notice writers role.');
	await sami.getByRole('button', { name: t('post.create_submit'), exact: true }).click();
	await sami.waitForURL((u) => u.pathname.startsWith(`/t/${NOTICES.key}/`));
	await expect(sami.getByRole('heading', { level: 1 })).toContainText(title);
});

/* ------------------------------------------------------------------ the prompt */

test('cancelling the prompt writes nothing', async ({ adminPage }) => {
	const admin = borrow('admin', adminPage);
	const before = await storedRoles();
	const writes = writesOf(admin);

	// a new role: Create opens the prompt, Cancel closes it
	await admin.goto('/admin/roles/new');
	await nameField(admin, 'en').fill('Never saved');
	await admin.getByTestId('powers-cell-general-read').click();
	await admin.getByTestId('role-save').click();
	const dialog = prompt(admin);
	await expect(dialog.getByLabel(t('roles.prompt_username'), { exact: true })).toBeVisible();
	await dialog.getByRole('button', { name: t('roles.cancel'), exact: true }).click();
	await expect(dialog).toBeHidden();
	// still on the form, with what was typed
	await expect(admin).toHaveURL((u) => u.pathname === '/admin/roles/new');
	await expect(nameField(admin, 'en')).toHaveValue('Never saved');

	// nothing was sent, nothing changed
	await new Promise((r) => setTimeout(r, 1000));
	expect(writes, 'writes sent to dmart').toEqual([]);
	expect(await storedRoles()).toEqual(before);
});

test('a dropped server write shows Not applied and the dashboard tile; Apply now clears both', async ({
	adminPage
}) => {
	const admin = borrow('admin', adminPage);
	const tile = admin.getByTestId('roles-pending-tile');
	const name = `Dropped write ${RUN}`;
	await admin.goto('/admin');
	await expect(admin.getByRole('heading', { name: t('admin.dash_title') })).toBeVisible();
	await expect(tile).toHaveCount(0);

	// the role's permissions never reach dmart: the prompt names the step, with Try again
	const restore = await dropServerWrites(admin);
	await admin.goto('/admin/roles/new');
	const writes = writesOf(admin);
	await nameField(admin, 'en').fill(name);
	await admin.getByTestId(`powers-cell-${AREA_B.key}-read`).click();
	await admin.getByTestId('role-save').click();
	await signInAsServerAdmin(admin);
	const dialog = prompt(admin);
	await expect(dialog.getByRole('alert')).toContainText(t('roles.step_server'));
	await expect(
		dialog.getByRole('button', { name: t('roles.try_again'), exact: true })
	).toBeVisible();
	await dialog.getByRole('button', { name: t('roles.cancel'), exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(admin.getByTestId('role-not-applied')).toHaveText(t('roles.saved_not_applied'));
	await restore();
	// (what was sent: the definition in the forum's settings; the server writes, dropped)
	const sent = (space: string) => writes.filter((w) => w.space_name === space);
	expect(sent(SPACE).length).toBeGreaterThan(0);
	expect(sent('management').length).toBeGreaterThan(0);

	// stored but Not applied: the list says so and offers Apply now; dmart has no such role
	const dropped = await storedRole(name);
	expect(dropped.applied ?? null).toBeNull(); // dmart 1.7.14 and later leave the null out
	expect(await serverRole(dropped.key)).toBeNull();
	await admin.goto('/admin/roles');
	const row = roleRow(admin, name);
	await expect(row.getByTestId('role-status')).toHaveAttribute('data-status', 'not_applied');
	await expect(row.getByTestId('role-status')).toContainText(t('roles.status_not_applied'));

	// the dashboard warns and links to Roles
	await admin.goto('/admin');
	await expect(tile).toContainText(t('roles.tile_title'));
	await expect(tile).toContainText(t('roles.tile_body', { count: 1 }));
	await tile.click();
	await admin.waitForURL((u) => u.pathname === '/admin/roles');

	// Apply now, through the prompt: Applied, and the tile is gone
	await row.getByTestId('role-apply').click();
	await expect(prompt(admin).getByTestId('server-admin-summary')).toContainText(name);
	await signInAsServerAdmin(admin);
	await expect(prompt(admin)).toBeHidden();
	await expect(toast(admin, t('roles.applied'))).toBeVisible();
	await expect(row.getByTestId('role-status')).toHaveAttribute('data-status', 'applied');
	await expect(row.getByTestId('role-apply')).toHaveCount(0);
	expect(await serverRole(dropped.key)).toEqual(permissionsOf(dropped.key, ['read', 'interact']));
	await admin.goto('/admin');
	await expect(admin.getByRole('heading', { name: t('admin.dash_title') })).toBeVisible();
	await expect(tile).toHaveCount(0);
});

/* ------------------------------------------------------------------ the matrix */

test('in Arabic the matrix mirrors (categories on the right, Read nearest) and works with Tab and Space', async ({
	browser
}) => {
	const general = (await bodyOf(await adminToken(), 'categories', 'general'))?.name as {
		ar: string;
	};
	const page = await signedIn(browser, USERS.admin, { locale: 'ar' });
	await page.goto('/admin/roles/new');
	const matrix = page.getByTestId('powers-matrix');
	await expect(matrix).toBeVisible();

	// right to left: the category column, then Read, Reply, Start threads, Moderate
	const centre = async (l: Locator) => {
		const b = (await l.boundingBox())!;
		return b.x + b.width / 2;
	};
	const xs = [
		await centre(matrix.locator('thead th').first()),
		...(await Promise.all(
			['read', 'reply', 'start', 'moderate'].map((p) => centre(page.getByTestId(`powers-all-${p}`)))
		))
	];
	for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeLessThan(xs[i - 1]);
	const cell = (p: string) => page.getByTestId(`powers-cell-general-${p}`);
	const row = matrix.getByTestId('powers-row').filter({ has: cell('read') });
	expect(await centre(cell('read'))).toBeLessThan(await centre(row.locator('th')));

	// each box says its category and power
	const power = (p: string) => t(`roles.power_${p}`, {}, 'ar');
	await expect(cell('reply')).toHaveAttribute(
		'aria-label',
		t('roles.cell_label', { category: general.ar, power: power('reply') }, 'ar')
	);

	// Tab goes along the row in reading order; Space ticks (and unticks) down the ladder
	await cell('read').focus();
	await page.keyboard.press('Space');
	await expect(cell('read')).toBeChecked();
	await page.keyboard.press('Tab');
	await expect(cell('reply')).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(cell('start')).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(cell('moderate')).toBeFocused();
	await page.keyboard.press('Space');
	for (const p of ['read', 'reply', 'start', 'moderate']) await expect(cell(p)).toBeChecked();
	await page.keyboard.press('Shift+Tab');
	await expect(cell('start')).toBeFocused();
	await page.keyboard.press('Space');
	for (const p of ['read', 'reply']) await expect(cell(p)).toBeChecked();
	for (const p of ['start', 'moderate']) await expect(cell(p)).not.toBeChecked();
	await expect(page.getByTestId('role-summary')).toContainText(
		t('roles.summary_line', { power: power('reply'), categories: iso(general.ar) }, 'ar')
	);
});

test('below 640px the matrix is one select per category', async ({ browser }) => {
	const page = await signedIn(browser, USERS.admin, { viewport: { width: 375, height: 812 } });
	await page.goto('/admin/roles/new');
	const list = page.getByTestId('powers-list');
	await expect(list).toBeVisible();
	await expect(page.getByTestId('powers-matrix')).toBeHidden();

	// one select per category (the table's rows), each None and the four powers
	const categories = await page.getByTestId('powers-row').count();
	expect(categories).toBeGreaterThanOrEqual(6);
	await expect(list.getByRole('combobox')).toHaveCount(categories);
	const general = list.getByRole('combobox', { name: /General/ });
	await expect(general.locator('option')).toHaveCount(5);
	expect(
		await general.locator('option').evaluateAll((os) => os.map((o) => o.getAttribute('value')))
	).toEqual(['', 'read', 'reply', 'start', 'moderate']);

	// picking a level sets the role's power there, as the boxes would
	await general.selectOption('reply');
	await expect(page.getByTestId('role-summary')).toContainText(
		t('roles.summary_line', { power: t('roles.power_reply'), categories: iso('General') })
	);
	await expect(page.getByTestId('powers-cell-general-reply')).toBeChecked();
	await expect(page.getByTestId('powers-cell-general-start')).not.toBeChecked();
	// and nothing scrolls sideways
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
