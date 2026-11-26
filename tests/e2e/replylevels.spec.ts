// The members-reply levels (members-reply levels spec), end to end: the admin makes a category
// where staff post, with a thread in it, then switches it to "Everyone reads · members reply"
// (the thread moves with the category). A member finds no New thread there but replies to the
// moved thread, in the app and through dmart's API; dmart refuses the member's own thread, also
// when it is made in two steps (a record with no schema, then an edit giving it a thread
// schema), and lets the member edit their reply. A moderator of this spec's own starts a thread
// there; a visitor reads the category and its threads but can't reply; the category page lists
// its roles read-only. A member's own question thread from before its category became a
// members-reply one stays theirs: in the app they accept an answer on it, edit it and delete it.
// A custom role's Start lets its holder start a thread there with a photo, then edit and delete
// it in the app. A custom role's Reply alone, in a category where staff post, never starts a
// thread there, also in two steps. In Arabic, the category page offers the two levels and lists
// its roles.
// Registered last: no other spec sees these categories. The tests build on each other, in order.
import type { Browser, Locator, Page } from '@playwright/test';
import {
	apiQuery,
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	markdownOf,
	newAppPage,
	png,
	secrets,
	seedReplies,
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

/** Makes this run's titles unique. */
const RUN = Date.now().toString(36);

const NEWS = { key: 'e2e_news', name: 'E2E News' };
/** Where the category's threads sit once it is at the new level. */
const NEWS_FOLDER = `c/pubreply/${NEWS.key}`;
/** This spec's own moderator (promoted here), so it needs no other spec's. */
const NEWSMOD: User = {
	username: 'e2e_newsmod',
	email: 'e2e_newsmod@e2e.test',
	displayname: 'News Mod'
};
/** The member who replies (a plain member: no other spec bans them or gives them a role). */
const MEMBER = USERS.dave;

/** The thread the admin seeds before the switch (its folder follows the category's level). */
let news: SeededThread | undefined;
/** The thread the moderator starts at the new level. */
const MOD_TITLE = `Staff announcement ${RUN}`;
/** The member's reply posted in the app. */
const UI_REPLY = `Thanks for the notes, Dave here (${RUN}).`;
/** The title the member tries to give a record of their own (never a thread). */
const SNEAKY_TITLE = `Member thread in two steps ${RUN}`;

/** A Q&A category that starts where members post, then becomes a members-reply one. */
const ASK = { key: 'e2e_ask', name: 'E2E Ask' };
/** Where its threads sit once it is at the new level. */
const ASK_FOLDER = `c/pubreply/${ASK.key}`;
/** The member's question there, asked before the switch. */
let question: SeededThread | undefined;
/** The admin's answer to it. */
const ANSWER = `Restart it once a week (${RUN}).`;

/** This spec's holder of a custom role with Start on the news category. */
const WRITER: User = {
	username: 'e2e_newswriter',
	email: 'e2e_newswriter@e2e.test',
	displayname: 'News Writer'
};
const WRITERS = { en: 'News writers' };
/** A category where staff post, made through the API, for the Reply-only role. */
const DESK = { key: 'e2e_desk', name: 'E2E Desk' };
const DESK_FOLDER = `c/pubstaff/${DESK.key}`;
const REPLIER: User = {
	username: 'e2e_deskreplier',
	email: 'e2e_deskreplier@e2e.test',
	displayname: 'Desk Replier'
};
const REPLIERS = { en: 'Desk repliers' };
/** The stored key of the News writers role (the Roles list's rows carry it). */
let writersKey = '';

/* ------------------------------------------------------------------ pages */

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};
/** Pages owned by fixtures (captured on failure, closed by their fixture). */
let borrowed: Record<string, Page> = {};

async function openPage(
	browser: Browser,
	name: string,
	opts: AppContextOptions = {}
): Promise<Page> {
	const page = await newAppPage(browser, opts);
	opened[name] = page;
	return page;
}

async function signedIn(browser: Browser, user: User, opts: AppContextOptions = {}): Promise<Page> {
	const page = await openPage(browser, user.username, opts);
	await loginViaUi(page, user, opts.locale);
	return page;
}

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, { ...opened, ...borrowed });
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
	borrowed = {};
});

/* ------------------------------------------------------------------ locators */

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const mainForm = (page: Page) => page.getByRole('main').locator('form').first();
const tierRadio = (page: Page, tier: string) =>
	mainForm(page).getByRole('radio', { name: new RegExp(`^${t(`common.tier_${tier}`)}`) });
const categoryRow = (page: Page, key: string) => page.locator(`li#category-${key}`);
const threadRow = (page: Page, title: string) =>
	page
		.getByTestId('thread-row')
		.filter({ has: page.getByRole('link', { name: title, exact: true }) });
const newThread = (page: Page) =>
	page.getByRole('link', { name: t('common.new_thread'), exact: true });
const composer = (page: Page) => page.getByRole('region', { name: t('post.reply_composer') });
const replyCard = (page: Page, text: string) =>
	page.getByTestId('reply-card').filter({ hasText: text });
const firstPost = (page: Page) => page.getByTestId('first-post');
/** A form's name field in one language. */
const nameField = (page: Page, lang: 'en' | 'ar') =>
	mainForm(page)
		.getByRole('group', { name: t('customize.field_name'), exact: true })
		.getByLabel(t(`customize.lang_${lang}`), { exact: true });
const roleRow = (page: Page, name: string) =>
	page.getByTestId('role-row').filter({ hasText: name });
const userRow = (page: Page, user: string) =>
	page.locator(`[data-testid="user-row"][data-user="${user}"]`);
/** The server-admin prompt. */
const prompt = (page: Page) =>
	page
		.getByRole('dialog')
		.filter({ has: page.getByRole('heading', { name: t('roles.prompt_title'), exact: true }) });
/** A checklist entry (the Users page's Custom roles dialog) by the role's name. */
const roleBox = (list: Locator, name: string) =>
	list.locator('label').filter({ hasText: name }).getByRole('checkbox');

/** Whether every <img> in `scope` has loaded real pixels. */
async function imagesLoaded(scope: Locator): Promise<number[]> {
	return scope
		.locator('.md img')
		.evaluateAll((imgs) =>
			(imgs as HTMLImageElement[]).map((i) => (i.complete ? i.naturalWidth : -1))
		);
}

/* ------------------------------------------------------------------ dmart's side */

type Rec = { shortname: string; attributes?: Json & { payload?: Json & { body?: Json } } };
const records = (j: Json) => (j.records as Rec[] | undefined) ?? [];

/** Keeps dmart's answer in the test's report (what each server check got back). */
function noteAnswer(what: string, j: Json): void {
	test.info().annotations.push({
		type: 'dmart',
		description: `${what}: ${j.status} ${JSON.stringify(j.error ?? records(j).map((r) => r.shortname))}`
	});
}

function ok(j: Json, what: string): void {
	expect(j.status, `${what}: ${JSON.stringify(j.error ?? null)}`).toBe('success');
}

/** A thread body as the app stores one. */
const threadBody = (title: string): Json => ({
	title,
	body: `${title}: the opening post.`,
	tags: [],
	deleted: false,
	accepted_reply: null,
	poll: null,
	fields: {}
});

/** The record `/<subpath>/<shortname>` read as `token` (undefined when it can't be read). */
async function recordOf(token: string, subpath: string, shortname: string) {
	const j = await apiQuery(token, {
		subpath,
		exact_subpath: true,
		filter_shortnames: [shortname],
		retrieve_json_payload: true
	});
	return records(j).find((r) => r.shortname === shortname);
}

/**
 * Makes `user` a moderator as the Users page does: the admin's session writes the account's
 * roles, the ladder up to moderator (rolesForForumRole) added and its other roles kept.
 */
async function makeModerator(user: User): Promise<void> {
	const token = await apiToken(USERS.admin);
	const j = await apiQuery(
		token,
		{ subpath: 'users', filter_types: ['user'], filter_shortnames: [user.username], limit: 1 },
		'management'
	);
	const current = (records(j)[0]?.attributes?.roles as string[] | undefined) ?? [];
	const roles = [...new Set([...current, `${SPACE}_member`, `${SPACE}_moderator`])];
	ok(
		await apiRequest(
			token,
			'update',
			[
				{ resource_type: 'user', subpath: 'users', shortname: user.username, attributes: { roles } }
			],
			'management'
		),
		`promote ${user.username}`
	);
}

/**
 * Keeps every patch the page sends to dmart, with dmart's answer, in the test's report (what an
 * edit, a delete or an accept in the app sent, and what dmart said).
 */
function notePatches(page: Page, who: string): void {
	page.on('response', async (res) => {
		const req = res.request();
		if (req.method() !== 'POST' || new URL(req.url()).pathname !== '/managed/request') return;
		const sent = req.postDataJSON() as Json | null;
		if (sent?.request_type !== 'patch') return;
		const answer = await res.text().catch(() => `HTTP ${res.status()}`);
		try {
			test.info().annotations.push({
				type: 'dmart',
				description: `${who}'s patch ${JSON.stringify(sent.records)}: ${answer}`
			});
		} catch {
			// the test is over
		}
	});
}

/**
 * The Q&A category, made through dmart's API as its global admin (as the Classic spec makes its
 * forums): its folder where members post, taking questions, and its entry.
 */
async function makeAskCategory(): Promise<void> {
	const root = await globalAdminToken();
	const folder = {
		resource_type: 'folder',
		subpath: 'c/pub',
		shortname: ASK.key,
		attributes: {
			is_active: true,
			payload: {
				content_type: 'json',
				body: {
					content_resource_types: ['content'],
					content_schema_shortnames: ['thread_question']
				}
			}
		}
	};
	ok(await apiRequest(root, 'create', [folder]), `folder c/pub/${ASK.key}`);
	const entry = content('categories', ASK.key, 'category', {
		key: ASK.key,
		name: { en: ASK.name },
		description: {},
		icon: 'folder',
		color: '#0369a1',
		order: 9100,
		parent: null,
		post_types: ['question'],
		tier: 'pub'
	});
	ok(await apiRequest(root, 'create', [entry]), `category ${ASK.key}`);
}

/** The Desk category at "Everyone reads · staff post", through the API (as makeAskCategory). */
async function makeDeskCategory(): Promise<void> {
	const root = await globalAdminToken();
	const folder = {
		resource_type: 'folder',
		subpath: 'c/pubstaff',
		shortname: DESK.key,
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
	ok(await apiRequest(root, 'create', [folder]), `folder ${DESK_FOLDER}`);
	const entry = content('categories', DESK.key, 'category', {
		key: DESK.key,
		name: { en: DESK.name },
		description: {},
		icon: 'folder',
		color: '#0369a1',
		order: 9200,
		parent: null,
		post_types: ['discussion'],
		tier: 'pubstaff'
	});
	ok(await apiRequest(root, 'create', [entry]), `category ${DESK.key}`);
}

/**
 * On the category's page, moves it from level `from` to `to`: Save, then the move-confirm
 * dialog (the category holds threads), and back on the list.
 */
async function switchLevel(
	admin: Page,
	cat: { key: string; name: string },
	from: string,
	to: string
): Promise<void> {
	await admin.goto(`/admin/categories/${cat.key}`);
	await expect(
		admin.getByRole('heading', { level: 1, name: t('customize.category_edit', { name: cat.name }) })
	).toBeVisible();
	await expect(tierRadio(admin, from)).toBeChecked();
	await tierRadio(admin, to).check({ force: true });
	await mainForm(admin)
		.getByRole('button', { name: t('customize.save'), exact: true })
		.click();
	const dialog = admin.getByRole('dialog');
	await expect(dialog).toContainText(t(`common.tier_${to}`));
	await dialog.getByRole('button', { name: t('customize.move_confirm'), exact: true }).click();
	await expect(toast(admin, t('customize.category_saved'))).toBeVisible();
	await admin.waitForURL((u) => u.pathname === '/admin/categories');
	await expect(categoryRow(admin, cat.key)).toContainText(t(`common.tier_${to}`));
}

/** The thread's record as the admin reads it: its schema and body. */
async function storedThread(subpath: string, shortname: string) {
	const rec = await recordOf(await apiToken(USERS.admin), subpath, shortname);
	expect(rec, `${subpath}/${shortname} is stored`).toBeTruthy();
	return {
		schema: String(rec?.attributes?.payload?.schema_shortname ?? ''),
		body: (rec?.attributes?.payload?.body ?? {}) as Json
	};
}

/** Edits the first post in the app: its title and body, then Save. */
async function editThread(page: Page, title: string, body: string): Promise<void> {
	const first = firstPost(page);
	await first.getByRole('button', { name: t('post.more_actions') }).click();
	await page.getByRole('menuitem', { name: t('common.edit') }).click();
	await first.getByLabel(t('post.title'), { exact: true }).fill(title);
	await first.getByRole('textbox', { name: t('post.body'), exact: true }).fill(body);
	await first.getByRole('button', { name: t('common.save'), exact: true }).click();
	await expect(toast(page, t('post.edit_saved'))).toBeVisible();
	await expect(page.getByRole('heading', { level: 1 })).toContainText(title);
}

/** Deletes the first post in the app, through its confirm dialog. */
async function deleteThread(page: Page): Promise<void> {
	await firstPost(page)
		.getByRole('button', { name: t('post.more_actions') })
		.click();
	await page.getByRole('menuitem', { name: t('common.delete') }).click();
	await page
		.getByRole('dialog')
		.getByRole('button', { name: t('common.delete'), exact: true })
		.click();
	await expect(toast(page, t('post.deleted_done'))).toBeVisible();
}

/* ------------------------------------------------------------------ custom roles (as roles.spec) */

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
 * Creates a role on /admin/roles/new: its English name, then the matrix cells `cells`
 * ("<category>-<power>"), through the prompt. Back on the list, Applied. Returns its key.
 */
async function createRole(admin: Page, name: { en: string }, cells: string[]): Promise<string> {
	await admin.goto('/admin/roles/new');
	await nameField(admin, 'en').fill(name.en);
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
	const settings = await recordOf(await apiToken(USERS.admin), 'settings', 'forum');
	const roles = (settings?.attributes?.payload?.body?.custom_roles ?? []) as {
		key: string;
		name: { en?: string };
	}[];
	const key = roles.find((r) => r.name.en === name.en)?.key;
	expect(key, `a stored role named ${name.en}`).toBeTruthy();
	return key!;
}

/** Gives `user` the role `name` in their Custom roles… dialog of the Users page. */
async function giveRole(admin: Page, user: User, name: string): Promise<void> {
	await admin.goto('/admin/users');
	await admin.getByRole('searchbox', { name: t('admin.users_search') }).fill(user.username);
	const row = userRow(admin, user.username);
	await expect(row).toBeVisible();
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
}

/* ------------------------------------------------------------------ the admin */

test('the admin creates a category where staff post, and a thread in it', async ({ adminPage }) => {
	borrowed.admin = adminPage;
	await adminPage.goto('/admin/categories/new');
	await expect(
		adminPage.getByRole('heading', { level: 1, name: t('customize.category_new') })
	).toBeVisible();
	const form = mainForm(adminPage);
	await form.getByLabel(t('customize.field_key'), { exact: true }).fill(NEWS.key);
	await form
		.getByRole('group', { name: t('customize.field_name'), exact: true })
		.getByLabel(t('customize.lang_en'), { exact: true })
		.fill(NEWS.name);
	await tierRadio(adminPage, 'pubstaff').check({ force: true });
	await form.getByRole('button', { name: t('customize.create'), exact: true }).click();
	await expect(toast(adminPage, t('customize.category_created'))).toBeVisible();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	await expect(categoryRow(adminPage, NEWS.key)).toContainText(t('common.tier_pubstaff'));

	news = await seedThread(await apiToken(USERS.admin), {
		title: `Release notes ${RUN}`,
		category: NEWS.key,
		tier: 'pubstaff'
	});
});

test('the admin switches it to "Everyone reads · members reply", and its thread moves with it', async ({
	adminPage
}) => {
	borrowed.admin = adminPage;
	const thread = news!;
	await adminPage.goto(`/admin/categories/${NEWS.key}`);
	await expect(
		adminPage.getByRole('heading', {
			level: 1,
			name: t('customize.category_edit', { name: NEWS.name })
		})
	).toBeVisible();
	// the freshly installed forum has the marker: both new levels are on offer
	await expect(tierRadio(adminPage, 'pubstaff')).toBeChecked();
	await expect(tierRadio(adminPage, 'pubreply')).toHaveCount(1);
	await expect(tierRadio(adminPage, 'memreply')).toHaveCount(1);
	await tierRadio(adminPage, 'pubreply').check({ force: true });
	await mainForm(adminPage)
		.getByRole('button', { name: t('customize.save'), exact: true })
		.click();

	// the category holds a thread: the move is confirmed, from the stored level to the new one
	const dialog = adminPage.getByRole('dialog');
	await expect(dialog).toContainText(t('common.tier_pubstaff'));
	await expect(dialog).toContainText(t('common.tier_pubreply'));
	await dialog.getByRole('button', { name: t('customize.move_confirm'), exact: true }).click();
	await expect(toast(adminPage, t('customize.category_saved'))).toBeVisible();
	await adminPage.waitForURL((u) => u.pathname === '/admin/categories');
	await expect(categoryRow(adminPage, NEWS.key)).toContainText(t('common.tier_pubreply'));

	// stored at the new level, and the thread sits in the new level's folder
	const token = await apiToken(USERS.admin);
	expect((await recordOf(token, 'categories', NEWS.key))?.attributes?.payload?.body?.tier).toBe(
		'pubreply'
	);
	expect(await recordOf(token, NEWS_FOLDER, thread.shortname)).toBeTruthy();
	expect(await recordOf(token, thread.subpath, thread.shortname)).toBeUndefined();
	news = { ...thread, subpath: NEWS_FOLDER };
});

/* ------------------------------------------------------------------ a member */

test('a member finds no New thread there, and replies to the moved thread', async ({ browser }) => {
	const thread = news!;
	await ensureMember(browser, MEMBER);
	const page = await signedIn(browser, MEMBER);

	// the category's list: its thread, and no New thread (staff start threads here)
	await page.goto(`/c/${NEWS.key}`);
	await expect(page.getByRole('heading', { level: 1, name: NEWS.name })).toBeVisible();
	await expect(threadRow(page, thread.title)).toBeVisible();
	await expect(newThread(page)).toHaveCount(0);

	// the thread seeded before the switch takes the member's reply
	await page.goto(thread.url);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(thread.title);
	const box = composer(page);
	await expect(box).toBeVisible();
	await box.getByRole('button', { name: t('post.reply_placeholder') }).click();
	await box.getByRole('textbox', { name: t('post.reply_label'), exact: true }).fill(UI_REPLY);
	await box.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(toast(page, t('post.reply_posted'))).toBeVisible();
	await expect(replyCard(page, UI_REPLY)).toBeVisible();
	// stored: it is there after a reload
	await page.reload();
	await expect(replyCard(page, UI_REPLY)).toBeVisible();
});

test("dmart lets the member reply and edit their reply there, and refuses the member's thread, also in two steps", async () => {
	const thread = news!;
	const token = await apiToken(MEMBER);

	// a thread: refused
	const made = await apiRequest(token, 'create', [
		content(NEWS_FOLDER, 'auto', 'thread_discussion', threadBody(`Member thread ${RUN}`))
	]);
	noteAnswer('member thread_discussion create', made);
	expect(made.status, 'a member starts a thread').toBe('failed');

	// a reply: accepted
	const at = `${NEWS_FOLDER}/${thread.shortname}`;
	const reply = await apiRequest(token, 'create', [
		content(at, 'auto', 'reply', {
			body: `An API reply from the member (${RUN}).`,
			quote_of: null,
			deleted: false
		})
	]);
	noteAnswer('member reply create', reply);
	ok(reply, 'member reply');
	const replyName = records(reply)[0]?.shortname;
	expect(replyName, 'dmart names the new reply').toBeTruthy();

	// editing their own reply, as the app does (a patch of the body only, no schema): accepted,
	// and the reply keeps its stored schema
	const edited = `An API reply from the member, edited (${RUN}).`;
	const edit = await apiRequest(token, 'patch', [
		{
			resource_type: 'content',
			subpath: at,
			shortname: replyName,
			attributes: {
				payload: {
					content_type: 'json',
					body: { body: edited, edited_at: new Date().toISOString() }
				}
			}
		}
	]);
	noteAnswer('member own reply patch (body only)', edit);
	ok(edit, 'member edits their reply');
	const mine = await recordOf(token, at, replyName!);
	expect(mine?.attributes?.payload?.body?.body).toBe(edited);
	expect(mine?.attributes?.payload?.schema_shortname).toBe('reply');

	// two steps: a record with no schema, then an edit making it a thread. The first step is
	// whatever dmart answers (a limited field is judged only when sent); the second is refused.
	const bare = await apiRequest(token, 'create', [
		{
			resource_type: 'content',
			subpath: NEWS_FOLDER,
			shortname: 'auto',
			attributes: {
				is_active: true,
				payload: { content_type: 'json', body: threadBody(SNEAKY_TITLE) }
			}
		}
	]);
	noteAnswer('member schema-less create', bare);
	// dmart 1.8.2 lets the schema-less create through (a limited field is judged only when sent):
	// pinned, so the second step below can never be skipped silently
	ok(bare, 'schema-less create (dmart 1.8.2 lets it through)');
	const bareName = records(bare)[0]?.shortname;
	expect(bareName, 'dmart names the schema-less record').toBeTruthy();
	if (bareName) {
		const turned = await apiRequest(token, 'update', [
			{
				resource_type: 'content',
				subpath: NEWS_FOLDER,
				shortname: bareName,
				attributes: {
					payload: {
						content_type: 'json',
						schema_shortname: 'thread_discussion',
						body: threadBody(SNEAKY_TITLE)
					}
				}
			}
		]);
		noteAnswer('member update of the schema-less record to thread_discussion', turned);
		expect(turned.status, 'a member turns their record into a thread').toBe('failed');
		// still no thread: as stored, the record has no thread schema
		const stored = await recordOf(await apiToken(USERS.admin), NEWS_FOLDER, bareName);
		expect(stored, 'the schema-less record').toBeTruthy();
		expect(String(stored?.attributes?.payload?.schema_shortname ?? '')).not.toMatch(/^thread_/);
	}
});

/* ------------------------------------------------------------------ staff and visitors */

test('a moderator starts a thread there, and finds New thread', async ({ browser }) => {
	await ensureMember(browser, NEWSMOD);
	await makeModerator(NEWSMOD);
	const made = await apiRequest(await apiToken(NEWSMOD), 'create', [
		content(NEWS_FOLDER, 'auto', 'thread_discussion', threadBody(MOD_TITLE))
	]);
	noteAnswer('moderator thread_discussion create', made);
	ok(made, 'moderator thread');

	const page = await signedIn(browser, NEWSMOD);
	await page.goto(`/c/${NEWS.key}`);
	await expect(threadRow(page, MOD_TITLE)).toBeVisible();
	await expect(newThread(page)).toBeVisible();
});

test("a visitor reads the category and its threads, but can't reply; the member's record never shows as a thread", async ({
	browser
}) => {
	const thread = news!;
	const page = await openPage(browser, 'visitor');
	await page.goto(`/c/${NEWS.key}`);
	await expect(page.getByRole('heading', { level: 1, name: NEWS.name })).toBeVisible();
	await expect(threadRow(page, thread.title)).toBeVisible();
	await expect(threadRow(page, MOD_TITLE)).toBeVisible();
	await expect(page.getByTestId('thread-row')).toHaveCount(2);
	await expect(page.getByText(SNEAKY_TITLE)).toHaveCount(0);
	await expect(newThread(page)).toHaveCount(0);

	await page.goto(thread.url);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(thread.title);
	await expect(replyCard(page, UI_REPLY)).toBeVisible();
	await expect(composer(page)).toHaveCount(0);
});

/* ------------------------------------------------------------------ the Roles list */

test("the category page's Roles list is read-only", async ({ adminPage }) => {
	borrowed.admin = adminPage;
	await adminPage.goto(`/admin/categories/${NEWS.key}`);
	const section = adminPage.getByTestId('category-roles');
	await expect(section).toBeVisible();
	await section.locator('summary').click();
	await expect(section).toHaveAttribute('open', '');
	// no custom role reaches the category: the list says so and points to the Roles page
	await expect(section).toContainText(t('customize.roles_section_none'));
	await expect(
		section.getByRole('link', { name: t('customize.roles_section_edit'), exact: true })
	).toHaveAttribute('href', '/admin/roles');
	await expect(section.getByRole('checkbox')).toHaveCount(0);
});

/* ------------------------------------------------------------------ own threads after a switch */

test("a member's own question from before its category became members-reply stays theirs: they accept an answer, edit it and delete it in the app", async ({
	adminPage,
	browser
}) => {
	borrowed.admin = adminPage;
	// a Q&A category where members post, the member's question there and the admin's answer
	await makeAskCategory();
	const asked = await seedThread(await apiToken(MEMBER), {
		title: `Router keeps dropping ${RUN}`,
		category: ASK.key,
		tier: 'pub',
		postType: 'question'
	});
	const [answer] = await seedReplies(await apiToken(USERS.admin), asked, [ANSWER]);

	// the admin makes it a members-reply category: the question moves with it
	await switchLevel(adminPage, ASK, 'pub', 'pubreply');
	question = { ...asked, subpath: ASK_FOLDER };
	expect((await storedThread(ASK_FOLDER, asked.shortname)).schema).toBe('thread_question');

	const page = await signedIn(browser, MEMBER);
	notePatches(page, MEMBER.username);
	await page.goto(question.url);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(question.title);

	// the author accepts the answer
	await replyCard(page, ANSWER)
		.getByRole('button', { name: t('post.accept') })
		.click();
	await expect(toast(page, t('post.accepted_done'))).toBeVisible();
	let stored = await storedThread(ASK_FOLDER, asked.shortname);
	expect(stored.body.accepted_reply).toBe(answer);
	expect(stored.schema).toBe('thread_question');

	// edits it
	const title = `Router keeps dropping, solved ${RUN}`;
	const body = `It was the firmware (${RUN}).`;
	await editThread(page, title, body);
	await expect(firstPost(page)).toContainText(body);
	stored = await storedThread(ASK_FOLDER, asked.shortname);
	expect(stored.body).toMatchObject({ title, body, accepted_reply: answer, deleted: false });
	expect(stored.schema).toBe('thread_question');

	// and deletes it
	await deleteThread(page);
	stored = await storedThread(ASK_FOLDER, asked.shortname);
	expect(stored.body.deleted).toBe(true);
	expect(stored.schema).toBe('thread_question');
});

/* ------------------------------------------------------------------ a custom role's Start */

test("a custom role's Start lets its holder start a thread there with a photo, then edit and delete it in the app", async ({
	adminPage,
	browser
}) => {
	borrowed.admin = adminPage;
	await ensureMember(browser, WRITER);
	writersKey = await createRole(adminPage, WRITERS, [`${NEWS.key}-start`]);
	await giveRole(adminPage, WRITER, WRITERS.en);

	// signed in after the grant: New thread is there for them
	const page = await signedIn(browser, WRITER);
	notePatches(page, WRITER.username);
	await page.goto(`/c/${NEWS.key}`);
	await expect(newThread(page)).toBeVisible();

	// a thread with a photo: created text-only, then the photo is uploaded and linked by a patch
	const title = `Writer's notes ${RUN}`;
	await page.goto(`/new?category=${NEWS.key}`);
	await expect(page.getByRole('heading', { name: t('post.new_thread_title') })).toBeVisible();
	await page.getByLabel(t('post.title'), { exact: true }).fill(title);
	const box = page.getByRole('textbox', { name: t('post.body'), exact: true });
	await box.fill('The photo of the week.');
	await page.locator('input[type="file"]').setInputFiles({
		name: 'week.png',
		mimeType: 'image/png',
		buffer: png()
	});
	await expect.poll(() => markdownOf(box)).toMatch(/!\[week\]\(pending:\w+\)/);
	await page.getByRole('button', { name: t('post.create_submit'), exact: true }).click();
	await page.waitForURL(new RegExp(`/t/${NEWS.key}/`));
	const shortname = new URL(page.url()).pathname.split('/').pop()!;
	await expect(page.getByRole('heading', { level: 1 })).toContainText(title);
	await expect(page.getByText(t('post.uploads_failed', { names: 'week.png' }))).toHaveCount(0);
	const photo = firstPost(page).locator('.md img');
	await expect(photo).toHaveCount(1);
	await expect(photo).not.toHaveAttribute('src', /^pending:/);
	await expect.poll(() => imagesLoaded(firstPost(page))).toEqual([24]);
	let stored = await storedThread(NEWS_FOLDER, shortname);
	expect(stored.schema).toBe('thread_discussion');
	expect(String(stored.body.body)).toContain(`/media/${SPACE}/${NEWS_FOLDER}/${shortname}/`);

	// edits it
	const edited = `Writer's notes, edited ${RUN}`;
	await editThread(page, edited, 'The photo of the week, and a caption.');
	stored = await storedThread(NEWS_FOLDER, shortname);
	expect(stored.body.title).toBe(edited);
	expect(stored.schema).toBe('thread_discussion');

	// and deletes it
	await deleteThread(page);
	stored = await storedThread(NEWS_FOLDER, shortname);
	expect(stored.body.deleted).toBe(true);
	expect(stored.schema).toBe('thread_discussion');
});

test("a custom role's Reply alone never starts a thread where staff post, also in two steps", async ({
	adminPage,
	browser
}) => {
	borrowed.admin = adminPage;
	await makeDeskCategory();
	const staffThread = await seedThread(await apiToken(USERS.admin), {
		title: `Desk notice ${RUN}`,
		category: DESK.key,
		tier: 'pubstaff'
	});
	await ensureMember(browser, REPLIER);
	await createRole(adminPage, REPLIERS, [`${DESK.key}-reply`]);
	await giveRole(adminPage, REPLIER, REPLIERS.en);
	const token = await apiToken(REPLIER);

	// a thread: refused (Reply is not Start)
	const made = await apiRequest(token, 'create', [
		content(DESK_FOLDER, 'auto', 'thread_discussion', threadBody(`Replier thread ${RUN}`))
	]);
	noteAnswer('Reply-only holder thread_discussion create', made);
	expect(made.status, 'a Reply-only holder starts a thread').toBe('failed');

	// a reply to the staff thread: accepted (what the role is for)
	const at = `${DESK_FOLDER}/${staffThread.shortname}`;
	const reply = await apiRequest(token, 'create', [
		content(at, 'auto', 'reply', {
			body: `A reply through the role (${RUN}).`,
			quote_of: null,
			deleted: false
		})
	]);
	noteAnswer('Reply-only holder reply create', reply);
	ok(reply, 'Reply-only holder replies');

	// two steps: a record with no schema, then an update or a patch making it a thread. The first
	// step is whatever dmart answers (a limited field is judged only when sent); the second is
	// refused either way.
	const title = `Replier thread in two steps ${RUN}`;
	const bare = await apiRequest(token, 'create', [
		{
			resource_type: 'content',
			subpath: DESK_FOLDER,
			shortname: 'auto',
			attributes: { is_active: true, payload: { content_type: 'json', body: threadBody(title) } }
		}
	]);
	noteAnswer('Reply-only holder schema-less create', bare);
	// dmart 1.8.2 lets the schema-less create through (a limited field is judged only when sent):
	// pinned, so the second step below can never be skipped silently
	ok(bare, 'schema-less create (dmart 1.8.2 lets it through)');
	const bareName = records(bare)[0]?.shortname;
	expect(bareName, 'dmart names the schema-less record').toBeTruthy();
	if (bareName) {
		for (const how of ['update', 'patch'] as const) {
			const turned = await apiRequest(token, how, [
				{
					resource_type: 'content',
					subpath: DESK_FOLDER,
					shortname: bareName,
					attributes: {
						payload: {
							content_type: 'json',
							schema_shortname: 'thread_discussion',
							body: threadBody(title)
						}
					}
				}
			]);
			noteAnswer(`Reply-only holder ${how} of the schema-less record to thread_discussion`, turned);
			expect(turned.status, `a Reply-only holder turns their record into a thread (${how})`).toBe(
				'failed'
			);
		}
		const stored = await recordOf(await apiToken(USERS.admin), DESK_FOLDER, bareName);
		expect(stored, 'the schema-less record').toBeTruthy();
		expect(String(stored?.attributes?.payload?.schema_shortname ?? '')).not.toMatch(/^thread_/);
	}

	// and the category's thread list never shows it: only the staff thread
	const visitor = await openPage(browser, 'visitor');
	await visitor.goto(`/c/${DESK.key}`);
	await expect(threadRow(visitor, staffThread.title)).toBeVisible();
	await expect(threadRow(visitor, title)).toHaveCount(0);
});

/* ------------------------------------------------------------------ in Arabic */

test('in Arabic, the category page offers the two levels and lists its roles, right to left', async ({
	browser
}) => {
	const page = await signedIn(browser, USERS.admin, { locale: 'ar' });
	await page.goto(`/admin/categories/${NEWS.key}`);
	await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
	const radio = (tier: string) =>
		mainForm(page).getByRole('radio', {
			name: new RegExp(`^${t(`common.tier_${tier}`, {}, 'ar')}`)
		});
	await expect(radio('pubreply')).toBeChecked();
	await expect(radio('memreply')).toHaveCount(1);
	const section = page.getByTestId('category-roles');
	await section.locator('summary').click();
	await expect(section).toHaveAttribute('open', '');
	const row = section.getByTestId(`category-role-${writersKey}`);
	await expect(row.getByRole('link', { name: WRITERS.en })).toBeVisible();
	await expect(row.getByTestId('category-role-level')).toHaveText(t('roles.power_start', {}, 'ar'));
	await expect(section.getByRole('checkbox')).toHaveCount(0);
});
