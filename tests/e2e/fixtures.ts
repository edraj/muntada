// Shared e2e helpers: the app's i18n strings, the suite's accounts, app contexts pointed at the
// e2e dmart, the Markdown in an editor, UI sign-up/sign-in flows, and the `adminPage` fixture
// (the wizard-made admin).
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import {
	expect,
	test as base,
	type Browser,
	type BrowserContext,
	type Locator,
	type Page,
	type TestInfo
} from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import { loadDevSecrets } from '../integration/env';

export { expect };

export const APP_URL = process.env.E2E_APP_URL ?? 'http://127.0.0.1:4173';
export const DMART_URL = process.env.E2E_DMART_URL ?? 'http://127.0.0.1:8484';
export const SPACE = 'montada';

/* ------------------------------------------------------------------ i18n */

type Locale = 'en' | 'ar';
type Messages = { [k: string]: string | Messages };

const I18N_DIR = resolve(import.meta.dirname, '../../src/lib/i18n');
const messages: Record<Locale, Messages> = { en: {}, ar: {} };
for (const l of ['en', 'ar'] as const) {
	for (const f of readdirSync(join(I18N_DIR, l)).filter((n) => n.endsWith('.json'))) {
		messages[l][f.replace(/\.json$/, '')] = JSON.parse(readFileSync(join(I18N_DIR, l, f), 'utf8'));
	}
}

type Values = Record<string, string | number>;

/** Index of the `}` closing the `{` at `open`. */
function closing(s: string, open: number): number {
	let depth = 0;
	for (let j = open; j < s.length; j++) {
		if (s[j] === '{') depth++;
		else if (s[j] === '}' && --depth === 0) return j;
	}
	throw new Error(`unbalanced braces in "${s}"`);
}

/** Resolves ICU `{name, plural, =0 {…} one {…} other {…}}` blocks, as svelte-i18n does. */
function plurals(msg: string, values: Values, l: Locale): string {
	let out = '';
	let i = 0;
	for (let open = msg.indexOf('{'); open >= 0; open = msg.indexOf('{', i)) {
		const close = closing(msg, open);
		const inner = msg.slice(open + 1, close);
		const head = /^\s*(\w+)\s*,\s*plural\s*,/.exec(inner);
		out += msg.slice(i, open);
		if (head) {
			const n = Number(values[head[1]]);
			const branches = inner.slice(head[0].length);
			const options = new Map<string, string>();
			const option = /\s*(=\d+|[a-z]+)\s*\{/y;
			for (let m = option.exec(branches); m; m = option.exec(branches)) {
				const end = closing(branches, option.lastIndex - 1);
				options.set(m[1], branches.slice(option.lastIndex, end));
				option.lastIndex = end + 1;
			}
			const branch =
				options.get(`=${n}`) ??
				options.get(new Intl.PluralRules(l).select(n)) ??
				options.get('other');
			if (branch === undefined) throw new Error(`no plural branch for ${n} in "${msg}"`);
			// `#` is the count (a nested plural's own `#` is resolved by the inner call)
			out += plurals(branch, values, l).replace(/#/g, new Intl.NumberFormat(l).format(n));
		} else {
			out += `{${inner}}`;
		}
		i = close + 1;
	}
	return out + msg.slice(i);
}

/**
 * The app's own string for `key` ("area.key"), with ICU plurals resolved and `{name}`
 * placeholders filled in.
 */
export function t(key: string, values: Values = {}, l: Locale = 'en') {
	let node: string | Messages | undefined = messages[l];
	for (const part of key.split('.')) node = typeof node === 'object' ? node[part] : undefined;
	if (typeof node !== 'string') throw new Error(`no ${l} message for ${key}`);
	return plurals(node, values, l).replace(/\{(\w+)\}/g, (m, k: string) =>
		k in values ? String(values[k]) : m
	);
}

/** A RegExp matching `t(key)` whole, with each placeholder named in `wild` matching any text. */
export function tPattern(key: string, wild: string[], values: Values = {}, l: Locale = 'en') {
	const marks = Object.fromEntries(wild.map((w, i) => [w, `\u0000${i}\u0000`]));
	let source = t(key, { ...values, ...marks }, l).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	for (let i = 0; i < wild.length; i++) source = source.replace(`\u0000${i}\u0000`, '.+?');
	return new RegExp(`^${source}$`);
}

/* ------------------------------------------------------------------ accounts */

/** DMART_ADMIN_PASSWORD and DMART_MOCK_OTP from dev/.secrets (read here, never printed). */
export function secrets(): { adminPassword: string; mockOtp: string } {
	const { adminPassword, mockOtp } = loadDevSecrets();
	return { adminPassword, mockOtp };
}

export interface User {
	username: string;
	email: string;
	displayname: string;
}

export const USERS = {
	admin: { username: 'e2e_admin', email: 'e2e_admin@e2e.test', displayname: 'Admin E2E' },
	alice: { username: 'e2e_alice', email: 'e2e_alice@e2e.test', displayname: 'Alice E2E' },
	bob: { username: 'e2e_bob', email: 'e2e_bob@e2e.test', displayname: 'Bob E2E' },
	saeed: { username: 'سعيد_1', email: 'saeed_1@e2e.test', displayname: 'سعيد' },
	// the Daftar spec's own pair (alice is banned by the staff spec, which may run first)
	carol: { username: 'e2e_carol', email: 'e2e_carol@e2e.test', displayname: 'Carol E2E' },
	dave: { username: 'e2e_dave', email: 'e2e_dave@e2e.test', displayname: 'Dave E2E' }
} satisfies Record<string, User>;

/** The password of every account the suite registers (generated per run by global-setup). */
export function userPassword(): string {
	const p = process.env.E2E_USER_PASSWORD;
	if (!p) throw new Error('E2E_USER_PASSWORD is not set (global-setup did not run)');
	return p;
}

/** Content the specs share. */
export const ALICE_THREAD = {
	title: 'How do I reset my router?',
	body: 'It keeps dropping the connection every evening.',
	pollQuestion: 'Which router do you use?',
	options: ['Brand A', 'Brand B']
};

/* ------------------------------------------------------------------ contexts */

export interface AppContextOptions {
	locale?: Locale;
	viewport?: { width: number; height: number };
	/** The system color scheme the page sees (the app follows it until a member picks one). */
	colorScheme?: 'light' | 'dark';
}

/**
 * A browser context for the app: its /config.json points at the e2e dmart (the build's own
 * config.json names the dev one on 8383), and the UI language is fixed through the app's
 * stored-locale key.
 */
export async function newAppContext(
	browser: Browser,
	{ locale = 'en', viewport, colorScheme }: AppContextOptions = {}
): Promise<BrowserContext> {
	const context = await browser.newContext({
		baseURL: APP_URL,
		locale: locale === 'ar' ? 'ar' : 'en-US',
		...(viewport ? { viewport } : {}),
		...(colorScheme ? { colorScheme } : {})
	});
	await pointAtE2eDmart(context, locale);
	return context;
}

/**
 * Points a context made elsewhere (a persistent one, say) at the e2e dmart, with the UI
 * language fixed, as newAppContext does.
 */
export async function pointAtE2eDmart(context: BrowserContext, locale: Locale = 'en') {
	await context.route('**/config.json', (route) =>
		route.fulfill({ json: { dmartUrl: DMART_URL, space: SPACE } })
	);
	await context.addInitScript((l) => {
		try {
			localStorage.setItem('montada.locale', l);
		} catch {
			// no storage
		}
	}, locale);
}

export async function newAppPage(browser: Browser, opts: AppContextOptions = {}): Promise<Page> {
	const context = await newAppContext(browser, opts);
	return context.newPage();
}

/**
 * Waits until dmart's /public cap (PUBLIC_RATE_LIMIT_PER_MINUTE, per address) starts a fresh
 * minute: it counts fixed one-minute windows, and a spec's own /public budget only sees its own
 * pages, not the project before it or its own setup's sign-ups. A spec that keeps such a budget
 * calls this last in its beforeAll.
 */
export async function freshPublicMinute(testInfo: TestInfo): Promise<void> {
	testInfo.setTimeout(testInfo.timeout + 61_000);
	await new Promise((r) => setTimeout(r, 61_000));
}

/** Screenshots of every page of a failed test, attached to its report (shared pages included). */
export async function captureOnFailure(
	testInfo: TestInfo,
	pages: Record<string, Page | undefined>
): Promise<void> {
	if (testInfo.status === testInfo.expectedStatus && testInfo.status === 'passed') return;
	for (const [name, page] of Object.entries(pages)) {
		if (!page || page.isClosed()) continue;
		try {
			await testInfo.attach(`${name}.png`, {
				body: await page.screenshot({ fullPage: true, timeout: 5000 }),
				contentType: 'image/png'
			});
		} catch {
			// the page went away
		}
	}
}

/* ------------------------------------------------------------------ the editor */

/** The Markdown in a CodeMirror editor (`box` is its role=textbox element). Reads CodeMirror's
 *  own state through its DOM tile (`cmTile.root.view`): test-only, pinned to @codemirror/view 6. */
export async function markdownOf(box: Locator): Promise<string> {
	return box.evaluate((el) => {
		type Tile = { root?: { view?: { state: { doc: { toString(): string } } } } };
		const view = (el as Element & { cmTile?: Tile }).cmTile?.root?.view;
		if (!view) throw new Error('no CodeMirror view on this element');
		return view.state.doc.toString();
	});
}

/* ------------------------------------------------------------------ flows */

/**
 * The account menu button: present once a session is restored. From 768px up it is the rail's
 * "you" button (named "<display name>, Account menu"), the public rail's or the admin rail's; on
 * admin pages under 768px, the avatar button in the phone top row.
 */
export function accountMenu(page: Page, l: Locale = 'en') {
	return page.getByRole('button', { name: t('common.account_menu', {}, l) });
}

/** The Daftar rail: the public navigation from 768px up (hidden, but mounted, on phones). */
export function rail(page: Page) {
	return page.getByTestId('rail');
}

/** The phone tab bar (under 768px). */
export function tabBar(page: Page, l: Locale = 'en') {
	return page.getByRole('navigation', { name: t('shell.tabs', {}, l), exact: true });
}

/** Shown once a session is restored: the account menu, or on phones the tab bar's "You". */
export function signedInMark(page: Page, l: Locale = 'en') {
	return accountMenu(page, l).or(
		tabBar(page, l).getByRole('button', { name: t('shell.you', {}, l), exact: true })
	);
}

/** Registers `user` through /register with the mock OTP and ends signed in. */
export async function registerViaUi(page: Page, user: User, l: Locale = 'en'): Promise<void> {
	await page.goto('/register');
	await page.getByLabel(t('auth.username', {}, l), { exact: true }).fill(user.username);
	await expect(page.getByText(t('auth.username_available', {}, l))).toBeVisible();
	await page.getByLabel(t('auth.displayname', {}, l), { exact: true }).fill(user.displayname);
	await page.getByLabel(t('auth.email', {}, l), { exact: true }).fill(user.email);
	await page
		.getByRole('textbox', { name: t('auth.password', {}, l), exact: true })
		.fill(userPassword());
	await page.getByLabel(t('auth.password_confirm', {}, l), { exact: true }).fill(userPassword());
	// a forum with rules (Admin › Settings › Pages) asks for agreement to them
	const agree = page.getByRole('checkbox', { name: t('sitepages.agree', {}, l), exact: true });
	if (await agree.isVisible()) await agree.check();
	await page.getByRole('button', { name: t('auth.continue', {}, l), exact: true }).click();

	await page.getByLabel(t('auth.code', {}, l), { exact: true }).fill(secrets().mockOtp);
	await page.getByRole('button', { name: t('auth.register_submit', {}, l), exact: true }).click();
	await page.waitForURL((u) => !u.pathname.startsWith('/register'));
	await expect(signedInMark(page, l)).toBeVisible();
}

/** Registers `user` through the UI in a context of its own, unless the account exists already. */
export async function ensureMember(browser: Browser, user: User): Promise<void> {
	const r = await fetch(
		`${DMART_URL}/user/check-existing?shortname=${encodeURIComponent(user.username)}`
	);
	const j = (await r.json()) as { attributes?: { unique?: boolean } };
	if (j.attributes?.unique === false) return;
	const context = await newAppContext(browser);
	try {
		await registerViaUi(await context.newPage(), user);
	} finally {
		await context.close();
	}
}

/** Signs `user` in with the password form on /login and waits for the session. */
export async function loginViaUi(page: Page, user: User, l: Locale = 'en'): Promise<void> {
	await page.goto('/login');
	await page.getByLabel(t('auth.identifier', {}, l), { exact: true }).fill(user.username);
	await page
		.getByRole('textbox', { name: t('auth.password', {}, l), exact: true })
		.fill(userPassword());
	await page.getByRole('button', { name: t('auth.sign_in', {}, l), exact: true }).click();
	await page.waitForURL((u) => u.pathname !== '/login');
	await expect(signedInMark(page, l)).toBeVisible();
}

/** Signs `user` in with an emailed code (dmart's mock OTP); needs settings.auth.otp on. */
export async function loginWithCodeViaUi(page: Page, user: User): Promise<void> {
	await page.goto('/login');
	await page.getByRole('tab', { name: t('auth.tab_code'), exact: true }).click();
	await page.getByLabel(t('auth.email'), { exact: true }).fill(user.email);
	await page.getByRole('button', { name: t('auth.send_code'), exact: true }).click();
	await page.getByLabel(t('auth.code'), { exact: true }).fill(secrets().mockOtp);
	const signIn = page.getByRole('button', { name: t('auth.sign_in'), exact: true });
	await signIn.click();
	const signedIn = page
		.waitForURL((u) => u.pathname !== '/login')
		.then(() => true)
		.catch(() => false);
	const refused = page
		.getByRole('alert')
		.filter({ hasText: t('auth.error_code') })
		.waitFor({ timeout: 30_000 })
		.then(() => false)
		.catch(() => new Promise<boolean>(() => {})); // only signedIn decides then
	if (!(await Promise.race([signedIn, refused]))) {
		// dmart's OTP cooldown (otp_resend_after, 60 s) is per address and shared by every
		// purpose: within 60 s of the sign-up code, a login-code request is a silent no-op, so
		// no login code exists yet. Recover the way a user would: wait, then "Send a new code".
		await page.getByRole('button', { name: t('auth.resend_code') }).click({ timeout: 65_000 });
		await expect(page.getByText(t('auth.code_resent'))).toBeVisible();
		await signIn.click();
		await page.waitForURL((u) => u.pathname !== '/login');
	}
	await expect(accountMenu(page)).toBeVisible();
}

/* ------------------------------------------------------------------ seeding through dmart's API */

export type Json = Record<string, unknown>;

async function dmartPost(path: string, body: Json, token?: string): Promise<Json> {
	const r = await fetch(`${DMART_URL}${path}`, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			...(token ? { authorization: `Bearer ${token}` } : {})
		},
		body: JSON.stringify(body)
	});
	return (await r.json()) as Json;
}

/** Signs `user` in through dmart's API (no browser) and returns the access token. */
export async function apiToken(user: User): Promise<string> {
	const j = await dmartPost('/user/login', {
		shortname: user.username,
		password: userPassword()
	});
	const token = (j.records as { attributes?: { access_token?: string } }[] | undefined)?.[0]
		?.attributes?.access_token;
	if (j.status !== 'success' || !token) {
		throw new Error(`API sign-in of ${user.username} failed: ${JSON.stringify(j.error ?? null)}`);
	}
	return token;
}

/**
 * A session of dmart's global admin (`dmart`, password from dev/.secrets), through the API: the
 * mock code answers the emailed one-time code when dmart asks for one.
 */
export async function globalAdminToken(): Promise<string> {
	const { adminPassword, mockOtp } = secrets();
	const login = (otp?: string) =>
		dmartPost('/user/login', {
			shortname: 'dmart',
			password: adminPassword,
			...(otp ? { otp } : {})
		});
	let j = await login();
	if (j.status !== 'success' && (j.error as { code?: number } | undefined)?.code === 115) {
		j = await login(mockOtp);
	}
	const token = (j.records as { attributes?: { access_token?: string } }[] | undefined)?.[0]
		?.attributes?.access_token;
	if (j.status !== 'success' || !token) {
		throw new Error(`API sign-in of the global admin failed: ${JSON.stringify(j.error ?? null)}`);
	}
	return token;
}

/**
 * Any `/managed/request` as `token`, in `space` (the forum's by default). Returns dmart's
 * answer: the caller checks its status (a refusal is a result some tests expect).
 */
export async function apiRequest(
	token: string,
	request_type: 'create' | 'update' | 'patch' | 'delete',
	records: Json[],
	space = SPACE
): Promise<Json> {
	return dmartPost('/managed/request', { space_name: space, request_type, records }, token);
}

/** A `/managed/query` as `token`, in `space` (the forum's by default); dmart's answer. */
export async function apiQuery(token: string, q: Json, space = SPACE): Promise<Json> {
	return dmartPost(
		'/managed/query',
		{ space_name: space, type: 'search', search: '', ...q },
		token
	);
}

/** The token of the session signed in on `page` (the app keeps it in localStorage). */
export async function pageToken(page: Page): Promise<string> {
	const token = await page.evaluate(() => localStorage.getItem('montada.token'));
	if (!token) throw new Error('no session token on the page');
	return token;
}

/** `create` requests through /managed/request; returns the created records. */
export async function apiCreate(
	token: string,
	records: Json[]
): Promise<{ shortname: string; uuid?: string }[]> {
	const j = await dmartPost(
		'/managed/request',
		{ space_name: SPACE, request_type: 'create', records },
		token
	);
	expect(j.status, JSON.stringify(j.error ?? null)).toBe('success');
	return j.records as { shortname: string; uuid?: string }[];
}

/** A category entry seeded for the back office's list. */
export interface SeededCategory {
	key: string;
	name: string;
	order: number;
	parent?: string | null;
}

/**
 * Category entries (`/categories/<key>`, public, Discussion only) made through the API in one
 * request. No thread folders: enough for the back office's list, its paging and reordering,
 * and its Delete. Remove them with deleteCategoryEntries.
 */
export async function seedCategoryEntries(token: string, cats: SeededCategory[]): Promise<void> {
	await apiCreate(
		token,
		cats.map((c) =>
			content('categories', c.key, 'category', {
				key: c.key,
				name: { en: c.name },
				description: {},
				icon: 'folder',
				color: '#0369a1',
				order: c.order,
				parent: c.parent ?? null,
				post_types: ['discussion'],
				tier: 'pub'
			})
		)
	);
}

/** Deletes category entries one by one; ones already gone are skipped. */
export async function deleteCategoryEntries(token: string, keys: string[]): Promise<void> {
	for (const key of keys) {
		await dmartPost(
			'/managed/request',
			{
				space_name: SPACE,
				request_type: 'delete',
				records: [
					{ resource_type: 'content', subpath: 'categories', shortname: key, attributes: {} }
				]
			},
			token
		);
	}
}

/** A content record for /managed/request: `body` under `schema`, active. */
export const content = (subpath: string, shortname: string, schema: string, body: Json): Json => ({
	resource_type: 'content',
	subpath,
	shortname,
	attributes: { is_active: true, payload: { content_type: 'json', schema_shortname: schema, body } }
});

/** A thread made through the API, as the app stores it. */
export interface SeededThread {
	shortname: string;
	/** Its key in /reads and /follows: the uuid, lowercase, without dashes. */
	key: string;
	/** The category folder it sits in. */
	subpath: string;
	/** Its address in the app. */
	url: string;
	title: string;
}

/**
 * Creates a discussion thread in a category (`general` by default) of the access tier `tier`
 * (`pub` by default) as the token's user, then its replies one by one, oldest first (one request
 * each, so their times are in order). No notification or follow record is made: those are the
 * app's own side effects.
 */
export async function seedThread(
	token: string,
	i: {
		title: string;
		body?: string;
		category?: string;
		tier?: string;
		replies?: string[];
		/** The post type's key (`discussion` by default; `question` makes a Q&A thread). */
		postType?: string;
		/** A poll on the opening post (none by default). */
		poll?: SeededPoll;
		/** Tags on the opening post (none by default). */
		tags?: string[];
	}
): Promise<SeededThread> {
	const category = i.category ?? 'general';
	const subpath = `c/${i.tier ?? 'pub'}/${category}`;
	const [rec] = await apiCreate(token, [
		content(subpath, 'auto', `thread_${i.postType ?? 'discussion'}`, {
			title: i.title,
			body: i.body ?? `${i.title}: the opening post.`,
			tags: i.tags ?? [],
			deleted: false,
			accepted_reply: null,
			poll: i.poll ? { multiple: false, closes_at: null, ...i.poll } : null,
			fields: {}
		})
	]);
	expect(rec.uuid, 'dmart returns the new thread uuid').toBeTruthy();
	const thread: SeededThread = {
		shortname: rec.shortname,
		key: rec.uuid!.replace(/-/g, '').toLowerCase(),
		subpath,
		url: `/t/${category}/${rec.shortname}`,
		title: i.title
	};
	await seedReplies(token, thread, i.replies ?? []);
	return thread;
}

/** A poll as a thread stores it: one choice and no closing time unless given. */
export interface SeededPoll {
	question: string;
	options: { key: string; label: string }[];
	multiple?: boolean;
	closes_at?: string | null;
}

/**
 * The token's user's vote in `thread`'s poll, as the app stores it: the `json` attachment
 * `vote_<user>` on the thread, its body the option keys picked.
 */
export async function seedVote(
	token: string,
	user: User,
	thread: SeededThread,
	options: string[]
): Promise<void> {
	await apiCreate(token, [
		{
			resource_type: 'json',
			subpath: `${thread.subpath}/${thread.shortname}`,
			shortname: `vote_${user.username}`,
			attributes: { is_active: true, payload: { content_type: 'json', body: { options } } }
		}
	]);
}

/**
 * The token's user's reaction of `kind` on `thread`'s opening post (or on its reply `reply`), as
 * the app stores it: the `reaction` attachment `<user>_<kind>` on the post.
 */
export async function seedReaction(
	token: string,
	user: User,
	thread: SeededThread,
	kind: string,
	reply?: string
): Promise<void> {
	const at = `${thread.subpath}/${thread.shortname}`;
	await apiCreate(token, [
		{
			resource_type: 'reaction',
			subpath: reply ? `${at}/${reply}` : at,
			shortname: `${user.username}_${kind}`,
			attributes: { is_active: true, payload: { content_type: 'json', body: { kind } } }
		}
	]);
}

/** Adds replies to `thread` as the token's user, oldest first; returns their shortnames. */
export async function seedReplies(
	token: string,
	thread: SeededThread,
	bodies: string[]
): Promise<string[]> {
	return addReplies(token, thread, bodies, null);
}

/**
 * Adds side replies to `thread` under its reply `parent` (stored as the reply's `parent`, as the
 * app's side reply box does) as the token's user, oldest first; returns their shortnames.
 */
export async function seedSideReplies(
	token: string,
	thread: SeededThread,
	parent: string,
	bodies: string[]
): Promise<string[]> {
	return addReplies(token, thread, bodies, parent);
}

/** One `create` per reply (so their times are in order), with `parent` when it is a side reply. */
async function addReplies(
	token: string,
	thread: SeededThread,
	bodies: string[],
	parent: string | null
): Promise<string[]> {
	const at = `${thread.subpath}/${thread.shortname}`;
	const names: string[] = [];
	for (const body of bodies) {
		const [rec] = await apiCreate(token, [
			content(at, 'auto', 'reply', {
				body,
				quote_of: null,
				deleted: false,
				...(parent === null ? {} : { parent })
			})
		]);
		names.push(rec.shortname);
	}
	return names;
}

/**
 * Edits the token's user's reply `reply` of `thread` as the app does (quick wins §4): the new
 * text, `edited_at`, and the text it had (`before`) kept in `revisions`.
 */
export async function seedReplyEdit(
	token: string,
	thread: SeededThread,
	reply: string,
	before: string,
	after: string
): Promise<void> {
	const r = await apiRequest(token, 'patch', [
		{
			resource_type: 'content',
			subpath: `${thread.subpath}/${thread.shortname}`,
			shortname: reply,
			attributes: {
				payload: {
					content_type: 'json',
					body: {
						body: after,
						edited_at: new Date().toISOString(),
						revisions: [{ at: new Date(Date.now() - 60_000).toISOString(), body: before }]
					}
				}
			}
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

/** Writes `user`'s mute list (quick wins §3), as the app stores it: the members they ignore. */
export async function seedIgnores(token: string, user: User, members: string[]): Promise<void> {
	await apiCreate(token, [
		content(`prefs/${user.username}`, 'mutes', 'mute_list', { members, categories: [] })
	]);
}

/** The categories `user`'s stored mute list mutes (none without a list). */
export async function mutedCategories(token: string, user: User): Promise<string[]> {
	const j = await apiQuery(token, {
		subpath: `prefs/${user.username}`,
		filter_shortnames: ['mutes'],
		retrieve_json_payload: true,
		limit: 1
	});
	const [rec] = (j.records as { attributes?: { payload?: { body?: Json } } }[] | undefined) ?? [];
	const categories = rec?.attributes?.payload?.body?.categories;
	return Array.isArray(categories) ? (categories as string[]) : [];
}

/** Deletes `user`'s mute list (none is fine). */
export async function clearMutes(token: string, user: User): Promise<void> {
	await apiRequest(token, 'delete', [
		{
			resource_type: 'content',
			subpath: `prefs/${user.username}`,
			shortname: 'mutes',
			attributes: {}
		}
	]);
}

/** Writes `user`'s read record of `thread` (spec §7), as if they had seen `seen` replies. */
export async function seedReadRecord(
	token: string,
	user: User,
	thread: SeededThread,
	seen: number
): Promise<void> {
	await apiCreate(token, [
		content(`reads/${user.username}`, thread.key, 'read_record', {
			thread_subpath: `/${thread.subpath}/${thread.shortname}`,
			seen,
			read_at: new Date().toISOString()
		})
	]);
}

/** `seen` of `user`'s read record of `thread`, or null without one. */
export async function readSeen(
	token: string,
	user: User,
	thread: SeededThread
): Promise<number | null> {
	const j = await dmartPost(
		'/managed/query',
		{
			space_name: SPACE,
			type: 'search',
			subpath: `reads/${user.username}`,
			exact_subpath: true,
			filter_shortnames: [thread.key],
			retrieve_json_payload: true,
			limit: 1
		},
		token
	);
	type Rec = { attributes?: { payload?: { body?: { seen?: number } } } };
	const rec = (j.records as Rec[] | undefined)?.[0];
	return rec?.attributes?.payload?.body?.seen ?? null;
}

/* ------------------------------------------------------------------ layouts */

/**
 * Sets the forum's layout (`/settings/forum`, a light update: the rest of the settings stay).
 * Specs that change it put Default back when they are done.
 */
export async function setForumLayout(token: string, layout: LayoutKey): Promise<void> {
	const r = await apiRequest(token, 'update', [
		{
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'forum',
			attributes: { payload: { content_type: 'json', body: { layout } } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

/** A light update of `/categories/<key>`: `body` is merged into the category's stored body. */
async function updateCategory(token: string, key: string, body: Json): Promise<void> {
	const r = await apiRequest(token, 'update', [
		{
			resource_type: 'content',
			subpath: 'categories',
			shortname: key,
			attributes: { payload: { content_type: 'json', body } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

/** Sets a category's own layout (`null` takes it off, so it follows the forum's again). */
export async function setCategoryLayout(
	token: string,
	key: string,
	layout: LayoutKey | null
): Promise<void> {
	await updateCategory(token, key, { layout });
}

/**
 * Replaces the forum's sections and puts the top categories of `assign` (category key → section
 * key) in them. Other categories keep the section they have.
 */
export async function setSections(
	token: string,
	sections: { key: string; name: { en?: string; ar?: string } }[],
	assign: Record<string, string>
): Promise<void> {
	const r = await apiRequest(token, 'update', [
		{
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'forum',
			attributes: { payload: { content_type: 'json', body: { sections } } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
	for (const [key, section] of Object.entries(assign))
		await updateCategory(token, key, { section });
}

/* ------------------------------------------------------------------ media */

/**
 * A small solid-color PNG (built here, so no binary fixture lives in the repo): `size` square,
 * or `height` pixels high.
 */
export function png(
	size = 24,
	rgb: [number, number, number] = [3, 105, 161],
	height = size
): Buffer {
	const chunk = (type: string, data: Buffer) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(body));
		return Buffer.concat([len, body, crc]);
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(size, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
	const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3).fill(Buffer.from(rgb))]);
	const pixels = Buffer.concat(Array.from({ length: height }, () => row));
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(pixels)),
		chunk('IEND', Buffer.alloc(0))
	]);
}

/* ------------------------------------------------------------------ fixtures */

export const test = base.extend<{ adminPage: Page }>({
	/** A page signed in (password form) as the forum admin the setup wizard made. */
	adminPage: async ({ browser }, use) => {
		const context = await newAppContext(browser);
		const page = await context.newPage();
		await loginViaUi(page, USERS.admin);
		await use(page);
		await context.close();
	}
});
