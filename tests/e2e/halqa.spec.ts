// The Halqa layout (feature round spec 2026-12-03 §4), end to end: the icon rail, the conversation
// list (All and Following only, each row naming who wrote last and what, "N today", a plain 0),
// the chat beside it on a wide screen (the opening post, the replies as messages grouped by
// author, the docked composer posting a reply), the pinned strip leading to a solved question's
// answer, the keys, the rail's Categories menu, a phone's stack navigation (the list, then the chat
// alone with its back button), Arabic right to left, a Halqa category inside Default's shell, and
// Default loading none of Halqa's code. This project runs after the small features'
// (playwright.config.ts; E2E_HALQA_ONLY runs it straight after setup): it makes the forum Halqa
// and puts Default back when it is done. Every test seeds its own threads; the forums are made in
// beforeAll and removed, with the layout restored, in afterAll.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import {
	APP_URL,
	apiCreate,
	apiQuery,
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	deleteCategoryEntries,
	ensureMember,
	expect,
	freshPublicMinute,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	pointAtE2eDmart,
	rail,
	readSeen,
	seedReaction,
	seedReadRecord,
	seedReplies,
	seedSideReplies,
	seedThread,
	setCategoryLayout,
	setForumLayout,
	t,
	test,
	USERS,
	type AppContextOptions,
	type Json,
	type SeededThread
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
let RUN = Date.now().toString(36);

/**
 * The forums this spec makes: the conversations (discussions and questions) with a sub-forum, and
 * the category that takes Halqa inside a Default forum.
 */
const TALK = { key: '', name: '' };
const SUB = { key: '', name: '' };
const OVER = { key: '', name: '' };
const MADE = [TALK, SUB, OVER];

function nameForums(): void {
	RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
	Object.assign(TALK, { key: `hq_talk_${RUN}`, name: `Halqa talk ${RUN}` });
	Object.assign(SUB, { key: `hq_sub_${RUN}`, name: `Halqa sub ${RUN}` });
	Object.assign(OVER, { key: `hq_over_${RUN}`, name: `Halqa inside ${RUN}` });
}

let admin = '';

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};
/** Uncaught exceptions of the running test's pages: a test passes only without any. */
let crashes: string[] = [];

/**
 * dmart answers at most 600 /public requests a minute from one address, then 429. A new page
 * waits until the last minute's /public requests of this spec's pages are under PUBLIC_BUDGET
 * (the project before this one has its own minute).
 */
const PUBLIC_BUDGET = 300;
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

/** A public forum taking `types` (post type keys): its folder and its `/categories` entry. */
async function makeForum(
	c: { key: string; name: string },
	order: number,
	opts: { parent?: string; types?: string[]; color?: string } = {}
) {
	const types = opts.types ?? ['discussion'];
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
						content_schema_shortnames: types.map((x) => `thread_${x}`)
					}
				}
			}
		}
	]);
	if (!JSON.stringify(folder).includes('entry exists')) {
		expect(folder.status, JSON.stringify(folder.error ?? null)).toBe('success');
	}
	const entry = await apiRequest(admin, 'create', [
		content('categories', c.key, 'category', {
			key: c.key,
			name: { en: c.name, ar: `حلقة ${c.name}` },
			description: { en: `${c.name}: where people talk.` },
			icon: 'folder',
			color: opts.color ?? '#0f8a5f',
			order,
			parent: opts.parent ?? null,
			post_types: types,
			tier: 'pub'
		})
	]);
	if (!JSON.stringify(entry).includes('entry exists')) {
		expect(entry.status, JSON.stringify(entry.error ?? null)).toBe('success');
	}
}

/** Removes every `hq_` forum an earlier run left (entries and folders); absent ones are fine. */
async function removeForums(): Promise<void> {
	const j = await apiQuery(admin, { subpath: 'categories', exact_subpath: true, limit: 200 });
	const keys = ((j.records as { shortname: string }[] | undefined) ?? [])
		.map((r) => r.shortname)
		.filter((k) => k.startsWith('hq_'));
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

test.beforeAll(async ({ browser }, testInfo) => {
	await ensureMember(browser, USERS.carol);
	await ensureMember(browser, USERS.dave);
	// after the search engines spec (not when run alone), start on a /public minute of our own:
	// the two together came within a few dozen requests of dmart's limit
	if (!process.env.E2E_HALQA_ONLY) await freshPublicMinute(testInfo);
	admin = await globalAdminToken();
	nameForums();
	await setForumLayout(admin, 'default');
	await removeForums();
	await makeForum(TALK, 9300, { types: ['discussion', 'question'] });
	await makeForum(SUB, 9310, { parent: TALK.key, color: '#9c3d8f' });
	await makeForum(OVER, 9320);
});

test.afterAll(async () => {
	// Default, as every other project expects it: no layout and no forum of ours
	await eachStep([
		() => setForumLayout(admin, 'default'),
		...MADE.map((c) => () => setCategoryLayout(admin, c.key, null)),
		removeForums
	]);
});

/* ------------------------------------------------------------------ helpers */

const row = (page: Page, title: string) =>
	page.getByTestId('thread-row').filter({ hasText: title });
const halqaRail = (page: Page) => page.getByTestId('halqa-rail');
const column = (page: Page) => page.getByTestId('halqa-list-column');
const chat = (page: Page) => page.getByTestId('halqa-chat');
const composer = (page: Page) => page.getByRole('region', { name: t('post.reply_composer') });

/** Marks `reply` the accepted answer of `thread` (as its starter would; through the admin here). */
async function accept(thread: SeededThread, reply: string): Promise<void> {
	const r = await apiRequest(admin, 'update', [
		{
			resource_type: 'content',
			subpath: thread.subpath,
			shortname: thread.shortname,
			attributes: { payload: { content_type: 'json', body: { accepted_reply: reply } } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

/** Sets the stored announcement (a light update of the settings: the rest stays). */
async function setAnnouncement(announcement: Json): Promise<void> {
	const r = await apiRequest(admin, 'update', [
		{
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'forum',
			attributes: { payload: { content_type: 'json', body: { announcement } } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

/** The page has no sideways scroll (the document is no wider than the window). */
async function noSidewaysScroll(page: Page, what: string): Promise<void> {
	const box = await page.evaluate(() => ({
		scrollWidth: document.documentElement.scrollWidth,
		clientWidth: document.documentElement.clientWidth
	}));
	expect(box.scrollWidth, `${what}: no sideways scroll`).toBeLessThanOrEqual(box.clientWidth);
}

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 375, height: 740 };

/* ------------------------------------------------------------------ a Halqa forum */

test.describe('a Halqa forum', () => {
	test.beforeAll(async () => {
		await setForumLayout(admin, 'halqa');
	});

	test('the rail, the list column (All and Following only), the rows and an empty chat', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const talked = await seedThread(dave, {
			title: `Talked ${RUN}`,
			category: TALK.key,
			replies: ['First words.', `> First words.\n\nThe last word ${RUN}.`]
		});
		const quiet = await seedThread(dave, { title: `Quiet ${RUN}`, category: TALK.key });
		const page = await signedIn(browser, USERS.carol, { viewport: WIDE });
		await page.goto('/');

		// the rail: Conversations is current; the bell and you are in it
		await expect(halqaRail(page)).toBeVisible();
		await expect(page.getByTestId('halqa-rail-conversations')).toHaveAttribute(
			'aria-current',
			'page'
		);
		await expect(halqaRail(page).getByTestId('notification-bell')).toHaveCount(1);
		await expect(page.getByTestId('notification-bell')).toHaveCount(1);
		// the list column's tabs: All (current) and Following, nothing else
		const tabs = column(page).getByRole('navigation', { name: t('halqa.shell.tabs') });
		await expect(tabs.getByRole('link')).toHaveText([
			t('halqa.shell.all'),
			t('shell.list_following')
		]);
		await expect(tabs.getByRole('link', { name: t('halqa.shell.all') })).toHaveAttribute(
			'aria-current',
			'page'
		);
		// (rows may be titled anything, and the bell says "N unread": only the navigation's own
		// lists are looked at)
		for (const nav of [page.getByTestId('halqa-column-header'), halqaRail(page)])
			await expect(nav.getByRole('link', { name: /^(unread|unanswered)\b/i })).toHaveCount(0);
		await expect(page.getByTestId('halqa-compose')).toHaveAttribute('href', '/new');

		// a row names who wrote last and what (their own words, not the lines they quote), and
		// counts today's replies
		const r1 = row(page, talked.title);
		await expect(r1).toContainText(`${USERS.dave.displayname}:`);
		await expect(r1).toContainText(`The last word ${RUN}.`);
		await expect(r1).not.toContainText('First words.');
		await expect(r1.locator('[data-badge="today"]')).toHaveText(
			t('halqa.lists.today_count', { count: 2, n: 2 })
		);
		// a thread without replies shows its opening post, and to a member who hasn't opened it, New
		const r2 = row(page, quiet.title);
		await expect(r2).toContainText(`${quiet.title}: the opening post.`);
		await expect(r2.locator('[data-badge="fresh"]')).toHaveText(t('halqa.lists.fresh'));
		// nothing open yet: the chat pane says so
		await expect(page.getByTestId('halqa-chat-empty')).toBeVisible();

		// search goes to the search page with the words
		const search = column(page).getByRole('searchbox', { name: t('halqa.shell.search') });
		await search.fill(`Quiet ${RUN}`);
		await search.press('Enter');
		await expect(page).toHaveURL(new RegExp(`/search\\?q=Quiet`));
		// the results are conversation rows too, on a page of one pane
		await expect(row(page, quiet.title)).toBeVisible();
		await expect(column(page)).toHaveCount(0);

		// a visitor: no Following tab, and a plain 0 on the thread without replies
		const guest = await visitor(browser, { viewport: WIDE });
		await guest.goto('/');
		await expect(guest.getByTestId('halqa-list-column')).toBeVisible();
		await expect(
			guest.getByRole('link', { name: t('shell.list_following'), exact: true })
		).toHaveCount(0);
		await expect(row(guest, quiet.title).locator('[data-badge="count"]')).toContainText('0');
	});

	test('a thread opens beside the list; the docked composer posts a message', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, { title: `Chat ${RUN}`, category: TALK.key });
		const [hello] = await seedReplies(dave, thread, [
			'Hello from Dave.',
			'And again, a moment later.'
		]);
		await seedReaction(dave, USERS.dave, thread, 'like', hello);
		const page = await signedIn(browser, USERS.carol, { viewport: WIDE });
		await page.goto('/');
		await row(page, thread.title).getByRole('link').click();
		await expect(page).toHaveURL(thread.url);

		// the list stays beside the chat, its row for the thread marked
		await expect(column(page)).toBeVisible();
		await expect(row(page, thread.title).getByRole('link')).toHaveAttribute('aria-current', 'page');
		await expect(page.getByTestId('halqa-chat-empty')).toHaveCount(0);
		// the chat: the title, the opening post, the two messages run together under one name
		await expect(chat(page).getByRole('heading', { level: 1 })).toHaveText(thread.title);
		await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
		await expect(page.getByTestId('first-post')).toContainText(
			`${thread.title}: the opening post.`
		);
		const messages = page.getByTestId('reply-card');
		await expect(messages).toHaveCount(2);
		await expect(messages.nth(0).getByRole('link', { name: USERS.dave.displayname })).toBeVisible();
		await expect(messages.nth(1).getByRole('link', { name: USERS.dave.displayname })).toHaveCount(
			0
		);
		// no back button: the list is right there
		await expect(page.getByTestId('halqa-back')).toHaveCount(0);
		// a message's reactions show as chips; its tools (the reaction buttons, Reply, Quote…) only
		// while it is hovered or focused
		const first = messages.nth(0);
		await expect(first.getByTestId('halqa-reactions')).toContainText('1');
		const tools = first.getByTestId('halqa-tools');
		await expect(tools).toHaveCSS('opacity', '0');
		await first.getByTestId('halqa-bubble').hover();
		await expect(tools).toHaveCSS('opacity', '1');
		await expect(tools.getByRole('button', { name: t('post.reply'), exact: true })).toBeVisible();

		// the composer is docked at the bottom of the screen
		const dock = page.getByTestId('halqa-composer');
		await expect(dock).toHaveCSS('position', 'sticky');
		const text = `Carol joins in (${RUN}).`;
		await composer(page)
			.getByRole('button', { name: t('post.reply_placeholder') })
			.click();
		await composer(page)
			.getByRole('textbox', { name: t('post.reply_label'), exact: true })
			.fill(text);
		await composer(page)
			.getByRole('button', { name: t('post.reply_submit'), exact: true })
			.click();
		const mine = page.locator('[data-testid="reply-card"][data-mine]');
		await expect(mine).toHaveCount(1);
		await expect(mine).toContainText(text);
		await expect(messages).toHaveCount(3);

		// the keyboard alone reaches my message's tools: focused (as j/k does), Tab goes into them
		// (just posted, under the pointer and landed on: away from it, its tools fade out)
		await page.locator('body').click({ position: { x: 5, y: 5 } });
		const myTools = mine.getByTestId('halqa-tools');
		await expect(myTools).toHaveCSS('opacity', '0');
		await mine.focus();
		await page.keyboard.press('Tab');
		await expect(myTools.locator(':focus')).toHaveCount(1);
		await expect(myTools).toHaveCSS('opacity', '1');
		// editing it: the form takes the message's width, in the flow
		await myTools.getByRole('button', { name: t('post.more_actions') }).click();
		await page.getByRole('menuitem', { name: t('common.edit') }).click();
		const form = mine.locator('form');
		await expect(form).toBeVisible();
		expect((await form.boundingBox())!.width).toBeGreaterThan(400);
		await form.getByRole('button', { name: t('common.cancel'), exact: true }).click();
		await expect(form).toHaveCount(0);

		// Escape: back to the list the thread came from, its row marked
		await page.locator('body').click({ position: { x: 5, y: 5 } });
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL('/');
		await expect(page.getByTestId('halqa-chat-empty')).toBeVisible();
	});

	test('the keys: j/k and o on the list, j/k between messages and Esc in the chat', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const older = await seedThread(dave, { title: `Keys older ${RUN}`, category: TALK.key });
		const newer = await seedThread(dave, {
			title: `Keys newer ${RUN}`,
			category: TALK.key,
			replies: ['one', 'two']
		});
		const page = await signedIn(browser, USERS.carol, { viewport: WIDE });
		await page.goto(`/c/${TALK.key}`);
		await expect(row(page, newer.title)).toBeVisible();
		await expect(row(page, older.title)).toBeVisible();
		await page.keyboard.press('j');
		await expect(row(page, newer.title)).toHaveAttribute('aria-current', 'true');
		await page.keyboard.press('j');
		await expect(row(page, older.title)).toHaveAttribute('aria-current', 'true');
		await page.keyboard.press('k');
		await expect(row(page, newer.title)).toHaveAttribute('aria-current', 'true');
		await page.keyboard.press('o');
		await expect(page).toHaveURL(newer.url);
		await expect(page.getByTestId('first-post')).toContainText(newer.title);
		// in the chat, with no post focused, j and k step to the next and previous thread of the
		// list beside it, which marks the open one
		await page.keyboard.press('j');
		await expect(page).toHaveURL(older.url);
		await expect(page.getByTestId('first-post')).toContainText(older.title);
		await expect(row(page, older.title).getByRole('link')).toHaveAttribute('aria-current', 'page');
		await page.keyboard.press('k');
		await expect(page).toHaveURL(newer.url);
		await expect(page.getByTestId('first-post')).toContainText(newer.title);
		// with a post focused, j moves through the posts: the opening post, then the messages
		await page.getByTestId('first-post').click();
		await expect(page.getByTestId('first-post')).toBeFocused();
		await page.keyboard.press('j');
		await expect(page.getByTestId('reply-card').first()).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(`/c/${TALK.key}`);
		await expect(row(page, newer.title)).toHaveAttribute('aria-current', 'true');
	});

	test('a solved question: the pinned strip leads to the accepted answer, marked in place', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		const q = await seedThread(dave, {
			title: `Question ${RUN}`,
			category: TALK.key,
			postType: 'question',
			body: `How do I keep Arabic text joined in a PDF? ${'Some context. '.repeat(30)}`
		});
		const [answer] = await seedReplies(carol, q, [`Shape it first, then lay it out (${RUN}).`]);
		await seedReplies(
			dave,
			q,
			Array.from({ length: 14 }, (_, i) => `Follow-up ${i + 1}: ${'more words '.repeat(12)}`)
		);
		await accept(q, answer);
		const page = await signedIn(browser, USERS.dave, { viewport: WIDE });
		await page.goto(q.url);
		await expect(page.getByTestId('reply-card')).toHaveCount(15);
		// the opening post is in view: no strip, and its Solved chip leads to the answer
		await page.getByTestId('first-post').scrollIntoViewIfNeeded();
		await expect(page.getByTestId('halqa-pinned')).toHaveCount(0);
		const chip = page
			.getByTestId('first-post')
			.getByRole('link', { name: new RegExp(t('halqa.thread.to_answer')) });
		await expect(chip).toContainText(t('front.solved'));
		await chip.click();
		await expect(page).toHaveURL(new RegExp(`#${answer}$`));
		await expect(page.locator(`[data-post="${answer}"]`)).toBeInViewport();
		await expect(page.locator(`[data-post="${answer}"]`)).toBeFocused();
		await page.evaluate(() => window.scrollTo(0, 0));
		// read on: the strip names the question and leads back up, and to the answer
		await page.getByTestId('reply-card').last().scrollIntoViewIfNeeded();
		const pinned = page.getByTestId('halqa-pinned');
		await expect(pinned).toContainText(t('halqa.thread.asked', { name: USERS.dave.displayname }));
		await pinned.getByRole('link', { name: new RegExp(t('front.solved')) }).click();
		await expect(page).toHaveURL(new RegExp(`#${answer}$`));
		const accepted = page.locator(`[data-post="${answer}"]`);
		await expect(accepted.getByTestId('halqa-accepted')).toHaveText(t('front.accepted_answer'));
		await expect(accepted).toBeInViewport();
		await page.getByTestId('reply-card').last().scrollIntoViewIfNeeded();
		await page.getByTestId('halqa-pinned').getByRole('button').click();
		await expect(page.getByTestId('first-post')).toBeFocused();

		// a message just under the sticky header: Tab into its tools, and the focused one is on top
		const under = page.getByTestId('reply-card').nth(6);
		const headerBottom = await page.evaluate(
			() =>
				document.querySelector('[data-testid="halqa-chat"] header')!.getBoundingClientRect().bottom
		);
		await under.evaluate(
			(el, hb) => window.scrollBy(0, el.getBoundingClientRect().top - hb - 4),
			headerBottom
		);
		await page.mouse.move(5, 5);
		await under.focus();
		await page.keyboard.press('Tab');
		await expect(under.getByTestId('halqa-tools').locator(':focus')).toHaveCount(1);
		const onTop = await page.evaluate(() => {
			const b = document.activeElement as HTMLElement;
			const r = b.getBoundingClientRect();
			const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { hit: !!hit && b.contains(hit), y: r.top };
		});
		expect(onTop.hit, `the focused tool (at ${onTop.y}px) is under something`).toBe(true);
	});

	test("the rail's Categories menu: the other lists and the category tree", async ({ browser }) => {
		const dave = await apiToken(USERS.dave);
		const inSub = await seedThread(dave, { title: `In the sub ${RUN}`, category: SUB.key });
		const page = await signedIn(browser, USERS.carol, { viewport: WIDE });
		await page.goto('/');
		await page.getByTestId('halqa-rail-categories').click();
		const menu = page.getByTestId('halqa-categories');
		await expect(menu.getByRole('menuitem', { name: t('shell.list_top') })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: t('shell.list_saved') })).toBeVisible();
		await expect(menu.getByRole('menuitem', { name: TALK.name })).toBeVisible();
		await menu.getByRole('menuitem', { name: SUB.name }).click();
		await expect(page).toHaveURL(`/c/${SUB.key}`);
		// the category's page in the list column: its name, and New thread in it
		await expect(column(page).getByRole('heading', { level: 1 })).toHaveText(SUB.name);
		await expect(page.getByTestId('halqa-compose')).toHaveAttribute(
			'href',
			`/new?category=${SUB.key}`
		);
		await expect(row(page, inSub.title)).toBeVisible();
		// the parent's page lists its sub-category as a chip
		await page.goto(`/c/${TALK.key}`);
		await expect(
			column(page)
				.getByRole('navigation', { name: t('halqa.lists.subcategories') })
				.getByRole('link', { name: SUB.name })
		).toBeVisible();
	});

	test('a phone: the list, then the chat alone with its back button; a tap shows the tools; the composer posts', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, {
			title: `Phone ${RUN}`,
			category: TALK.key,
			replies: ['A reply on a small screen.']
		});
		// a touch phone: no hover
		await publicRoom();
		const context = await browser.newContext({
			baseURL: APP_URL,
			viewport: PHONE,
			hasTouch: true,
			isMobile: true
		});
		await pointAtE2eDmart(context);
		const page = await context.newPage();
		page.on('pageerror', (e) => crashes.push(`phone: ${e.message}`));
		opened.phone = page;
		await loginViaUi(page, USERS.carol);
		await page.goto('/');
		await expect(row(page, thread.title)).toBeVisible();
		await expect(page.getByTestId('halqa-chat-empty')).toHaveCount(0);
		// the rail is a bar along the bottom
		const bar = await halqaRail(page).boundingBox();
		expect(bar!.y + bar!.height).toBeGreaterThan(PHONE.height - 2);
		await noSidewaysScroll(page, 'the list');

		await row(page, thread.title).getByRole('link').tap();
		await expect(page).toHaveURL(thread.url);
		await expect(column(page)).toHaveCount(0);
		await expect(halqaRail(page)).toBeHidden();
		const message = page.getByTestId('reply-card');
		await expect(message).toHaveCount(1);
		await noSidewaysScroll(page, 'the chat');
		// on a touch screen a message's tools sit under it, shown, with targets of 44px
		const tools = message.getByTestId('halqa-tools');
		await expect(tools).toHaveCSS('position', 'static');
		await expect(tools).toHaveCSS('opacity', '1');
		const reply = tools.getByRole('button', { name: t('post.reply'), exact: true });
		expect((await reply.boundingBox())!.height).toBeGreaterThanOrEqual(44);

		// the composer opens at the bottom, its button on the screen, under the header
		await composer(page)
			.getByRole('button', { name: t('post.reply_placeholder') })
			.tap();
		const text = `Carol on her phone (${RUN}).`;
		await composer(page)
			.getByRole('textbox', { name: t('post.reply_label'), exact: true })
			.fill(text);
		const send = composer(page).getByRole('button', { name: t('post.reply_submit'), exact: true });
		await expect(send).toBeInViewport();
		const header = await chat(page).locator('header').first().boundingBox();
		const dock = await page.getByTestId('halqa-composer').boundingBox();
		expect(dock!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
		await send.tap();
		await expect(page.locator('[data-testid="reply-card"][data-mine]')).toContainText(text);

		await page.getByTestId('halqa-back').tap();
		await expect(page).toHaveURL('/');
		await expect(row(page, thread.title)).toBeVisible();
		await expect(halqaRail(page)).toBeVisible();
	});

	test('a return visit: it opens at the first new reply under the header, the side conversation opens, and reading clears "N new"', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		const texts = [1, 2, 3, 4, 5, 6, 7, 8].map(
			(n) => `Visit ${n} of 8 ${RUN}. ${'words '.repeat(30)}`
		);
		const thread = await seedThread(dave, { title: `Visited ${RUN}`, category: TALK.key });
		const names = await seedReplies(dave, thread, texts);
		await seedSideReplies(dave, thread, names[5], ['A side note.', 'Another side note.']);
		await seedReadRecord(carol, USERS.carol, thread, 2);
		const page = await signedIn(browser, USERS.carol, { viewport: WIDE });
		await page.goto('/');
		await expect(row(page, thread.title).locator('[data-badge="new"]')).toBeVisible();
		await row(page, thread.title).getByRole('link').click();
		await expect(page).toHaveURL(thread.url);

		// the divider above the first reply the record didn't cover, which is in view under the
		// header
		const divider = page.getByTestId('halqa-new-divider');
		await expect(divider).toHaveText(t('halqa.thread.new_divider'));
		const firstNew = page.getByTestId('reply-card').filter({ hasText: texts[2].slice(0, 20) });
		await expect(firstNew).toBeInViewport();
		const header = await chat(page).locator('header').first().boundingBox();
		const landed = await firstNew.boundingBox();
		expect(landed!.y).toBeGreaterThanOrEqual(header!.y + header!.height - 1);

		// the side conversation's line opens it in place
		const line = page.getByTestId('side-line');
		await line.scrollIntoViewIfNeeded();
		await line.click();
		await expect(chat(page).getByText('Another side note.')).toBeVisible();

		// read to the end, then leave: everything is marked read, and the row has nothing new
		await page.getByTestId('reply-card').last().scrollIntoViewIfNeeded();
		await chat(page).getByText('Another side note.').scrollIntoViewIfNeeded();
		await page.waitForTimeout(1500);
		await page.keyboard.press('End');
		await page.waitForTimeout(1500);
		await page.locator('body').click({ position: { x: 5, y: 5 } });
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL('/');
		await expect.poll(() => readSeen(carol, USERS.carol, thread)).toBe(10);
		await expect(row(page, thread.title).locator('[data-badge="new"]')).toHaveCount(0);
	});

	test('Arabic, right to left: the rail at the right, the words in Arabic, on a phone too', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, {
			title: `عربي ${RUN}`,
			category: TALK.key,
			replies: ['رد أول.']
		});
		const page = await signedIn(browser, USERS.carol, { viewport: WIDE, locale: 'ar' });
		await page.goto('/');
		await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
		const railBox = await halqaRail(page).boundingBox();
		const listBox = await column(page).boundingBox();
		expect(railBox!.x).toBeGreaterThan(listBox!.x);
		await expect(
			column(page).getByRole('link', { name: t('halqa.shell.all', {}, 'ar'), exact: true })
		).toHaveAttribute('aria-current', 'page');
		await row(page, thread.title).getByRole('link').click();
		await expect(chat(page).getByRole('heading', { level: 1 })).toHaveText(thread.title);
		const chatBox = await chat(page).boundingBox();
		expect(chatBox!.x).toBeLessThan(listBox!.x);
		// a phone, in Arabic
		await page.setViewportSize(PHONE);
		await expect(page.getByTestId('halqa-back')).toBeVisible();
		await noSidewaysScroll(page, 'the Arabic chat on a phone');
	});

	test('the page links, an event on its row and in its chat, and a video card in a message', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const start = Date.now() + 3 * 86_400_000;
		const title = `Supper club ${RUN}`;
		const [rec] = await apiCreate(dave, [
			content(`c/pub/${TALK.key}`, 'auto', 'thread_discussion', {
				title,
				body: 'Bring bread.',
				tags: [],
				deleted: false,
				accepted_reply: null,
				poll: null,
				fields: {},
				event: { start, tz: 'UTC', location: 'Hall A', until: start + 3_600_000 }
			})
		]);
		const thread: SeededThread = {
			shortname: rec.shortname,
			key: rec.uuid!.replace(/-/g, '').toLowerCase(),
			subpath: `c/pub/${TALK.key}`,
			url: `/t/${TALK.key}/${rec.shortname}`,
			title
		};
		await seedReplies(dave, thread, ['https://www.youtube.com/watch?v=dQw4w9WgXcQ']);
		const page = await signedIn(browser, USERS.carol, { viewport: WIDE });
		await page.goto('/');

		// the rail links Members and Events (nav.ts), each marked on its own page, one pane there
		const members = halqaRail(page).getByTestId('nav-members');
		const events = halqaRail(page).getByTestId('nav-events');
		await expect(members).toHaveAccessibleName(t('members.nav'));
		await expect(events).toHaveAccessibleName(t('events.nav'));
		await events.click();
		await expect(page).toHaveURL('/events');
		await expect(events).toHaveAttribute('aria-current', 'page');
		await expect(column(page)).toHaveCount(0);
		await expect(page.getByTestId('event-row').filter({ hasText: title })).toBeVisible();
		await members.click();
		await expect(page).toHaveURL('/members');
		await expect(members).toHaveAttribute('aria-current', 'page');
		await expect(page.getByRole('heading', { level: 1, name: t('members.title') })).toBeVisible();

		// the event's date on its row, and its card on the opening post in the chat
		await page.goto('/');
		await expect(row(page, title).getByTestId('event-badge')).toBeVisible();
		await row(page, title).getByRole('link').click();
		await expect(page.getByTestId('first-post').getByTestId('event-card')).toBeVisible();
		await expect(page.getByTestId('event-location')).toHaveText('Hall A');

		// a lone YouTube link: the click-to-play card, as wide as its bubble allows
		const message = page.getByTestId('reply-card').first();
		const video = message.locator('[data-video-embed]');
		await expect(video.locator('[data-video-play]')).toBeVisible();
		const bubble = (await message.getByTestId('halqa-bubble').boundingBox())!;
		const card = (await video.boundingBox())!;
		expect(card.width).toBeGreaterThan(300);
		expect(card.x).toBeGreaterThanOrEqual(bubble.x);
		expect(card.x + card.width).toBeLessThanOrEqual(bubble.x + bubble.width + 0.5);

		// on a phone the page links sit in the Categories menu (the bar has no room for them)
		await page.setViewportSize(PHONE);
		await page.goto('/');
		await expect(page.getByTestId('nav-events')).toHaveCount(0);
		await page.getByTestId('halqa-rail-categories').click();
		const menu = page.getByTestId('halqa-categories');
		await expect(menu.getByTestId('nav-members')).toBeVisible();
		await menu.getByTestId('nav-events').click();
		await expect(page).toHaveURL('/events');
		await expect(page.getByTestId('halqa-rail-categories')).toHaveClass(/bg-accent/);
	});

	test('the announcement bar: the columns start under it, fill the rest of the window and go back up without it', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, {
			title: `Under the bar ${RUN}`,
			category: TALK.key,
			replies: Array.from({ length: 12 }, (_, i) => `Line ${i + 1}. ${'word '.repeat(40)}`)
		});
		const text = `Halqa notice ${RUN}`;
		await setAnnouncement({ on: true, text, tone: 'info', audience: 'everyone' });
		try {
			const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
			await page.goto('/');
			const bar = page.getByTestId('announcement-bar');
			await expect(bar).toContainText(text);
			const barBox = (await bar.boundingBox())!;
			expect(barBox.y).toBe(0);
			const under = barBox.y + barBox.height;
			for (const [what, el] of [
				['rail', halqaRail(page)],
				['list column', column(page)],
				['empty chat', page.getByTestId('halqa-chat-empty')]
			] as const) {
				const box = (await el.boundingBox())!;
				expect(Math.abs(box.y - under), `${what} starts under the bar`).toBeLessThanOrEqual(1);
				expect(
					Math.abs(box.y + box.height - 800),
					`${what} ends at the window's bottom`
				).toBeLessThanOrEqual(1);
			}
			// the list page doesn't scroll: no second scrollbar beside the list column's own
			expect(
				await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
			).toBeLessThanOrEqual(1);

			// a thread: its header under the bar; scrolled, the bar leaves and the columns go up
			await row(page, thread.title).getByRole('link').click();
			await expect(page.getByTestId('first-post')).toBeVisible();
			await page.evaluate(() => window.scrollTo(0, 0));
			const header = chat(page).locator('header').first();
			expect((await header.boundingBox())!.y).toBeGreaterThanOrEqual(under - 1);
			await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			await expect
				.poll(async () => (await halqaRail(page).boundingBox())!.y)
				.toBeLessThanOrEqual(1);
			await expect.poll(async () => (await column(page).boundingBox())!.y).toBeLessThanOrEqual(1);
			expect((await header.boundingBox())!.y).toBeLessThanOrEqual(1);

			// dismissed: the columns take the whole height again
			await page.goto('/');
			await bar.getByRole('button', { name: t('announcement.dismiss') }).click();
			await expect(bar).toHaveCount(0);
			for (const el of [halqaRail(page), column(page)]) {
				const box = (await el.boundingBox())!;
				expect(box.y).toBeLessThanOrEqual(1);
				expect(Math.abs(box.height - 800)).toBeLessThanOrEqual(1);
			}

			// a phone: the list under the bar, the bottom bar at the window's bottom; the chat's
			// header under the bar
			const phone = await signedIn(browser, USERS.dave, { viewport: { width: 390, height: 844 } });
			await phone.goto('/');
			const pbar = phone.getByTestId('announcement-bar');
			await expect(pbar).toBeVisible();
			const pUnder = (await pbar.boundingBox())!.height;
			const head = (await phone.getByTestId('halqa-column-header').boundingBox())!;
			expect(head.y).toBeGreaterThanOrEqual(pUnder - 1);
			const bottomBar = (await halqaRail(phone).boundingBox())!;
			expect(Math.abs(bottomBar.y + bottomBar.height - 844)).toBeLessThanOrEqual(1);
			await row(phone, thread.title).getByRole('link').click();
			await expect(phone.getByTestId('first-post')).toBeVisible();
			await phone.evaluate(() => window.scrollTo(0, 0));
			expect((await chat(phone).locator('header').first().boundingBox())!.y).toBeGreaterThanOrEqual(
				pUnder - 1
			);
			await noSidewaysScroll(phone, 'the chat under the bar');
		} finally {
			await setAnnouncement({ on: false, text, tone: 'info', audience: 'everyone' });
		}
	});
});

/* ------------------------------------------------------------------ a category's own layout */

test.describe('a Default forum with one Halqa category', () => {
	test.beforeAll(async () => {
		await setForumLayout(admin, 'default');
		await setCategoryLayout(admin, OVER.key, 'halqa');
	});
	test.afterAll(async () => {
		await setCategoryLayout(admin, OVER.key, null);
	});

	test("Halqa's rows and chat inside Default's shell: its own heading, the composer in the page", async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, {
			title: `Inside ${RUN}`,
			category: OVER.key,
			replies: ['A reply inside.']
		});
		const page = await signedIn(browser, USERS.carol, { viewport: WIDE });
		await page.goto(`/c/${OVER.key}`);
		await expect(page.getByTestId('halqa-conversations')).toBeVisible();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(OVER.name);
		await expect(
			page.getByRole('link', { name: t('listpages.new_thread'), exact: true })
		).toHaveAttribute('href', `/new?category=${OVER.key}`);
		await expect(rail(page)).toBeVisible();
		await expect(halqaRail(page)).toHaveCount(0);

		await row(page, thread.title).getByRole('link').click();
		await expect(chat(page).getByRole('heading', { level: 1 })).toHaveText(thread.title);
		await expect(page.getByTestId('halqa-composer')).toHaveCSS('position', 'static');
		await expect(page.getByTestId('halqa-back')).toBeVisible();
		await expect(page.getByTestId('notification-bell')).toHaveCount(1);
	});
});

/* ------------------------------------------------------------------ Default untouched */

test.describe('Default loads no Halqa code', () => {
	/** Halqa's three entry chunks and every chunk only they reach, from the build's Vite manifest. */
	function halqaChunks(): { entries: string[]; only: string[] } {
		type Chunk = { file: string; imports?: string[]; isEntry?: boolean; isDynamicEntry?: boolean };
		const manifest = JSON.parse(
			readFileSync(resolve('.svelte-kit/output/client/.vite/manifest.json'), 'utf8')
		) as Record<string, Chunk>;
		const keys = ['shell', 'list', 'thread'].map((n) => `src/lib/layouts/halqa/halqa-${n}.ts`);
		for (const k of keys) expect(manifest[k], `${k} in the manifest`).toBeTruthy();
		const reach = (roots: string[]) => {
			const seen = new Set<string>();
			const todo = [...roots];
			while (todo.length) {
				const k = todo.pop()!;
				if (seen.has(k)) continue;
				seen.add(k);
				todo.push(...(manifest[k]?.imports ?? []));
			}
			return seen;
		};
		const others = Object.keys(manifest).filter(
			(k) => (manifest[k].isEntry || manifest[k].isDynamicEntry) && !keys.includes(k)
		);
		const shared = reach(others);
		const file = (k: string) => manifest[k].file.split('/').pop()!;
		return {
			entries: keys.map(file),
			only: [...reach(keys)].filter((k) => !shared.has(k)).map(file)
		};
	}

	test('a Halqa forum requests them, and Default loads none on its home, a category and a thread', async ({
		browser
	}) => {
		const { entries, only } = halqaChunks();
		expect(only).toEqual(expect.arrayContaining(entries));
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, {
			title: `No code ${RUN}`,
			category: TALK.key,
			replies: ['one']
		});
		const requested = (page: Page) => {
			const seen: string[] = [];
			page.on('request', (r) => {
				const file = new URL(r.url()).pathname.split('/').pop()!;
				if (only.includes(file)) seen.push(file);
			});
			return seen;
		};
		const visit = async (page: Page) => {
			await page.goto('/');
			await expect(page.getByTestId('thread-row').first()).toBeVisible();
			await page.goto(`/c/${TALK.key}`);
			await expect(row(page, thread.title)).toBeVisible();
			await page.goto(thread.url);
			await expect(page.getByTestId('first-post')).toBeVisible();
		};

		await setForumLayout(admin, 'default');
		const plain = await visitor(browser, { viewport: WIDE });
		const plainSeen = requested(plain);
		await visit(plain);
		expect(plainSeen, 'Default requested Halqa code').toEqual([]);

		await setForumLayout(admin, 'halqa');
		try {
			const halqa = await openPage(browser, 'halqa-visitor', { viewport: WIDE });
			const halqaSeen = requested(halqa);
			await visit(halqa);
			expect(halqaSeen).toEqual(expect.arrayContaining(entries));
		} finally {
			await setForumLayout(admin, 'default');
		}
	});
});
