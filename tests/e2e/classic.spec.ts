// The Classic layout (layout themes spec §6.5), end to end: the index in sections, the board
// tables, the thread page with its author cards, numbered pages, Solved bar and Quick reply, a
// category's own layout beside the forum's, the layout a page keeps while a live change comes
// in, Arabic, phones, and Default loading none of Classic's code. This project runs last
// (playwright.config.ts): it makes the forum Classic and puts Default back when it is done.
// Every test seeds its own threads; the forum, its home view and the sections it needs are set
// in beforeAll, and everything is restored in afterAll.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Browser, Dialog, Locator, Page } from '@playwright/test';
import {
	apiQuery,
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	deleteCategoryEntries,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	markdownOf,
	newAppPage,
	rail,
	seedReadRecord,
	seedReplies,
	seedSideReplies,
	seedThread,
	setCategoryLayout,
	setForumLayout,
	setSections,
	t,
	tabBar,
	test,
	USERS,
	type AppContextOptions,
	type Json,
	type SeededThread
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
let RUN = Date.now().toString(36); // new for each run of beforeAll (see nameForums)

/** The forums this spec makes: a top forum with a sub-forum, one beside it, and a Q&A one. */
const BOARD = { key: '', name: '' };
const SUB = { key: '', name: '' };
const EXTRA = { key: '', name: '' };
const QA = { key: '', name: '' };
const MADE = [BOARD, SUB, EXTRA, QA];

/** Names the forums (keys and titles) for this run: new each time, so no earlier run's threads are in them. */
function nameForums(): void {
	RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
	Object.assign(BOARD, { key: `cl_board_${RUN}`, name: `Classic board ${RUN}` });
	Object.assign(SUB, { key: `cl_sub_${RUN}`, name: `Classic sub-forum ${RUN}` });
	Object.assign(EXTRA, { key: `cl_extra_${RUN}`, name: `Classic extra ${RUN}` });
	Object.assign(QA, { key: `cl_qa_${RUN}`, name: `Classic questions ${RUN}` });
}
const SECTIONS = [
	{ key: 'cl_main', name: { en: 'Main hall', ar: 'القاعة الرئيسية' } },
	{ key: 'cl_side', name: { en: 'Side hall', ar: 'القاعة الجانبية' } }
];

let admin = '';

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};
/** Uncaught exceptions of the running test's pages: a test passes only without any. */
let crashes: string[] = [];

/**
 * dmart answers at most 600 /public requests a minute from one address (its
 * PUBLIC_RATE_LIMIT_PER_MINUTE), then 429 ("too many requests"), and every page here comes from
 * the same address; each full page load reads the forum again (some ten requests), so this spec
 * alone comes close to it. It keeps to PUBLIC_BUDGET a minute instead: a new page waits until the
 * last minute's /public requests of this spec's pages are under it, which leaves room for what a
 * test then loads and for the projects before this one.
 */
const PUBLIC_BUDGET = 400;
const publicAt: number[] = [];

async function publicRoom(): Promise<void> {
	for (;;) {
		const now = Date.now();
		while (publicAt.length && now - publicAt[0] >= 60_000) publicAt.shift();
		if (publicAt.length < PUBLIC_BUDGET) return;
		await new Promise((r) => setTimeout(r, 60_000 - (now - publicAt[0]) + 50));
	}
}

async function openPage(browser: Browser, name: string, opts: AppContextOptions = {}) {
	await publicRoom();
	const page = await newAppPage(browser, opts);
	page.on('request', (r) => {
		if (new URL(r.url()).pathname.startsWith('/public/')) publicAt.push(Date.now());
	});
	page.on('pageerror', (e) => crashes.push(`${name}: ${e.message}`));
	opened[name] = page;
	return page;
}

/** A page signed in as `user` (password form). */
async function signedIn(browser: Browser, user = USERS.carol, opts: AppContextOptions = {}) {
	const page = await openPage(browser, user.username, opts);
	await loginViaUi(page, user, opts.locale);
	return page;
}

/** An anonymous page. */
const visitor = (browser: Browser, opts: AppContextOptions = {}) =>
	openPage(browser, 'visitor', opts);

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	const seen = crashes;
	opened = {};
	crashes = [];
	expect(seen, 'uncaught exceptions in the pages').toEqual([]);
});

/* ------------------------------------------------------------------ the forum's data */

/** Sets the home view (`/settings/forum`'s `home.default_view`) with a light update. */
async function setHomeView(view: 'latest' | 'categories') {
	const r = await apiRequest(admin, 'update', [
		{
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'forum',
			attributes: { payload: { content_type: 'json', body: { home: { default_view: view } } } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

/** Sets `/settings/forum`'s `threads.replies_per_page` (10 | 25 | 50). */
async function setRepliesPerPage(n: 10 | 25 | 50) {
	const r = await apiRequest(admin, 'update', [
		{
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'forum',
			attributes: { payload: { content_type: 'json', body: { threads: { replies_per_page: n } } } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

/** A public forum: its folder (for the threads) and its `/categories` entry. */
async function makeForum(
	c: { key: string; name: string },
	order: number,
	opts: { parent?: string; type?: string } = {}
) {
	const type = opts.type ?? 'discussion';
	const folder = await apiRequest(admin, 'create', [
		{
			resource_type: 'folder',
			subpath: 'c/pub',
			shortname: c.key,
			attributes: {
				is_active: true,
				payload: {
					content_type: 'json',
					body: {
						content_resource_types: ['content'],
						content_schema_shortnames: [`thread_${type}`]
					}
				}
			}
		}
	]);
	// (a failed test restarts the worker, which runs beforeAll again: the forum may be there)
	if (!JSON.stringify(folder).includes('entry exists')) {
		expect(folder.status, JSON.stringify(folder.error ?? null)).toBe('success');
	}
	const entry = await apiRequest(admin, 'create', [
		content('categories', c.key, 'category', {
			key: c.key,
			name: { en: c.name },
			description: { en: `${c.name}: where it happens.` },
			icon: 'folder',
			color: '#0369a1',
			order,
			parent: opts.parent ?? null,
			post_types: [type],
			tier: 'pub'
		})
	]);
	if (!JSON.stringify(entry).includes('entry exists')) {
		expect(entry.status, JSON.stringify(entry.error ?? null)).toBe('success');
	}
}

/**
 * Removes the forums an earlier run of this spec left (every `cl_` category: the entry and the
 * folder). Their threads stay in dmart, so this run's forums have keys and names of their own
 * (RUN) and start empty whatever was left. Absent ones are fine.
 */
async function removeForums(): Promise<void> {
	const j = await apiQuery(admin, { subpath: 'categories', exact_subpath: true, limit: 200 });
	const keys = ((j.records as { shortname: string }[] | undefined) ?? [])
		.map((r) => r.shortname)
		.filter((k) => k.startsWith('cl_'));
	await deleteCategoryEntries(admin, keys);
	for (const key of keys) {
		await apiRequest(admin, 'delete', [
			{ resource_type: 'folder', subpath: 'c/pub', shortname: key, attributes: {} }
		]);
	}
}

/** Runs every step, whatever the earlier ones did; throws the first failure at the end. */
async function eachStep(steps: (() => Promise<unknown>)[]): Promise<void> {
	const failed: unknown[] = [];
	for (const step of steps) {
		try {
			await step();
		} catch (e) {
			failed.push(e);
		}
	}
	if (failed.length) throw failed[0];
}

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, USERS.carol);
	await ensureMember(browser, USERS.dave);
	admin = await globalAdminToken();
	nameForums();
	// what an aborted run may have left (on a dmart that was kept): Default, no sections, none of
	// our forums or their threads
	await setForumLayout(admin, 'default');
	await setHomeView('latest');
	await setRepliesPerPage(10);
	await setSections(admin, [], {});
	await removeForums();
	await makeForum(BOARD, 9000);
	await makeForum(SUB, 9010, { parent: BOARD.key });
	await makeForum(EXTRA, 9020);
	await makeForum(QA, 9030, { type: 'question' });
	// the numbers asserted below count from nothing
	for (const c of MADE) {
		const j = await apiQuery(admin, { subpath: `c/pub/${c.key}`, limit: 1 });
		expect((j.records as unknown[] | undefined) ?? [], `${c.key} starts empty`).toHaveLength(0);
	}
	await setSections(admin, SECTIONS, {
		[BOARD.key]: 'cl_main',
		[EXTRA.key]: 'cl_side',
		[QA.key]: 'cl_side'
	});
});

test.afterAll(async () => {
	// Default, as every other project expects it: no layout, no sections, no forum of ours.
	// Each step runs even when an earlier one failed.
	await eachStep([
		() => setForumLayout(admin, 'default'),
		() => setHomeView('latest'),
		() => setRepliesPerPage(50),
		() => setSections(admin, [], {}),
		...MADE.map((c) => () => setCategoryLayout(admin, c.key, null)),
		removeForums
	]);
});

/** Default's rail, or Classic's band: which layout's shell the page has. */
const band = (page: Page) => page.getByTestId('classic-band');
const row = (page: Page, title: string) =>
	page
		.getByTestId('thread-row')
		.filter({ has: page.getByRole('link', { name: title, exact: true }) });
const forumRow = (page: Page, name: string) =>
	page.getByTestId('category-row').filter({ hasText: name });
const cards = (page: Page) => page.getByTestId('reply-card');
const post = (page: Page, name: string) => page.locator(`[data-post="${name}"]`);
const composer = (page: Page) => page.getByRole('region', { name: t('post.reply_composer') });
const replyBox = (page: Page) =>
	composer(page).getByRole('textbox', { name: t('post.reply_label'), exact: true });
const pagerPrev = (page: Page) =>
	page.getByRole('link', { name: t('classic.thread.prev_page'), exact: true }).first();
const pagerNext = (page: Page) =>
	page.getByRole('link', { name: t('classic.thread.next_page'), exact: true }).first();

/** Post number `n`'s "#n" link inside `scope`. */
const numbered = (scope: Locator | Page, n: number) =>
	scope.getByRole('link', { name: t('classic.thread.post_n', { n }), exact: true });

/** A thread of `count` replies by Dave, and the replies' texts and names (oldest first). */
async function makeThread(
	title: string,
	count: number,
	opts: { category?: string; postType?: string } = {}
): Promise<{ thread: SeededThread; texts: string[]; names: string[] }> {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, {
		title: `${title} ${RUN}`,
		category: opts.category ?? BOARD.key,
		postType: opts.postType
	});
	const texts = Array.from({ length: count }, (_, i) => `${title} reply ${i + 1} of ${count}.`);
	const names = await seedReplies(dave, thread, texts);
	return { thread, texts, names };
}

/** The reply holding `texts[i]`. */
const replyCard = (page: Page, texts: string[], i: number) =>
	cards(page).filter({ hasText: texts[i] });

/**
 * Leaving a thread with a draft asks first: accepts the question and resolves with what it asked.
 * Fails after 10 s without one (a navigation that never asked would otherwise hang to the test's
 * timeout).
 */
function leaveWithDraft(page: Page): Promise<string> {
	const asked = new Promise<string>((resolve, reject) => {
		const timer = setTimeout(() => {
			page.off('dialog', onDialog);
			reject(new Error('leaving the thread with a draft raised no "discard reply" question'));
		}, 10_000);
		const onDialog = (d: Dialog) => {
			clearTimeout(timer);
			resolve(d.message());
			void d.accept();
		};
		page.once('dialog', onDialog);
	});
	asked.catch(() => {}); // a test that failed before awaiting it is not an unhandled rejection
	return asked;
}

/**
 * What a live `/settings` or `/categories` event does, made to happen: dmart's websocket carries
 * only the member's inbox (src/lib/state/live.svelte.ts), so the forum store reloads on a refocus
 * once its data is 30 s old. This makes the change over the API, refocuses the window a minute on,
 * and returns once the reload has read BOTH the settings and the categories, each response
 * showing the change (`applied`), and the page has drawn: from there the page's store holds it,
 * so what the caller asserts next is asserted after the change.
 */
async function liveChange(
	page: Page,
	change: () => Promise<void>,
	applied: { settings: RegExp; categories: RegExp }
): Promise<void> {
	await change();
	const settings = page.waitForResponse(
		async (r) => r.url().includes('/settings/forum') && applied.settings.test(await r.text())
	);
	const categories = page.waitForResponse(
		async (r) =>
			/\/query/.test(r.url()) &&
			(r.request().postData() ?? '').includes('categories') &&
			applied.categories.test(await r.text())
	);
	// the page's `Date.now()` a minute on, for the refocus only (no timers are faked)
	await page.evaluate(() => {
		const now = Date.now;
		Date.now = () => now() + 60_000;
		window.dispatchEvent(new Event('focus'));
		Date.now = now;
	});
	await Promise.all([settings, categories]);
	await page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
	);
}

/** A same-document link to `#name`, clicked (as a quote's "In reply to" is). */
async function followHashLink(page: Page, name: string): Promise<void> {
	await page.evaluate((h) => {
		const a = document.createElement('a');
		a.href = `#${h}`;
		a.id = 'draft-hash-link';
		a.textContent = 'to the post';
		document.body.append(a);
	}, name);
	// dispatched: the appended link may sit under the page's fixed bars
	await page.locator('#draft-hash-link').dispatchEvent('click');
}

/* ------------------------------------------------------------------ Classic forum */

test.describe('a Classic forum', () => {
	test.beforeAll(async () => {
		await setHomeView('categories');
		await setForumLayout(admin, 'classic');
	});

	test('home: the sections in order, a forum with its numbers and last post, and More forums', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const first = await seedThread(dave, {
			title: `Home first ${RUN}`,
			category: BOARD.key,
			replies: ['one', 'two']
		});
		expect(first.url).toContain(BOARD.key);
		const last = await seedThread(dave, {
			title: `Home last ${RUN}`,
			category: BOARD.key,
			replies: ['three']
		});
		const page = await visitor(browser);
		await page.goto('/');
		// the index's own headings (the community panel above it has its own)
		const indexHeadings = page.locator(
			'xpath=//main//h2[not(ancestor::*[@data-testid="community-panel"])]'
		);
		await expect(indexHeadings).toHaveText([
			'Main hall',
			'Side hall',
			t('classic.shell.more_forums')
		]);
		const board = forumRow(page, BOARD.name);
		await expect(board).toContainText(
			`2 ${t('classic.lists.col_threads')} 3 ${t('lists.col_replies')}`
		);
		await expect(board.getByRole('link', { name: last.title, exact: true })).toBeVisible();
		await expect(board.getByRole('link', { name: SUB.name })).toBeVisible();
		await expect(board).toContainText(t('classic.lists.subforums'));
		// the sections each hold their own forums; the forum with no section is under More forums
		const section = (name: string) =>
			page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name }) });
		await expect(section('Main hall').getByTestId('category-row')).toHaveCount(1);
		await expect(section('Side hall').getByTestId('category-row')).toHaveCount(2);
		const more = section(t('classic.shell.more_forums'));
		await expect(more.getByTestId('category-row').filter({ hasText: 'Announcements' })).toHaveCount(
			1
		);
		await expect(more.getByTestId('category-row').filter({ hasText: BOARD.name })).toHaveCount(0);
		// the band: the Index is the page we are on
		await expect(
			band(page).getByRole('link', { name: t('classic.shell.index'), exact: true })
		).toHaveAttribute('aria-current', 'page');
		await expect(
			band(page).getByRole('link', { name: t('shell.list_latest'), exact: true })
		).not.toHaveAttribute('aria-current');
		await expect(rail(page)).toHaveCount(0);
	});

	test('a category page: the sub-forums above the thread rows, j/k on the rows, Esc back from a thread', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		for (const n of [1, 2, 3]) {
			await seedThread(dave, { title: `Table ${n} ${RUN}`, category: EXTRA.key });
		}
		// the sub-forum has a parent: its forum page is the parent's, with the sub as a row
		const page = await signedIn(browser);
		await page.goto(`/c/${BOARD.key}`);
		await expect(forumRow(page, SUB.name)).toBeVisible();
		await seedThread(dave, { title: `Under board ${RUN}`, category: BOARD.key });
		await page.reload();
		await expect(row(page, `Under board ${RUN}`)).toBeVisible();
		const subAbove = await page.evaluate(() => {
			const sub = document.querySelector('[data-testid="category-row"]');
			const thread = document.querySelector('[data-testid="thread-row"]');
			return (
				!!sub &&
				!!thread &&
				!!(sub.compareDocumentPosition(thread) & Node.DOCUMENT_POSITION_FOLLOWING)
			);
		});
		expect(subAbove).toBe(true);

		await page.goto(`/c/${EXTRA.key}`);
		const rows = page.getByTestId('thread-row');
		await expect(row(page, `Table 3 ${RUN}`)).toBeVisible();
		await page.keyboard.press('j');
		await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');
		await page.keyboard.press('j');
		await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
		await expect(rows.nth(0)).not.toHaveAttribute('aria-current');
		await page.keyboard.press('k');
		await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');
		await expect(rows.nth(1)).not.toHaveAttribute('aria-current');
		await page.keyboard.press('o');
		await page.waitForURL((u) => u.pathname.startsWith('/t/'));
		await expect(page.getByTestId('first-post')).toBeVisible();
		await page.keyboard.press('Escape');
		await page.waitForURL((u) => u.pathname === `/c/${EXTRA.key}`);
		await expect(rows.first()).toBeVisible();
	});

	test('the thread: an author card with the name and Joined, #2 on the first reply, 15 replies in two pages', async ({
		browser
	}) => {
		const { thread, texts } = await makeThread('Fifteen', 15);
		const page = await visitor(browser);
		await page.goto(thread.url);
		const first = page.getByTestId('first-post');
		await expect(first).toBeVisible();
		const card = first.getByTestId('author-card');
		await expect(card).toContainText(USERS.dave.displayname);
		await expect(card).toContainText(t('classic.thread.joined'));
		await expect(numbered(first, 1)).toBeVisible();
		await expect(cards(page)).toHaveCount(10);
		await expect(numbered(cards(page).first(), 2)).toBeVisible();
		await expect(cards(page).first()).toContainText(texts[0]);

		// page 2 holds #12 to #16; ?page=9 shows it
		await page.goto(`${thread.url}?page=2`);
		await expect(cards(page)).toHaveCount(5);
		await expect(numbered(cards(page).first(), 12)).toBeVisible();
		await expect(numbered(cards(page).last(), 16)).toBeVisible();
		await expect(page.getByTestId('first-post')).toHaveCount(0);
		await page.goto(`${thread.url}?page=9`);
		await expect(cards(page)).toHaveCount(5);
		await expect(numbered(cards(page).first(), 12)).toBeVisible();
		await expect(page).toHaveURL(/\?page=2$/);
	});

	test('a Q&A with an accepted answer on page 2: the Solved bar, and its link lands on the answer', async ({
		browser
	}) => {
		const { thread, texts, names } = await makeThread('Solved', 15, {
			category: QA.key,
			postType: 'question'
		});
		const r = await apiRequest(admin, 'update', [
			{
				resource_type: 'content',
				subpath: thread.subpath,
				shortname: thread.shortname,
				attributes: {
					payload: { content_type: 'json', body: { accepted_reply: names[12] } as Json }
				}
			}
		]);
		expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

		const page = await visitor(browser);
		await page.goto(thread.url);
		const bar = page.getByTestId('solved-bar');
		await expect(bar).toBeVisible();
		await expect(bar).toContainText('#14');
		await expect(
			page.getByTestId('first-post').getByText(t('classic.thread.question'))
		).toBeVisible();
		await bar.getByRole('link', { name: t('classic.thread.jump_to_answer') }).click();
		await expect(page).toHaveURL(new RegExp(`\\?page=2#${names[12]}$`));
		const answer = replyCard(page, texts, 12);
		await expect(answer).toBeInViewport();
		await expect(answer.getByTestId('accepted-label')).toBeVisible();
		await expect(numbered(answer, 14)).toBeVisible();
	});

	test('a read record that covers 12 replies opens the thread on page 2, scrolled to the first unread', async ({
		browser
	}) => {
		const { thread, texts } = await makeThread('Opens late', 15);
		await seedReadRecord(await apiToken(USERS.carol), USERS.carol, thread, 12);
		const page = await signedIn(browser);
		await page.goto(thread.url);
		await expect(cards(page)).toHaveCount(5);
		await expect(numbered(cards(page).first(), 12)).toBeVisible();
		await expect(replyCard(page, texts, 12)).toBeInViewport();
		await expect(page.getByTestId('first-post')).toHaveCount(0);
		expect(new URL(page.url()).search).toBe('');
	});

	test('the pager: Previous is a disabled link on page 1, and keeps the focus when Enter takes you there', async ({
		browser
	}) => {
		const { thread } = await makeThread('Pager', 15);
		const page = await visitor(browser);
		await page.goto(`${thread.url}?page=1`);
		await expect(cards(page)).toHaveCount(10);
		await expect(pagerPrev(page)).not.toHaveAttribute('href');
		await expect(pagerPrev(page)).toHaveAttribute('aria-disabled', 'true');
		await expect(pagerPrev(page)).toHaveAttribute('tabindex', '-1');
		await expect(pagerNext(page)).toHaveAttribute('href', /\?page=2$/);

		await page.goto(`${thread.url}?page=2`);
		await expect(cards(page)).toHaveCount(5);
		await expect(pagerPrev(page)).toHaveAttribute('href', /\?page=1$/);
		await pagerPrev(page).focus();
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\?page=1$/);
		await expect(cards(page)).toHaveCount(10);
		await expect(pagerPrev(page)).toHaveAttribute('aria-disabled', 'true');
		await expect(pagerPrev(page)).toBeFocused();
	});

	test("a thread that is not found keeps Classic's Back link", async ({ browser }) => {
		const page = await visitor(browser);
		await page.goto(`/t/${BOARD.key}/no_such_thread_${RUN}`);
		await expect(page.getByText(t('front.thread_not_found'), { exact: true })).toBeVisible();
		// Classic's Back link (the Escape shortcut's); the empty state has its own way home
		const back = page.locator('a[aria-keyshortcuts="Escape"]');
		await expect(back).toHaveCount(1);
		await expect(back).toHaveAccessibleName(/^Back to /);
		await expect(back).toBeVisible();
		await expect(band(page)).toBeVisible();
		await back.click();
		await page.waitForURL((u) => u.pathname === '/' || u.pathname === '/latest');
	});

	test('a side conversation opens under its reply in Classic, and hides again', async ({
		browser
	}) => {
		const { thread, names } = await makeThread('Side talk', 1);
		const dave = await apiToken(USERS.dave);
		await seedSideReplies(dave, thread, names[0], [`Side one ${RUN}`, `Side two ${RUN}`]);
		const page = await visitor(browser);
		await page.goto(thread.url);
		const line = page.getByRole('button', {
			name: new RegExp(
				`^${t('thread.side_count', { count: 2, n: 2 }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
			)
		});
		await expect(line).toBeVisible();
		await expect(line).toHaveAttribute('aria-expanded', 'false');
		await expect(page.getByTestId('side-conversation')).toHaveCount(0);
		await line.click();
		await expect(line).toHaveAttribute('aria-expanded', 'true');
		const side = page.getByTestId('side-conversation');
		await expect(side).toBeVisible();
		await expect(side.getByTestId('reply-card')).toHaveCount(2);
		// in the post's column of Classic's panel, under its host
		await expect(
			page.getByTestId('reply-card').filter({ hasText: `Side one ${RUN}` })
		).toBeVisible();
		await side.getByRole('button', { name: t('thread.side_hide'), exact: true }).click();
		await expect(side).toBeHidden();
		await expect(line).toHaveAttribute('aria-expanded', 'false');
		await expect(line).toBeFocused();
	});

	test('Quote puts the reply in the Quick reply box', async ({ browser }) => {
		const { thread, texts } = await makeThread('Quoting', 1);
		const page = await signedIn(browser);
		await page.goto(thread.url);
		const quick = page.getByTestId('quick-reply');
		await expect(quick).toContainText(t('classic.thread.quick_reply'));
		await replyCard(page, texts, 0)
			.getByRole('button', { name: t('post.quote') })
			.click();
		await expect.poll(() => markdownOf(replyBox(page))).toMatch(new RegExp(`^> ${texts[0]}`));
		await expect(replyBox(page)).toBeFocused();
		await expect(
			quick.getByRole('textbox', { name: t('post.reply_label'), exact: true })
		).toBeVisible();
		await replyBox(page).fill(''); // leave no unsent draft behind
	});

	test('a Quick reply posted on a page reached with Next stays on that page and lands on the reply', async ({
		browser
	}) => {
		const { thread } = await makeThread('Reply on two', 15);
		const page = await signedIn(browser);
		await page.goto(thread.url);
		await expect(cards(page)).toHaveCount(10);
		await expect(page.getByTestId('first-post')).toBeVisible();
		await pagerNext(page).click();
		await expect(page).toHaveURL(/\?page=2$/);
		await expect(cards(page)).toHaveCount(5);
		await expect(page.getByTestId('first-post')).toHaveCount(0);
		// any moment with the opening post on screen is page 1 shown again
		await page.evaluate(() => {
			const seen = window as unknown as { __firstPost: boolean };
			seen.__firstPost = false;
			new MutationObserver(() => {
				if (document.querySelector('[data-testid="first-post"]')) seen.__firstPost = true;
			}).observe(document.body, { childList: true, subtree: true });
		});
		const text = `Posted from page two ${RUN}`;
		await composer(page)
			.getByRole('button', { name: t('post.reply_placeholder') })
			.click();
		await replyBox(page).fill(text);
		await composer(page)
			.getByRole('button', { name: t('post.reply_submit'), exact: true })
			.click();
		const mine = cards(page).filter({ hasText: text });
		await expect(mine).toBeInViewport();
		await expect(numbered(mine, 17)).toBeVisible();
		await expect(page).toHaveURL(/\?page=2#/);
		await expect(cards(page)).toHaveCount(6);
		expect(
			await page.evaluate(() => (window as unknown as { __firstPost: boolean }).__firstPost)
		).toBe(false);
	});

	test("a Default category's thread fits Classic's column at 1024px, left to right and right to left", async ({
		browser
	}) => {
		const { thread } = await makeThread('Default inside', 2, { category: EXTRA.key });
		await setCategoryLayout(admin, EXTRA.key, 'default');
		try {
			for (const locale of ['en', 'ar'] as const) {
				const page = await openPage(browser, `visitor-${locale}`, {
					locale,
					viewport: { width: 1024, height: 800 }
				});
				await page.goto(thread.url);
				// Default's thread view (its top bar, no author cards) in Classic's shell
				await expect(page.getByTestId('first-post')).toBeVisible();
				await expect(page.getByTestId('author-card')).toHaveCount(0);
				await expect(band(page)).toBeVisible();
				const back = page.locator('a[aria-keyshortcuts="Escape"]');
				await expect(back).toBeVisible();
				const box = await page.evaluate(() => {
					const root = document.documentElement;
					const link = document.querySelector('a[aria-keyshortcuts="Escape"]')!;
					// the top bar: the strip that holds the row with the Back link
					const bar = link.parentElement!.parentElement!.getBoundingClientRect();
					const main = document.getElementById('main')!.getBoundingClientRect();
					return {
						scrollWidth: root.scrollWidth,
						clientWidth: root.clientWidth,
						bar: { left: bar.left, right: bar.right },
						main: { left: main.left, right: main.right }
					};
				});
				expect(box.scrollWidth, `${locale}: no sideways scroll`).toBe(box.clientWidth);
				expect(box.bar.left, `${locale}: the bar's start`).toBeGreaterThanOrEqual(box.main.left);
				expect(box.bar.right, `${locale}: the bar's end`).toBeLessThanOrEqual(box.main.right);
			}
		} finally {
			await setCategoryLayout(admin, EXTRA.key, null);
		}
	});

	test('Arabic: the band starts at the right edge, and the numbers are Western digits', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		await seedThread(dave, { title: `Arabic ${RUN}`, category: BOARD.key, replies: ['a', 'b'] });
		const page = await visitor(browser, { locale: 'ar' });
		await page.goto('/');
		// the index's first heading (Top contributors' block above it has its own)
		await expect(
			page.locator('xpath=//main//h2[not(ancestor::*[@data-testid="community-panel"])]').first()
		).toHaveText(SECTIONS[0].name.ar);
		const links = band(page).getByRole('link');
		await expect(links.first()).toHaveText(t('classic.shell.index', {}, 'ar'));
		const first = (await links.first().boundingBox())!;
		const last = (await links.last().boundingBox())!;
		expect(first.x).toBeGreaterThan(last.x);
		const edge = (await band(page).boundingBox())!;
		expect(Math.abs(edge.x + edge.width - (first.x + first.width))).toBeLessThan(40);
		const numbers = await forumRow(page, BOARD.name).innerText();
		expect(numbers).toMatch(/[0-9]/);
		expect(numbers).not.toMatch(/[٠-٩۰-۹]/); // Arabic-Indic and Persian digits
	});

	test('a phone (375px): no tab bar, a search button, one bell and a band that scrolls', async ({
		browser
	}) => {
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 375, height: 812 } });
		await page.goto('/');
		await expect(band(page)).toBeVisible();
		await expect(tabBar(page)).toHaveCount(0);
		await expect(page.getByRole('button', { name: t('common.search'), exact: true })).toBeVisible();
		await expect(page.getByTestId('notification-bell')).toHaveCount(1);
		await expect(page.getByTestId('notification-bell')).toBeVisible();
		const scrolls = await band(page).evaluate((el) => el.scrollWidth > el.clientWidth);
		expect(scrolls).toBe(true);
	});

	// The next two load one page each and move on by links: every full load reads the forum
	// again, and dmart caps one address's /public reads per minute (PUBLIC_RATE_LIMIT_PER_MINUTE).
	test('a phone (375px): the breadcrumb, forum, sub-forum and thread links are 44px tall', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const seeded = await seedThread(dave, { title: `Tall ${RUN}`, category: BOARD.key });
		const page = await visitor(browser, { viewport: { width: 375, height: 812 } });
		const tall = async (link: Locator, what: string) => {
			await expect(link).toBeVisible();
			const box = (await link.boundingBox())!;
			expect(box.height, `${what}: ${box.height}px`).toBeGreaterThanOrEqual(44);
		};
		await page.goto('/');
		const board = forumRow(page, BOARD.name);
		const name = board.getByRole('link', { name: BOARD.name });
		await tall(name, 'forum name');
		await tall(board.getByRole('link', { name: SUB.name }), 'sub-forum');
		await tall(board.getByRole('link', { name: seeded.title, exact: true }), 'last post');
		await name.click();
		await page.waitForURL((u) => u.pathname === `/c/${BOARD.key}`);
		const crumbs = page.getByRole('navigation', { name: t('classic.shell.breadcrumb') });
		await tall(crumbs.getByRole('link').first(), 'breadcrumb');
		await tall(
			row(page, seeded.title).getByRole('link', { name: seeded.title, exact: true }),
			'thread title'
		);
	});

	test('the breadcrumb names the current page only on the pages it describes', async ({
		browser
	}) => {
		const page = await visitor(browser);
		const crumbs = page.getByRole('navigation', { name: t('classic.shell.breadcrumb') });
		await page.goto(`/c/${EXTRA.key}`);
		await expect(crumbs.locator('[aria-current="page"]')).toHaveText(EXTRA.name);
		// search (from the header's field): just the forum, a link, and nothing current
		await page.getByRole('search').getByRole('searchbox').fill('classic');
		await page.keyboard.press('Enter');
		await page.waitForURL((u) => u.pathname === '/search');
		await expect(crumbs.getByRole('link')).toHaveCount(1);
		await expect(crumbs.locator('[aria-current]')).toHaveCount(0);
		// home (the categories): the forum is the current page
		await crumbs.getByRole('link').click();
		await page.waitForURL((u) => u.pathname === '/');
		await expect(crumbs.locator('[aria-current="page"]')).toHaveCount(1);
		// a collapsed section's button names no list that isn't there
		const toggle = page.getByRole('button', {
			name: t('classic.lists.section_collapse', { name: 'Main hall' })
		});
		await expect(toggle).toHaveAttribute('aria-controls', /^classic-section-/);
		await toggle.click();
		const expand = page.getByRole('button', {
			name: t('classic.lists.section_expand', { name: 'Main hall' })
		});
		await expect(expand).toHaveAttribute('aria-expanded', 'false');
		await expect(expand).not.toHaveAttribute('aria-controls');
		await expand.click(); // open again: the choice is remembered in this browser only
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	});

	test('a desktop (1280px): one bell, and the search field in the header', async ({ browser }) => {
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
		await page.goto('/');
		await expect(band(page)).toBeVisible();
		await expect(page.getByTestId('notification-bell')).toHaveCount(1);
		await expect(page.getByRole('search')).toBeVisible();
	});

	/* ---------------------------------------------------------------- numbered pages */

	test.describe('numbered pages', () => {
		const texts25 = Array.from({ length: 25 }, (_, i) => `Paged reply ${i + 1} of 25.`);

		/** A 25-reply thread (pages of 10, 10 and 5) and its replies' names, oldest first. */
		async function paged(title: string) {
			const dave = await apiToken(USERS.dave);
			const thread = await seedThread(dave, { title: `${title} ${RUN}`, category: BOARD.key });
			const names = await seedReplies(dave, thread, texts25);
			return { thread, names };
		}
		const card = (page: Page, i: number) => replyCard(page, texts25, i);

		test('?page=2 shows replies 11-20; ?page=9 holds to the last page', async ({ browser }) => {
			const { thread } = await paged('Query');
			const page = await signedIn(browser);
			await page.goto(`${thread.url}?page=2`);
			await expect(cards(page)).toHaveCount(10);
			await expect(cards(page).first()).toContainText(texts25[10]);
			await expect(cards(page).last()).toContainText(texts25[19]);
			await page.goto(`${thread.url}?page=9`);
			await expect(cards(page)).toHaveCount(5);
			await expect(cards(page).first()).toContainText(texts25[20]);
			await expect(page).toHaveURL(/\?page=3$/);
		});

		test("a visitor's ?page past the end never asks for that page, and the URL names the last", async ({
			browser
		}) => {
			const { thread } = await paged('Visitor');
			const page = await visitor(browser);
			// every offset the page's queries ask for
			const offsets: number[] = [];
			page.on('request', (req) => {
				const m = /"offset":(\d+)/.exec(req.postData() ?? '');
				if (/\/query/.test(req.url()) && m) offsets.push(Number(m[1]));
			});
			// the control: a real page 3 asks for its offset, so the listener sees such requests
			await page.goto(`${thread.url}?page=3`);
			await expect(cards(page)).toHaveCount(5);
			expect(offsets).toContain(20);
			offsets.length = 0;
			await page.goto(`${thread.url}?page=9`);
			await expect(cards(page)).toHaveCount(5);
			await expect(cards(page).first()).toContainText(texts25[20]);
			await expect(page).toHaveURL(/\?page=3$/);
			expect(offsets).toContain(20);
			expect(offsets).not.toContain(80);
		});

		test('a read record opens the page of the first unread, scrolled to it', async ({
			browser
		}) => {
			const { thread } = await paged('Unread');
			await seedReadRecord(await apiToken(USERS.carol), USERS.carol, thread, 15);
			const page = await signedIn(browser);
			await page.goto(thread.url);
			await expect(cards(page)).toHaveCount(10);
			await expect(cards(page).first()).toContainText(texts25[10]);
			await expect(card(page, 15)).toBeInViewport();
			expect(new URL(page.url()).search).toBe('');
		});

		test('j past the last post opens the next page; k back; Back / Forward follow', async ({
			browser
		}) => {
			const { thread } = await paged('Keys');
			const page = await signedIn(browser);
			await page.goto(`${thread.url}?page=1`);
			await expect(cards(page)).toHaveCount(10);
			// the question, then 10 replies: 11 posts
			for (let i = 0; i < 11; i++) await page.keyboard.press('j');
			await expect(card(page, 9)).toBeFocused();
			await page.keyboard.press('j');
			await expect(page).toHaveURL(/\?page=2$/);
			await expect(card(page, 10)).toBeFocused();
			await expect(cards(page)).toHaveCount(10);
			// page 2 starts with a reply: k crosses back to page 1's last post
			await page.keyboard.press('k');
			await expect(page).toHaveURL(/\?page=1$/);
			await expect(card(page, 9)).toBeFocused();

			await page.goBack();
			await expect(page).toHaveURL(/\?page=2$/);
			await expect(cards(page).first()).toContainText(texts25[10]);
			await expect(cards(page)).toHaveCount(10);
			await page.goBack();
			await expect(page).toHaveURL(/\?page=1$/);
			await expect(cards(page).first()).toContainText(texts25[0]);
			await page.goForward();
			await expect(page).toHaveURL(/\?page=2$/);
			await expect(cards(page).first()).toContainText(texts25[10]);
		});

		test('j pressed again while the next page loads waits for it instead of opening the next thread', async ({
			browser
		}) => {
			// an older thread, so the list has a next one to leave for
			await paged('Older');
			const { thread } = await paged('Slow');
			const page = await signedIn(browser);
			// opened from Latest, so j/k with no post focused would open the list's next thread
			await page.goto('/latest');
			await page
				.getByTestId('thread-row')
				.getByRole('link', { name: thread.title, exact: true })
				.click();
			await page.waitForURL((u) => u.pathname === thread.url);
			await expect(cards(page)).toHaveCount(10);
			await post(page, thread.shortname).focus();
			for (let i = 0; i < 10; i++) await page.keyboard.press('j');
			await expect(card(page, 9)).toBeFocused();
			// page 2 (offset 10) of this thread comes in two seconds late
			await page.route(/\/query/, async (route) => {
				const body = route.request().postData() ?? '';
				if (body.includes(thread.shortname) && body.includes('"offset":10')) {
					await new Promise((r) => setTimeout(r, 2000));
				}
				await route.continue();
			});
			const visited: string[] = [];
			page.on('framenavigated', (f) => {
				if (f === page.mainFrame()) visited.push(new URL(f.url()).pathname);
			});
			await page.keyboard.press('j');
			await expect(page).toHaveURL(/\?page=2$/);
			// pressed again before page 2 is in: nothing to leave for
			await page.keyboard.press('j');
			await page.keyboard.press('j');
			await expect(card(page, 10)).toBeFocused();
			await expect(cards(page).first()).toContainText(texts25[10]);
			expect(visited.filter((p) => p !== thread.url)).toEqual([]);
		});

		test('a link to reply 25 lands on page 3 and names it in ?page=', async ({ browser }) => {
			const { thread, names } = await paged('Link');
			const page = await signedIn(browser);
			await page.goto(`${thread.url}?page=1#${names[24]}`);
			await expect(page).toHaveURL(new RegExp(`\\?page=3#${names[24]}$`));
			await expect(cards(page)).toHaveCount(5);
			await expect(card(page, 24)).toBeInViewport();
			// a link to the opening post goes back to page 1
			await page.goto(`${thread.url}?page=3#${thread.shortname}`);
			await expect(page).toHaveURL(new RegExp(`\\?page=1#${thread.shortname}$`));
			await expect(cards(page).first()).toContainText(texts25[0]);
		});

		test('a link to the reply a visit jumped to jumps again after a page change', async ({
			browser
		}) => {
			const { thread, names } = await paged('Again');
			const page = await signedIn(browser);
			await page.goto(`${thread.url}#${names[24]}`);
			await expect(page).toHaveURL(new RegExp(`\\?page=3#${names[24]}$`));
			await expect(card(page, 24)).toBeFocused();
			// to page 2 with k from page 3's first post
			for (let i = 0; i < 5; i++) await page.keyboard.press('k');
			await expect(page).toHaveURL(/\?page=2$/);
			await expect(cards(page).first()).toContainText(texts25[10]);
			// a "Quoting …" link back to reply 25
			await followHashLink(page, names[24]);
			await expect(page).toHaveURL(new RegExp(`\\?page=3#${names[24]}$`));
			await expect(cards(page)).toHaveCount(5);
			await expect(card(page, 24)).toBeInViewport();
		});
	});

	/* ---------------------------------------------------------------- live changes */

	test('a live switch of the forum: the draft stays, the view stays, the next page is Default', async ({
		browser
	}) => {
		const { thread } = await makeThread('Live forum', 15);
		const page = await openPage(browser, 'member');
		await loginViaUi(page, USERS.carol);
		await page.goto(thread.url);
		await expect(page.getByTestId('first-post')).toBeVisible();
		await composer(page)
			.getByRole('button', { name: t('post.reply_placeholder') })
			.click();
		await replyBox(page).fill('A draft that must survive');
		try {
			await liveChange(page, () => setForumLayout(admin, 'default'), {
				settings: /"layout":\s*"default"/,
				categories: /./
			});
			// still Classic, and the draft is there
			await expect(page.getByTestId('first-post').getByTestId('author-card')).toBeVisible();
			await expect(band(page)).toBeVisible();
			await expect(rail(page)).toHaveCount(0);
			expect(await markdownOf(replyBox(page))).toBe('A draft that must survive');
			// a same-page jump (Classic's ?page=) keeps the old layout too
			await pagerNext(page).click();
			await expect(page).toHaveURL(/\?page=2$/);
			await expect(cards(page)).toHaveCount(5);
			await expect(numbered(cards(page).first(), 12)).toBeVisible();
			await expect(band(page)).toBeVisible();
			await expect(cards(page).first().getByTestId('author-card')).toBeVisible();
			expect(await markdownOf(replyBox(page))).toBe('A draft that must survive');
			// the next navigation to another page shows Default
			const asked = leaveWithDraft(page);
			await band(page)
				.getByRole('link', { name: t('shell.list_latest'), exact: true })
				.click();
			expect(await asked).toBe(t('thread.discard_reply'));
			await page.waitForURL((u) => u.pathname === '/latest');
			await expect(rail(page)).toBeVisible();
			await expect(band(page)).toHaveCount(0);
		} finally {
			await setForumLayout(admin, 'classic');
		}
	});

	test("a live switch of a category's own layout: the draft stays, the view waits for the next page", async ({
		browser
	}) => {
		const { thread } = await makeThread('Live category', 2, { category: EXTRA.key });
		const page = await openPage(browser, 'member');
		await loginViaUi(page, USERS.carol);
		await page.goto(thread.url);
		await expect(page.getByTestId('first-post').getByTestId('author-card')).toBeVisible();
		await composer(page)
			.getByRole('button', { name: t('post.reply_placeholder') })
			.click();
		await replyBox(page).fill('A category draft that must survive');
		try {
			await liveChange(page, () => setCategoryLayout(admin, EXTRA.key, 'default'), {
				settings: /./,
				categories: new RegExp(`"shortname":\\s*"${EXTRA.key}"[\\s\\S]*?"layout":\\s*"default"`)
			});
			await expect(page.getByTestId('first-post').getByTestId('author-card')).toBeVisible();
			await expect(page.getByTestId('quick-reply')).toBeVisible();
			expect(await markdownOf(replyBox(page))).toBe('A category draft that must survive');
			// the next page is the category's own layout: Default's thread rows (no "Started by")
			const asked = leaveWithDraft(page);
			await page.getByRole('link', { name: EXTRA.name }).first().click();
			expect(await asked).toBe(t('thread.discard_reply'));
			await page.waitForURL((u) => u.pathname === `/c/${EXTRA.key}`);
			await expect(page.getByTestId('thread-row').first()).toBeVisible();
			await expect(
				page.getByTestId('thread-row').filter({ hasText: t('classic.lists.started_by') })
			).toHaveCount(0);
			// the forum's shell is still Classic's
			await expect(band(page)).toBeVisible();
		} finally {
			await setCategoryLayout(admin, EXTRA.key, null);
		}
	});
});

/* ------------------------------------------------------------------ a category's own layout */

test.describe('a Default forum with one Classic category', () => {
	test.beforeAll(async () => {
		await setForumLayout(admin, 'default');
		await setHomeView('latest');
		await setCategoryLayout(admin, BOARD.key, 'classic');
	});
	test.afterAll(async () => {
		await setCategoryLayout(admin, BOARD.key, null);
	});

	test("Classic's tables and posts show inside that category only, in Default's shell", async ({
		browser
	}) => {
		const classic = await makeThread('Override classic', 1, { category: BOARD.key });
		const plain = await makeThread('Override plain', 1, { category: EXTRA.key });
		const startedBy = t('classic.lists.started_by');
		const page = await visitor(browser);

		await page.goto(`/c/${BOARD.key}`);
		await expect(row(page, classic.thread.title)).toContainText(startedBy);
		await expect(rail(page)).toBeVisible();
		await expect(band(page)).toHaveCount(0);

		await page.goto(classic.thread.url);
		await expect(page.getByTestId('first-post').getByTestId('author-card')).toBeVisible();
		await expect(
			page.getByTestId('first-post').getByText(t('classic.thread.question'))
		).toHaveCount(0);
		await expect(rail(page)).toBeVisible();
		await expect(band(page)).toHaveCount(0);

		await page.goto(`/c/${EXTRA.key}`);
		await expect(row(page, plain.thread.title)).toBeVisible();
		await expect(row(page, plain.thread.title)).not.toContainText(startedBy);
		await page.goto(plain.thread.url);
		await expect(page.getByTestId('first-post')).toBeVisible();
		await expect(page.getByTestId('author-card')).toHaveCount(0);

		// the home page lists both, in Default's table
		await page.goto('/');
		await expect(page.getByTestId('thread-row').first()).toBeVisible();
		await expect(page.getByTestId('thread-row').filter({ hasText: startedBy })).toHaveCount(0);
	});

	test("a Classic category's thread opened from a Default list never shows Default's thread view first", async ({
		browser
	}) => {
		const { thread } = await makeThread('No flash', 1, { category: BOARD.key });
		const page = await visitor(browser);
		await page.goto('/latest');
		await expect(row(page, thread.title)).toBeVisible();
		// any moment with an opening post that has no author card beside it is Default's view
		await page.evaluate(() => {
			const seen = window as unknown as { __plainThread: boolean };
			seen.__plainThread = false;
			new MutationObserver(() => {
				for (const p of document.querySelectorAll('[data-testid="first-post"]')) {
					if (!p.querySelector('[data-testid="author-card"]')) seen.__plainThread = true;
				}
			}).observe(document.body, { childList: true, subtree: true });
		});
		await row(page, thread.title).getByRole('link', { name: thread.title, exact: true }).click();
		await page.waitForURL((u) => u.pathname === thread.url);
		await expect(page.getByTestId('first-post').getByTestId('author-card')).toBeVisible();
		expect(
			await page.evaluate(() => (window as unknown as { __plainThread: boolean }).__plainThread)
		).toBe(false);
	});
});

/* ------------------------------------------------------------------ Default untouched */

test.describe('Default loads no Classic code', () => {
	/** The four Classic entry points' chunk files, from the Vite manifest of the build under test. */
	function classicChunks(): string[] {
		const manifest = JSON.parse(
			readFileSync(resolve('.svelte-kit/output/client/.vite/manifest.json'), 'utf8')
		) as Record<string, { file: string }>;
		const files = ['shell', 'index', 'list', 'thread'].map((n) => {
			const entry = manifest[`src/lib/layouts/classic/classic-${n}.ts`];
			expect(entry, `classic-${n}.ts in the manifest`).toBeTruthy();
			return entry.file.split('/').pop()!;
		});
		return files;
	}

	test('a Classic forum requests them, and Default loads none on its home, a category and a thread', async ({
		browser
	}) => {
		const chunks = classicChunks();
		const { thread } = await makeThread('No code', 2, { category: EXTRA.key });
		const requested = (page: Page) => {
			const seen: string[] = [];
			page.on('request', (r) => {
				const file = new URL(r.url()).pathname.split('/').pop()!;
				if (chunks.includes(file)) seen.push(file);
			});
			return seen;
		};
		const visit = async (page: Page) => {
			await page.goto('/');
			await expect(page.getByTestId('thread-row').first()).toBeVisible();
			await page.goto(`/c/${EXTRA.key}`);
			await expect(page.getByTestId('thread-row').first()).toBeVisible();
			await page.goto(thread.url);
			await expect(page.getByTestId('first-post')).toBeVisible();
		};

		// the control: a Classic forum does ask for its shell, index, lists and thread
		await setHomeView('categories');
		await setForumLayout(admin, 'classic');
		try {
			const control = await visitor(browser);
			const asked = requested(control);
			await control.goto('/');
			await expect(forumRow(control, EXTRA.name)).toBeVisible();
			await control.goto(`/c/${EXTRA.key}`);
			await expect(control.getByTestId('thread-row').first()).toBeVisible();
			await control.goto(thread.url);
			await expect(control.getByTestId('first-post')).toBeVisible();
			expect(new Set(asked)).toEqual(new Set(chunks));
		} finally {
			await setForumLayout(admin, 'default');
			await setHomeView('latest');
		}

		const page = await visitor(browser);
		const seen = requested(page);
		await visit(page);
		expect(seen).toEqual([]);
	});
});
