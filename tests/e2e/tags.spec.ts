// Member tags and groups (member tags spec), end to end: tags on posts and how admins hand them
// out (the tags pages, groups, the Users page's Tags… dialog), the bookkeeping's failures and
// Re-apply, and "Update forum" on a forum from before member tags. Tara and Omar are this
// spec's own members; their threads are seeded through dmart's API. The tests build on each
// other (a tag, then a group, then more tags), so they run in order. The last one turns the
// forum back into one without member tags and updates it, which is why this project runs after
// every other one (playwright.config.ts).
// A "failed write" is the app's own request to dmart, dropped by Playwright (page.route).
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
	secrets,
	seedReplies,
	SPACE,
	seedThread,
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

const TARA: User = { username: 'e2e_tara', email: 'e2e_tara@e2e.test', displayname: 'Tara E2E' };
const OMAR: User = { username: 'e2e_omar', email: 'e2e_omar@e2e.test', displayname: 'Omar E2E' };

interface SeedTag {
	key: string;
	en: string;
	ar: string;
	color: string;
}
/** Made through the tag form (its key is minted there). */
const SPONSOR = { en: 'Sponsor', ar: 'راعٍ' };
/** The rest are stored through dmart's API, in settings order. */
const CREW: SeedTag = { key: 'tcrew0000', en: 'Crew', ar: 'الطاقم', color: '#9a3412' };
const MORE: SeedTag[] = [
	{ key: 'tfounder0', en: 'Founder', ar: 'مؤسس', color: '#6d28d9' },
	{ key: 'tveteran0', en: 'Veteran', ar: 'قديم', color: '#0f766e' },
	{ key: 'thelper00', en: 'Helper', ar: 'مساعد', color: '#be185d' },
	{ key: 'tartist00', en: 'Artist', ar: 'فنان', color: '#1d4ed8' }
];
const HELPER = MORE[2];
const GROUP = `Mod team ${RUN}`;

let taraThread: SeededThread;
let omarThread: SeededThread;
const TARA_REPLY = `Tara answers in her own thread ${RUN}.`;
const OMAR_REPLY = `Omar chimes in ${RUN}.`;
const TARA_ON_OMAR = `Tara replies to Omar ${RUN}.`;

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

async function signedIn(browser: Browser, user: User) {
	const page = await openPage(browser, user.username);
	await loginViaUi(page, user);
	return page;
}

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, TARA);
	await ensureMember(browser, OMAR);
	const tara = await apiToken(TARA);
	const omar = await apiToken(OMAR);
	taraThread = await seedThread(tara, { title: `Tara's thread ${RUN}`, replies: [TARA_REPLY] });
	await seedReplies(omar, taraThread, [OMAR_REPLY]);
	omarThread = await seedThread(omar, { title: `Omar's thread ${RUN}` });
	await seedReplies(tara, omarThread, [TARA_ON_OMAR]);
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
const userRow = (page: Page, user: string) =>
	page.locator(`[data-testid="user-row"][data-user="${user}"]`);
/** A row of the member tag list, by the key on its chip. */
const tagRow = (page: Page, key: string) =>
	page.getByTestId('tag-row').filter({ has: page.locator(`[data-tag="${key}"]`) });
const replyCard = (page: Page, text: string) =>
	page.getByTestId('reply-card').filter({ hasText: text });
/** The member tag chips of a post. */
const tagsOf = (post: Locator) => post.getByTestId('member-tags');
/** A tag form's name field in one language. */
const nameField = (page: Page, lang: 'en' | 'ar') =>
	page
		.locator('form')
		.getByRole('group', { name: t('customize.field_name'), exact: true })
		.getByLabel(t(`customize.lang_${lang}`), { exact: true });
/** A step of the setup wizard's checklist (listed inside its category). */
const wizardStep = (page: Page, label: string) =>
	page.getByTestId('install-step').filter({ hasText: label });

/** The computed background of `el` as [r, g, b]. */
async function background(el: Locator): Promise<number[]> {
	const css = await el.evaluate((e) => getComputedStyle(e).backgroundColor);
	return (css.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
}

/** Waits for `ms` of real time (to see that nothing more is sent). */
const quiet = (ms = 2000) => new Promise((r) => setTimeout(r, ms));

/** The names each of the page's `/badges` queries asked for, in order (one entry per query). */
function badgeQueries(page: Page): string[][] {
	const seen: string[][] = [];
	page.on('request', (r) => {
		if (r.method() !== 'POST' || !/\/query$/.test(new URL(r.url()).pathname)) return;
		const q = r.postDataJSON() as { subpath?: string; filter_shortnames?: string[] } | null;
		if (q?.subpath?.replace(/^\/+/, '') === 'badges') seen.push(q.filter_shortnames ?? []);
	});
	return seen;
}

/* ------------------------------------------------------------------ flows */

/** The Users page, narrowed to `user` by its search box. */
async function findUser(admin: Page, user: User): Promise<Locator> {
	await admin.goto('/admin/users');
	await admin.getByRole('searchbox', { name: t('admin.users_search') }).fill(user.username);
	const row = userRow(admin, user.username);
	await expect(row).toBeVisible();
	return row;
}

/** Opens `user`'s Tags… dialog from their row of the Users page. */
async function openTagsDialog(admin: Page, user: User): Promise<Locator> {
	const row = await findUser(admin, user);
	await row
		.getByRole('button', { name: t('admin.users_actions_for', { name: user.displayname }) })
		.click();
	await admin.getByRole('menuitem', { name: t('membertags.user_tags_menu') }).click();
	const dialog = admin.getByTestId('user-tags-dialog');
	await expect(dialog.getByTestId('user-tags-checklist')).toBeVisible();
	return dialog;
}

/** Ticks `names` in `user`'s Tags… dialog and saves. */
async function giveTags(admin: Page, user: User, names: string[]): Promise<void> {
	const dialog = await openTagsDialog(admin, user);
	for (const name of names) {
		const box = dialog.getByRole('checkbox', { name, exact: true });
		await box.click();
		await expect(box).toBeChecked();
	}
	await dialog.getByTestId('user-tags-save').click();
	await expect(
		toast(admin, t('membertags.user_tags_saved', { name: user.displayname }))
	).toBeVisible();
	await expect(dialog).toBeHidden();
}

/** Signs the dmart global admin in to the setup wizard (answering the code when asked). */
async function wizardSignIn(page: Page): Promise<void> {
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
}

/* ------------------------------------------------------------------ dmart's side */

interface StoredTag {
	key: string;
	builtin: boolean;
	name: { en?: string; ar?: string };
	color: string;
}
const stored = (s: SeedTag): StoredTag => ({
	key: s.key,
	builtin: false,
	name: { en: s.en, ar: s.ar },
	color: s.color
});

function ok(j: Json, what: string): void {
	expect(j.status, `${what}: ${JSON.stringify(j.error ?? null)}`).toBe('success');
}

type Rec = { shortname: string; attributes?: { payload?: { body?: Json } } & Json };
const records = (j: Json) => (j.records as Rec[] | undefined) ?? [];

/** The body of `/<subpath>/<shortname>`, read as `token` (null when it can't be read). */
async function bodyOf(
	token: string,
	subpath: string,
	shortname: string,
	space?: string
): Promise<Json | null> {
	const j = await apiQuery(
		token,
		{ subpath, exact_subpath: true, filter_shortnames: [shortname], retrieve_json_payload: true },
		space
	);
	return records(j).find((r) => r.shortname === shortname)?.attributes?.payload?.body ?? null;
}

/** Changes the stored member tags (an update replaces the list and keeps the rest). */
async function changeTags(token: string, change: (tags: StoredTag[]) => StoredTag[]) {
	const body = await bodyOf(token, 'settings', 'forum');
	const tags = change((body?.member_tags as StoredTag[] | undefined) ?? []);
	ok(
		await apiRequest(token, 'update', [
			{
				resource_type: 'content',
				subpath: 'settings',
				shortname: 'forum',
				attributes: {
					payload: {
						content_type: 'json',
						schema_shortname: 'forum_settings',
						body: { member_tags: tags }
					}
				}
			}
		]),
		'member tags'
	);
}

const adminToken = () => apiToken(USERS.admin);

/** The app's writes to dmart that touch `user`'s /badges entry. */
function badgeWriteOf(route: Route, user: string): boolean {
	const req = route.request();
	if (req.method() !== 'POST') return false;
	const body = req.postDataJSON() as { records?: { subpath?: string; shortname?: string }[] };
	return (body?.records ?? []).some(
		(r) => r.subpath?.replace(/^\/+/, '') === 'badges' && r.shortname === user
	);
}

/**
 * Drops the app's writes of `user`'s /badges entry (a failed write), after `delay` ms. Returns
 * the function that lets them through again.
 */
async function failBadgeWrites(page: Page, user: string, delay = 0) {
	const url = `${DMART_URL}/managed/request`;
	const handler = async (route: Route) => {
		if (!badgeWriteOf(route, user)) return route.fallback();
		if (delay) await new Promise((r) => setTimeout(r, delay));
		await route.abort('failed');
	};
	await page.route(url, handler);
	return () => page.unroute(url, handler);
}

/** Holds every write of a /badges or /people entry for `delay` ms (to see a run's progress). */
async function slowTagWrites(page: Page, delay: number): Promise<void> {
	await page.route(`${DMART_URL}/managed/request`, async (route) => {
		const req = route.request();
		const body = req.method() === 'POST' ? (req.postDataJSON() as { records?: Json[] }) : null;
		const slow = (body?.records ?? []).some((r) => /^\/*(badges|people)$/.test(String(r.subpath)));
		if (slow) await new Promise((r) => setTimeout(r, delay));
		await route.fallback();
	});
}

/** Waits for the dashboard's read of the member tags status entry (it holds the tile). */
const statusRead = (page: Page) => page.waitForResponse((r) => r.url().includes('badges_status'));

/**
 * Turns the forum back into one from before member tags, as dmart's global admin: no badges,
 * groups or people folders (nor their entries), no badge, group or status schemas, a person
 * schema without the role bookkeeping fields, grants without those folders, and no member tags
 * stored in the settings.
 */
async function forumWithoutMemberTags(): Promise<void> {
	const root = await globalAdminToken();
	for (const folder of ['badges', 'groups', 'people']) {
		const j = await apiQuery(root, { subpath: folder, exact_subpath: true, limit: 500 });
		for (const r of records(j)) {
			const del = { resource_type: 'content', subpath: folder, shortname: r.shortname };
			ok(
				await apiRequest(root, 'delete', [{ ...del, attributes: {} }]),
				`${folder}/${r.shortname}`
			);
		}
		const del = { resource_type: 'folder', subpath: '/', shortname: folder, attributes: {} };
		ok(await apiRequest(root, 'delete', [del]), folder);
	}
	if (await bodyOf(root, 'settings', 'badges_status')) {
		const del = { resource_type: 'content', subpath: 'settings', shortname: 'badges_status' };
		ok(await apiRequest(root, 'delete', [{ ...del, attributes: {} }]), 'badges_status');
	}
	for (const schema of ['badge', 'member_group', 'badges_status']) {
		const del = { resource_type: 'schema', subpath: 'schema', shortname: schema, attributes: {} };
		ok(await apiRequest(root, 'delete', [del]), `schema ${schema}`);
	}
	// the person schema as the first member tags build stored it (an update merges; null drops)
	ok(
		await apiRequest(root, 'update', [
			{
				resource_type: 'schema',
				subpath: 'schema',
				shortname: 'person',
				attributes: {
					payload: {
						content_type: 'json',
						schema_shortname: 'meta_schema',
						body: { properties: { applied_role: null, pending_role: null } }
					}
				}
			}
		]),
		'person schema'
	);
	// the grants as they were before: no member tags folders
	const MGMT = 'management';
	const perms = await apiQuery(
		root,
		{
			subpath: 'permissions',
			filter_shortnames: ['montada_public_read', 'montada_admin_space'],
			limit: 2
		},
		MGMT
	);
	expect(records(perms)).toHaveLength(2);
	for (const p of records(perms)) {
		const subpaths = (p.attributes?.subpaths as Record<string, string[]>).montada;
		const older = subpaths.filter((s) => !['badges', 'groups', 'people'].includes(s));
		expect(older.length, p.shortname).toBeLessThan(subpaths.length);
		ok(
			await apiRequest(
				root,
				'update',
				[
					{
						resource_type: 'permission',
						subpath: 'permissions',
						shortname: p.shortname,
						attributes: { subpaths: { montada: older } }
					}
				],
				MGMT
			),
			p.shortname
		);
	}
	// no member tags in the settings (a null drops the key)
	ok(
		await apiRequest(root, 'update', [
			{
				resource_type: 'content',
				subpath: 'settings',
				shortname: 'forum',
				attributes: {
					payload: {
						content_type: 'json',
						schema_shortname: 'forum_settings',
						body: { member_tags: null }
					}
				}
			}
		]),
		'settings'
	);
	expect((await bodyOf(root, 'settings', 'forum'))?.member_tags).toBeUndefined();
	expect(await bodyOf(root, 'schema', 'person')).toMatchObject({
		properties: { own_role: expect.anything() }
	});
	expect((await bodyOf(root, 'schema', 'person'))?.properties).not.toHaveProperty('applied_role');
}

/* ------------------------------------------------------------------ tags on posts */

test("admin creates a tag and gives it to a member; a visitor sees it on the member's reply", async ({
	adminPage,
	browser
}) => {
	const admin = borrow('admin', adminPage);
	await admin.goto('/admin/tags');
	await admin.getByRole('link', { name: t('membertags.new'), exact: true }).click();
	await admin.waitForURL((u) => u.pathname === '/admin/tags/new');
	await nameField(admin, 'en').fill(SPONSOR.en);
	await nameField(admin, 'ar').fill(SPONSOR.ar);
	await admin
		.locator('form')
		.getByRole('button', { name: t('customize.create'), exact: true })
		.click();
	await expect(toast(admin, t('membertags.created'))).toBeVisible();
	await admin.waitForURL((u) => u.pathname === '/admin/tags');
	await expect(admin.getByTestId('tag-row').filter({ hasText: SPONSOR.en })).toBeVisible();

	// the Users page's Tags… dialog gives it to Tara directly
	await giveTags(admin, TARA, [SPONSOR.en]);
	await expect(userRow(admin, TARA.username).getByTestId('user-tags')).toContainText(SPONSOR.en);

	const visitor = await openPage(browser, 'visitor');
	await visitor.goto(taraThread.url);
	await expect(tagsOf(replyCard(visitor, TARA_REPLY))).toContainText(SPONSOR.en);
});

test('a group with the Moderator role makes a member a moderator (moderation queue opens) and shows Mod', async ({
	adminPage,
	browser
}) => {
	const admin = borrow('admin', adminPage);
	await changeTags(await adminToken(), (tags) => [...tags, stored(CREW)]);
	await admin.goto('/admin/groups');
	// (with no group yet, the empty list offers the same link)
	await admin
		.getByRole('link', { name: t('membertags.groups_new'), exact: true })
		.first()
		.click();
	await admin.waitForURL((u) => u.pathname === '/admin/groups/new');
	const form = admin.locator('form');
	await nameField(admin, 'en').fill(GROUP);
	await form.getByTestId('group-role-moderator').click();
	await form.getByTestId('group-tags-checklist').getByRole('checkbox', { name: CREW.en }).click();
	await form.getByRole('searchbox', { name: t('membertags.group_find') }).fill(OMAR.displayname);
	await form
		.getByRole('button', { name: t('membertags.group_add_named', { name: OMAR.displayname }) })
		.click();
	await expect(form.getByTestId('group-member')).toHaveCount(1);
	await form.getByRole('button', { name: t('customize.create'), exact: true }).click();
	await expect(toast(admin, t('membertags.group_created'))).toBeVisible();
	await admin.waitForURL((u) => u.pathname === '/admin/groups');

	// the Users page says where the role comes from
	const row = await findUser(admin, OMAR);
	await expect(row).toContainText(t('admin.users_role_moderator'));
	// ("through Mod team": the group's name isolated, for a name in the other script)
	const through = row.getByTestId('user-role-through');
	await expect(through).toContainText(t('membertags.role_through', { groups: '' }).trim());
	await expect(through).toContainText(GROUP);

	// Omar, signed in afresh, opens the moderation queue
	const omar = await signedIn(browser, OMAR);
	await omar.goto('/admin/moderation');
	await expect(omar.getByRole('heading', { level: 1, name: t('moderation.title') })).toBeVisible();
	await expect(omar).toHaveURL((u) => u.pathname === '/admin/moderation');

	// and everyone sees Mod, and the group's tag, on his reply
	const visitor = await openPage(browser, 'visitor');
	await visitor.goto(taraThread.url);
	const tags = tagsOf(replyCard(visitor, OMAR_REPLY));
	await expect(tags.locator('[data-tag="mod"]')).toHaveText('Mod');
	await expect(tags.locator(`[data-tag="${CREW.key}"]`)).toHaveText(CREW.en);
});

test('a moderator demoted outside the forum is put back by their Moderator group, and the Users page says so', async ({
	adminPage
}) => {
	const admin = borrow('admin', adminPage);
	// dmart's own admin takes the moderator role off Omar, who is still in the Moderator group
	const root = await globalAdminToken();
	const account = async () =>
		records(
			await apiQuery(
				root,
				{ subpath: 'users', filter_shortnames: [OMAR.username], limit: 1 },
				'management'
			)
		)[0]?.attributes?.roles as string[];
	const staff = [`${SPACE}_moderator`, `${SPACE}_admin`];
	const roles = (await account()).filter((r) => !staff.includes(r));
	ok(
		await apiRequest(
			root,
			'update',
			[
				{ resource_type: 'user', subpath: 'users', shortname: OMAR.username, attributes: { roles } }
			],
			'management'
		),
		'demote Omar'
	);

	// the Users page finds his Mod tag at odds with his role and repairs it: the group wins
	// (rulings R9, R11), and a notice names him, the role and the group
	await admin.goto('/admin/users');
	const note = admin
		.locator('[data-sonner-toast]')
		.filter({ hasText: OMAR.displayname })
		.filter({ hasText: GROUP });
	await expect(note).toContainText(t('admin.users_role_moderator'));
	await expect(note).toContainText(t('membertags.repair_role_hint'));
	expect(await account()).toContain(`${SPACE}_moderator`);
	const row = await findUser(admin, OMAR);
	await expect(row).toContainText(t('admin.users_role_moderator'));
});

test("removing the member from the group restores Member and removes the group's tags", async ({
	adminPage,
	browser
}) => {
	const admin = borrow('admin', adminPage);
	await admin.goto('/admin/groups');
	await admin.getByRole('link', { name: t('membertags.group_edit', { name: GROUP }) }).click();
	const form = admin.locator('form');
	await form
		.getByRole('button', {
			name: t('membertags.group_remove_named', { name: OMAR.displayname })
		})
		.click();
	await expect(form.getByTestId('group-member')).toHaveCount(0);
	await form.getByRole('button', { name: t('customize.save'), exact: true }).click();
	await expect(toast(admin, t('membertags.group_saved'))).toBeVisible();

	const row = await findUser(admin, OMAR);
	await expect(row).toContainText(t('admin.users_role_member'));
	await expect(row.getByTestId('user-role-through')).toHaveCount(0);

	const visitor = await openPage(browser, 'visitor');
	await visitor.goto(taraThread.url);
	// Tara's chips mean the page's badges are read: Omar's reply has none now
	await expect(tagsOf(replyCard(visitor, TARA_REPLY))).toContainText(SPONSOR.en);
	await expect(tagsOf(replyCard(visitor, OMAR_REPLY))).toHaveCount(0);

	// a member again: the admin pages send him home
	const omar = await signedIn(browser, OMAR);
	await omar.goto('/admin/moderation');
	await omar.waitForURL((u) => u.pathname === '/');
});

test('built-in tags have no Delete; their colour change shows on posts', async ({
	adminPage,
	browser
}) => {
	const admin = borrow('admin', adminPage);
	await admin.goto('/admin/tags');
	for (const key of ['admin', 'mod', 'author']) {
		await expect(tagRow(admin, key).getByTestId('tag-builtin')).toBeVisible();
		await expect(tagRow(admin, key).getByTestId('tag-delete')).toHaveCount(0);
	}
	await expect(
		admin.getByTestId('tag-row').filter({ hasText: SPONSOR.en }).getByTestId('tag-delete')
	).toBeVisible();

	const visitor = await openPage(browser, 'visitor');
	await visitor.goto(taraThread.url);
	const author = tagsOf(replyCard(visitor, TARA_REPLY)).locator('[data-tag="author"]');
	await expect(author).toBeVisible();
	// the default Author colour is a green
	const [r0, g0, b0] = await background(author);
	expect(g0).toBeGreaterThan(Math.max(r0, b0));

	await tagRow(admin, 'author')
		.getByRole('link', { name: t('membertags.edit', { name: 'Author' }) })
		.click();
	await admin.waitForURL((u) => u.pathname === '/admin/tags/author');
	// no Delete on its page either
	await expect(admin.getByTestId('tag-delete')).toHaveCount(0);
	await admin.locator('form input[type="color"]').fill('#7c3aed');
	await admin
		.locator('form')
		.getByRole('button', { name: t('customize.save'), exact: true })
		.click();
	await expect(toast(admin, t('membertags.saved'))).toBeVisible();

	// a violet now
	await visitor.reload();
	await expect
		.poll(async () => {
			const [r, g, b] = await background(author);
			return b > g && r > g;
		})
		.toBe(true);
});

test(`Author shows on the thread starter's replies and not on others'; "started this" is gone`, async ({
	browser
}) => {
	const visitor = await openPage(browser, 'visitor');
	await visitor.goto(taraThread.url);
	await expect(visitor.getByTestId('first-post').locator('[data-tag="author"]')).toHaveText(
		'Author'
	);
	await expect(tagsOf(replyCard(visitor, TARA_REPLY)).locator('[data-tag="author"]')).toHaveText(
		'Author'
	);
	// Omar's reply has no Author (and no tag at all: the page's badges are read by now)
	await expect(replyCard(visitor, OMAR_REPLY).locator('[data-tag]')).toHaveCount(0);
	// the words the Author chip replaced
	for (const words of ['started this', 'asked this'])
		await expect(visitor.locator('main')).not.toContainText(words);

	// in Omar's thread Tara is no author
	await visitor.goto(omarThread.url);
	await expect(tagsOf(replyCard(visitor, TARA_ON_OMAR))).toContainText(SPONSOR.en);
	await expect(replyCard(visitor, TARA_ON_OMAR).locator('[data-tag="author"]')).toHaveCount(0);
});

test("a thread page reads its authors' tags with one query, and one more after a refocus or a revisit past their max age", async ({
	browser
}) => {
	const visitor = await openPage(browser, 'visitor');
	// the page's clock, to be 11 minutes later without waiting for them
	await visitor.clock.install();
	const reads = badgeQueries(visitor);
	await visitor.goto(taraThread.url);
	await expect(tagsOf(replyCard(visitor, TARA_REPLY))).toContainText(SPONSOR.en);
	await quiet();
	expect(reads).toHaveLength(1);
	expect(reads[0]).toEqual(expect.arrayContaining([TARA.username, OMAR.username]));

	// back in the tab past the tags' max age: one query for every author, not one each
	await visitor.clock.fastForward('11:00');
	await visitor.evaluate(() => window.dispatchEvent(new Event('focus')));
	await expect.poll(() => reads.length).toBeGreaterThan(1);
	await quiet();
	expect(reads).toHaveLength(2);
	expect(reads[1]).toEqual(expect.arrayContaining([TARA.username, OMAR.username]));

	// a revisit (in the app, the cache kept) past the max age: one query again
	await visitor.locator('a[aria-keyshortcuts="Escape"]').click();
	await visitor.waitForURL((u) => u.pathname !== taraThread.url);
	await visitor.clock.fastForward('11:00');
	await visitor.goBack();
	await visitor.waitForURL((u) => u.pathname === taraThread.url);
	await expect(tagsOf(replyCard(visitor, TARA_REPLY))).toContainText(SPONSOR.en);
	await quiet();
	expect(reads).toHaveLength(3);
	expect(reads[2]).toEqual(expect.arrayContaining([TARA.username, OMAR.username]));
});

test('a person with 5 tags shows 3 and "+2", and the tooltip lists the other two', async ({
	adminPage,
	browser
}) => {
	const admin = borrow('admin', adminPage);
	await changeTags(await adminToken(), (tags) => [...tags, ...MORE.map(stored)]);
	await giveTags(
		admin,
		TARA,
		MORE.map((m) => m.en)
	);

	const visitor = await openPage(browser, 'visitor');
	await visitor.goto(omarThread.url);
	const card = replyCard(visitor, TARA_ON_OMAR);
	const tags = tagsOf(card);
	// settings order: Sponsor, then Founder, Veteran; Helper and Artist behind "+2"
	await expect(tags.locator('[data-tag]')).toHaveText([SPONSOR.en, 'Founder', 'Veteran']);
	const more = tags.getByTestId('member-tags-more');
	await expect(more).toHaveText('+2');
	await expect(more).toHaveAccessibleName(t('common.more_tags', { count: 2, n: 2 }));
	await more.hover();
	await expect(visitor.locator('[data-slot="tooltip-content"]')).toContainText('Helper, Artist');
	// and a screen reader hears every tag on her name
	await expect(
		card.getByRole('link', { name: TARA.displayname, exact: true })
	).toHaveAccessibleDescription('Sponsor, Founder, Veteran, Helper, Artist');
});

test('in Arabic the chips sit after the name on the right-to-left line', async ({ browser }) => {
	const page = await openPage(browser, 'arabic', { locale: 'ar' });
	await page.goto(omarThread.url);
	const card = replyCard(page, TARA_ON_OMAR);
	const tags = tagsOf(card);
	await expect(tags.locator('[data-tag]')).toHaveText([SPONSOR.ar, 'مؤسس', 'قديم']);

	// after the name: to its left, on the same line
	const name = (await card
		.getByRole('link', { name: TARA.displayname, exact: true })
		.boundingBox())!;
	const chips = (await tags.boundingBox())!;
	expect(chips.x + chips.width).toBeLessThanOrEqual(name.x + 1);
	expect(Math.abs(chips.y + chips.height / 2 - (name.y + name.height / 2))).toBeLessThan(
		name.height
	);

	// "+2" reads +2, not 2+: the plus sign is drawn left of the digit
	const more = tags.getByTestId('member-tags-more');
	await expect(more).toHaveText('+2');
	const order = await more.evaluate((el) => {
		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		const left = (re: RegExp) => {
			walker.currentNode = el;
			for (let n = walker.nextNode(); n; n = walker.nextNode()) {
				const i = (n.textContent ?? '').search(re);
				if (i < 0) continue;
				const range = document.createRange();
				range.setStart(n, i);
				range.setEnd(n, i + 1);
				return range.getBoundingClientRect().left;
			}
			return NaN;
		};
		return { plus: left(/\+/), digit: left(/\d/) };
	});
	expect(order.plus).toBeLessThan(order.digit);
});

/* ------------------------------------------------------------------ failures and Re-apply */

test('deleting a tag while a write fails lists who was not updated, and the dashboard warns', async ({
	adminPage
}) => {
	const admin = borrow('admin', adminPage);
	// nothing is out of date yet: no tile
	const read = statusRead(admin);
	await admin.goto('/admin');
	await read;
	await expect(admin.getByRole('heading', { name: t('admin.dash_title') })).toBeVisible();
	await expect(admin.getByTestId('badges-stale-tile')).toHaveCount(0);

	// Tara's /badges write fails while Helper is deleted
	const restore = await failBadgeWrites(admin, TARA.username);
	await admin.goto('/admin/tags');
	await tagRow(admin, HELPER.key)
		.getByRole('button', { name: t('membertags.delete_named', { name: HELPER.en }) })
		.click();
	const dialog = admin.getByTestId('delete-tag-dialog');
	await expect(dialog).toContainText(t('membertags.delete_body', { count: 1, n: 1 }));
	await dialog.getByRole('button', { name: t('customize.delete'), exact: true }).click();
	await expect(toast(admin, t('membertags.delete_failed', { count: 1, n: 1 }))).toBeVisible();
	await expect(dialog.getByRole('alert')).toContainText(TARA.username);
	await dialog.getByRole('button', { name: t('common.close'), exact: true }).click();
	await expect(dialog).toBeHidden();
	// the tag is deleted all the same
	await expect(tagRow(admin, HELPER.key)).toHaveCount(0);
	await restore();

	await admin.goto('/admin');
	const tile = admin.getByTestId('badges-stale-tile');
	await expect(tile).toContainText(t('membertags.stale_tile_title'));
	await tile.click();
	await admin.waitForURL((u) => u.pathname === '/admin/tags');
});

test('Re-apply after a simulated failed write clears the dashboard warning', async ({
	adminPage
}) => {
	const admin = borrow('admin', adminPage);
	await admin.goto('/admin/tags');
	await expect(admin.getByTestId('badges-stale-notice')).toBeVisible();

	// still failing: Re-apply shows its progress, then who it could not update
	const restore = await failBadgeWrites(admin, TARA.username, 1500);
	await admin.getByTestId('reapply').click();
	const progress = admin.getByTestId('run-progress');
	await expect(progress).toContainText(t('membertags.reapply_title'));
	await expect(progress).toContainText(/\d+ of \d+/);
	await expect(toast(admin, t('membertags.reapply_failed', { count: 1, n: 1 }))).toBeVisible();
	const failed = admin.getByTestId('reapply-failed');
	await expect(failed).toContainText(t('membertags.reapply_failed', { count: 1, n: 1 }));
	await expect(failed.getByRole('listitem')).toHaveText([TARA.username]);
	await expect(progress).toHaveCount(0);
	await restore();

	// an account that no longer exists left a tag list behind
	const ghost = `e2e_gone_${RUN}`;
	ok(
		await apiRequest(await adminToken(), 'create', [
			content('badges', ghost, 'badge', { tags: [CREW.key] })
		]),
		'ghost badge'
	);

	// the write goes through: everything is up to date, and Re-apply says whom it removed
	await expect(admin.getByTestId('reapply')).toHaveAttribute('title', t('membertags.reapply_hint'));
	await admin.getByTestId('reapply').click();
	const done = toast(admin, t('membertags.reapply_done'));
	await expect(done).toBeVisible();
	await expect(done).toContainText(t('membertags.reapply_removed', { count: 1, n: 1 }));
	const removed = admin.getByTestId('reapply-removed');
	await expect(removed).toContainText(t('membertags.reapply_removed', { count: 1, n: 1 }));
	await expect(
		removed.getByRole('list', { name: t('membertags.removed_people') }).getByRole('listitem')
	).toHaveText([ghost]);
	expect(await bodyOf(await adminToken(), 'badges', ghost)).toBeNull();
	await expect(failed).toHaveCount(0);
	await expect(admin.getByTestId('badges-stale-notice')).toHaveCount(0);

	const read = statusRead(admin);
	await admin.goto('/admin');
	await read;
	await expect(admin.getByRole('heading', { name: t('admin.dash_title') })).toBeVisible();
	await expect(admin.getByTestId('badges-stale-tile')).toHaveCount(0);
});

/* ------------------------------------------------------------------ the admin pages */

test('saving a tag another tab deleted says it is gone', async ({ adminPage }) => {
	const admin = borrow('admin', adminPage);
	const gone: SeedTag = { key: 'tgonesoon', en: 'Gone soon', ar: 'سيُحذف', color: '#475569' };
	await changeTags(await adminToken(), (tags) => [...tags, stored(gone)]);
	await admin.goto(`/admin/tags/${gone.key}`);
	await expect(nameField(admin, 'en')).toHaveValue(gone.en);

	// another tab deletes it
	const other = watch('other tab', await admin.context().newPage());
	await other.goto('/admin/tags');
	await tagRow(other, gone.key)
		.getByRole('button', { name: t('membertags.delete_named', { name: gone.en }) })
		.click();
	await other
		.getByTestId('delete-tag-dialog')
		.getByRole('button', { name: t('customize.delete'), exact: true })
		.click();
	await expect(toast(other, t('membertags.deleted'))).toBeVisible();
	await other.close();

	// this tab's save is refused: it says so, and can't save any more
	await nameField(admin, 'en').fill('Renamed');
	const save = admin
		.locator('form')
		.getByRole('button', { name: t('customize.save'), exact: true });
	await save.click();
	const banner = admin.getByTestId('tag-gone');
	await expect(banner).toContainText(t('membertags.err_tag_gone'));
	await expect(save).toBeDisabled();
	// and the list no longer shows it
	await banner.getByRole('link', { name: t('membertags.back') }).click();
	await admin.waitForURL((u) => u.pathname === '/admin/tags');
	await expect(admin.getByTestId('tag-row').filter({ hasText: SPONSOR.en })).toBeVisible();
	await expect(tagRow(admin, gone.key)).toHaveCount(0);
});

test('saving a group deleted meanwhile says it is gone, and the list drops it', async ({
	adminPage
}) => {
	const admin = borrow('admin', adminPage);
	const token = await adminToken();
	const name = `Gone group ${RUN}`;
	ok(
		await apiRequest(token, 'create', [
			content('groups', 'ggonesoon', 'member_group', {
				name: { en: name, ar: name },
				description: {},
				members: [],
				tags: []
			})
		]),
		'group'
	);
	// opened from the list, which this tab has read
	await admin.goto('/admin/groups');
	await admin.getByRole('link', { name: t('membertags.group_edit', { name }) }).click();
	await admin.waitForURL((u) => u.pathname === '/admin/groups/ggonesoon');
	// the form has the group before it goes (deleted sooner, the page says it was not found)
	await expect(nameField(admin, 'en')).toHaveValue(name);
	const del = { resource_type: 'content', subpath: 'groups', shortname: 'ggonesoon' };
	ok(await apiRequest(token, 'delete', [{ ...del, attributes: {} }]), 'group delete');

	await nameField(admin, 'en').fill(`${name} renamed`);
	await admin
		.locator('form')
		.getByRole('button', { name: t('customize.save'), exact: true })
		.click();
	const banner = admin.getByTestId('group-gone');
	await expect(banner).toContainText(t('membertags.err_group_gone'));
	await banner.getByRole('link', { name: t('membertags.group_back') }).click();
	await admin.waitForURL((u) => u.pathname === '/admin/groups');
	await expect(admin.getByTestId('group-row').filter({ hasText: GROUP })).toBeVisible();
	await expect(admin.getByTestId('group-row').filter({ hasText: name })).toHaveCount(0);
});

test('a tag opened from page 2 goes back to page 2 on Cancel and on Save', async ({
	adminPage
}) => {
	const admin = borrow('admin', adminPage);
	const token = await adminToken();
	const paged: SeedTag[] = Array.from({ length: 14 }, (_, i) => ({
		key: `tpaged${String(i).padStart(3, '0')}`,
		en: `Paged ${i + 1}`,
		ar: `صفحة ${i + 1}`,
		color: '#475569'
	}));
	const last = paged[paged.length - 1];
	const form = admin.locator('form');
	await changeTags(token, (tags) => [...tags, ...paged.map(stored)]);
	try {
		await admin.goto('/admin/tags?page=2');
		const edit = tagRow(admin, last.key).getByRole('link', {
			name: t('membertags.edit', { name: last.en })
		});
		await edit.click();
		await admin.waitForURL((u) => u.pathname === `/admin/tags/${last.key}`);
		expect(new URL(admin.url()).search).toBe('?from=2');
		await form.getByRole('button', { name: t('customize.cancel'), exact: true }).click();
		await admin.waitForURL((u) => u.pathname === '/admin/tags' && u.search === '?page=2');

		await edit.click();
		await admin.waitForURL((u) => u.pathname === `/admin/tags/${last.key}`);
		await nameField(admin, 'en').fill(`${last.en} renamed`);
		await form.getByRole('button', { name: t('customize.save'), exact: true }).click();
		await expect(toast(admin, t('membertags.saved'))).toBeVisible();
		await admin.waitForURL((u) => u.pathname === '/admin/tags' && u.search === '?page=2');
		await expect(tagRow(admin, last.key)).toContainText(`${last.en} renamed`);
	} finally {
		await changeTags(token, (tags) => tags.filter((x) => !x.key.startsWith('tpaged')));
	}
});

test('the group member picker adds several people by keyboard and keeps the focus in it', async ({
	adminPage
}) => {
	const admin = borrow('admin', adminPage);
	await admin.goto('/admin/groups/new');
	const picker = admin.getByTestId('member-picker');
	const box = picker.getByRole('searchbox', { name: t('membertags.group_find') });
	const adds = picker.getByTestId('member-add');
	const members = picker.getByTestId('group-member');
	await box.fill('e2e');
	await expect(adds.nth(2)).toBeVisible();

	// Tab to the first result, Enter adds it, the focus moves to the next one still to add
	await admin.keyboard.press('Tab');
	await expect(adds.first()).toBeFocused();
	await admin.keyboard.press('Enter');
	await expect(members).toHaveCount(1);
	await expect(adds.first()).toBeFocused();
	await admin.keyboard.press('Enter');
	await expect(members).toHaveCount(2);
	await expect(adds.first()).toBeFocused();

	// Remove by keyboard: the focus takes the Remove button in its place, then the search box
	const removes = picker.locator('[data-remove]');
	await removes.first().focus();
	await admin.keyboard.press('Enter');
	await expect(members).toHaveCount(1);
	await expect(removes.first()).toBeFocused();
	await admin.keyboard.press('Enter');
	await expect(members).toHaveCount(0);
	await expect(box).toBeFocused();
});

/* ------------------------------------------------------------------ upgrade */

test('"Update forum" on a forum without member tags adds the built-ins and tags existing moderators', async ({
	adminPage,
	browser
}) => {
	const admin = borrow('admin', adminPage);
	await forumWithoutMemberTags();

	// before the update the Member tags and Groups pages say so, and turn off what would fail
	const token = await adminToken();
	await changeTags(token, (tags) => [...tags, stored(CREW)]);
	await admin.goto('/admin/tags');
	await expect(admin.getByTestId('member-tags-needs-update')).toContainText(
		t('membertags.needs_update')
	);
	await expect(tagRow(admin, CREW.key)).toBeVisible();
	await expect(admin.getByTestId('reapply')).toBeDisabled();
	await expect(admin.getByTestId('tag-new')).toBeDisabled();
	await expect(tagRow(admin, CREW.key).getByTestId('tag-delete')).toBeDisabled();
	await admin.goto('/admin/groups');
	await expect(admin.getByTestId('member-tags-needs-update')).toContainText(
		t('membertags.needs_update')
	);
	await expect(admin.getByTestId('group-new')).toBeDisabled();
	// the header's and the empty list's New group, both off
	await expect(
		admin.getByRole('button', { name: t('membertags.groups_new'), exact: true, disabled: true })
	).toHaveCount(2);
	await changeTags(token, (tags) => tags.filter((x) => x.key !== CREW.key));

	// before the update the Users page says so, and a role change still works
	const row = await findUser(admin, OMAR);
	await expect(admin.getByTestId('member-tags-needs-update')).toContainText(
		t('membertags.needs_update')
	);
	await expect(row).toContainText(t('admin.users_role_member'));
	await row
		.getByRole('button', { name: t('admin.users_actions_for', { name: OMAR.displayname }) })
		.click();
	await expect(admin.getByRole('menuitem', { name: t('membertags.user_tags_menu') })).toHaveCount(
		0
	);
	await admin.getByRole('menuitem', { name: t('admin.users_make_moderator') }).click();
	await admin.getByRole('button', { name: t('admin.users_role_confirm') }).click();
	await expect(
		toast(
			admin,
			t('admin.users_role_done', {
				name: OMAR.displayname,
				role: t('admin.users_role_moderator')
			})
		)
	).toBeVisible();
	await expect(row).toContainText(t('admin.users_role_moderator'));

	// the global admin updates the forum; the tag writes go slowly enough to see Re-apply's progress
	const wizard = await openPage(browser, 'wizard');
	await slowTagWrites(wizard, 700);
	await wizard.goto('/setup');
	await wizard.getByRole('button', { name: t('setup.make_admin'), exact: true }).click();
	await wizardSignIn(wizard);
	await wizard.getByRole('button', { name: t('setup.update_start'), exact: true }).click();
	const progress = wizard.getByTestId('run-progress');
	await expect(progress).toContainText(t('membertags.reapply_title'));
	await expect(progress).toContainText(/\d+ of \d+/);
	await expect(wizard.getByText(t('setup.update_done'))).toBeVisible({ timeout: 90_000 });
	await expect(progress).toHaveCount(0);
	await expect(wizard.getByText(t('setup.status_failed'))).toHaveCount(0);
	await expect(wizardStep(wizard, t('setup.install.folders'))).toContainText(
		t('setup.status_created')
	);
	await expect(wizardStep(wizard, t('setup.install.permissions'))).toContainText(
		t('setup.status_updated')
	);
	await expect(wizardStep(wizard, t('setup.install.settings'))).toContainText(
		t('setup.status_updated')
	);
	await expect(wizardStep(wizard, t('membertags.wizard_step'))).toContainText(
		t('setup.status_updated')
	);
	await wizard.getByRole('button', { name: t('setup.next'), exact: true }).click();
	await wizard.getByRole('button', { name: t('setup.finish'), exact: true }).click();
	await wizard.waitForURL((u) => u.pathname === '/');

	// the built-ins are stored, and the person schema keeps the role bookkeeping again
	const root = await globalAdminToken();
	const settings = await bodyOf(root, 'settings', 'forum');
	expect((settings?.member_tags as StoredTag[]).map((x) => x.key)).toEqual([
		'admin',
		'mod',
		'author'
	]);
	expect((await bodyOf(root, 'schema', 'person'))?.properties).toMatchObject({
		applied_role: expect.anything(),
		pending_role: expect.anything()
	});

	// a member reads /badges again (the existing staff have their role tags), and can't write there
	const tara = await apiToken(TARA);
	expect(await bodyOf(tara, 'badges', OMAR.username)).toEqual({ tags: ['mod'] });
	expect(await bodyOf(tara, 'badges', USERS.admin.username)).toEqual({ tags: ['admin'] });
	const write = await apiRequest(tara, 'create', [
		content('badges', TARA.username, 'badge', { tags: ['admin'] })
	]);
	expect(write.status).not.toBe('success');
	expect(await bodyOf(tara, 'badges', TARA.username)).toBeNull();

	// visitors see Mod on Omar's reply
	const visitor = await openPage(browser, 'visitor');
	await visitor.goto(taraThread.url);
	await expect(tagsOf(replyCard(visitor, OMAR_REPLY)).locator('[data-tag="mod"]')).toHaveText(
		'Mod'
	);

	// and the Users page has member tags: no hint, Omar's chip
	const after = await findUser(admin, OMAR);
	await expect(after.getByTestId('user-tags')).toContainText('Mod');
	await expect(admin.getByTestId('member-tags-needs-update')).toHaveCount(0);
	// nor the Member tags page
	await admin.goto('/admin/tags');
	await expect(tagRow(admin, 'admin')).toBeVisible();
	await expect(admin.getByTestId('reapply')).toBeEnabled();
	await expect(admin.getByTestId('member-tags-needs-update')).toHaveCount(0);
});
