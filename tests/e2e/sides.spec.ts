// Side conversations, end to end: the closed line under a reply, opening and hiding its
// conversation, the side reply box, Reply on a reply and on a side reply, "N new" on a line and
// Unread, passing a closed line, notification and anchor links into a conversation (a long one
// too), deleted parents, and the Arabic layout. The components have no unit tests: this spec is
// their coverage. Carol and Dave are registered once (beforeAll); every test seeds its own
// thread, so they pass in any order.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Browser, Locator, Page } from '@playwright/test';
import {
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	loginViaUi,
	markdownOf,
	newAppPage,
	pageToken,
	readSeen,
	seedReadRecord,
	seedReplies,
	seedSideReplies,
	seedThread,
	t,
	test,
	tPattern,
	USERS,
	type AppContextOptions,
	type User
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

type Locale = 'en' | 'ar';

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

/** A page signed in as `user` (password form). */
async function signedIn(
	browser: Browser,
	user: User,
	opts: AppContextOptions = {},
	name = user.username
) {
	const page = await openPage(browser, name, opts);
	await loginViaUi(page, user, opts.locale);
	return page;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The closed line of a conversation of `count` side replies: a button whose name starts with its
 * `thread.side_count` text ("2 replies · Carol E2E and Dave E2E · last active …").
 */
function sideLine(scope: Page | Locator, count: number, l: Locale = 'en') {
	const head = escape(t('thread.side_count', { count, n: count }, l));
	return scope.getByRole('button', { name: new RegExp(`^${head}(?![\\p{L}\\p{N}])`, 'u') });
}

/** Any reply card (main list or a conversation) holding `text`. */
const card = (page: Page, text: string) => page.getByTestId('reply-card').filter({ hasText: text });
/** The main list's items (a reply, its closed line and its conversation). */
const mainItems = (page: Page) =>
	page.locator('section[aria-labelledby="replies-heading"] > ol > li');
/** The main list's own reply cards (not the side replies inside a conversation). */
const mainCards = (page: Page) =>
	page.locator('section[aria-labelledby="replies-heading"] > ol > li > [data-testid="reply-card"]');
/** The main-list item of the reply holding `text` (texts are unique within a thread). */
const item = (page: Page, text: string) => mainItems(page).filter({ hasText: text });
const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const row = (page: Page, title: string) =>
	page
		.getByTestId('thread-row')
		.filter({ has: page.getByRole('link', { name: title, exact: true }) });

/** The side reply box of an open conversation (a region named like its textbox). */
const sideBox = (scope: Locator, l: Locale = 'en') =>
	scope.getByRole('textbox', { name: t('post.side_reply_label', {}, l), exact: true });

/** Opens the conversation's collapsed reply box, types `text` and posts it. */
async function postSideReply(conversation: Locator, text: string) {
	await conversation.getByRole('button', { name: t('post.side_reply_placeholder') }).click();
	const box = sideBox(conversation);
	await expect(box).toBeFocused();
	await box.fill(text);
	await conversation
		.getByRole('button', { name: t('post.side_reply_submit'), exact: true })
		.click();
}

/** Opens Latest (the home page) and waits for its list to load. */
async function openLatest(page: Page) {
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1, name: t('shell.list_latest') })).toBeVisible();
	await expect(page.getByLabel(t('lists.loading'))).toHaveCount(0);
}

/** `-1` when the element is mirrored (Tailwind's `-scale-x-100` sets the CSS `scale`). */
async function scaleX(locator: Locator): Promise<number> {
	return locator.evaluate((el) => {
		const css = getComputedStyle(el);
		return css.scale && css.scale !== 'none'
			? Number(css.scale.split(' ')[0])
			: new DOMMatrix(css.transform).a;
	});
}

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, USERS.carol);
	await ensureMember(browser, USERS.dave);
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

test('Carol opens a line and replies in it; Dave sees "1 new" on the line and the thread in Unread', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `Side line ${RUN}` });
	const [a] = await seedReplies(dave, thread, ['Main A: the router drops every evening.']);
	await seedSideReplies(dave, thread, a, ['Side one: only on the 5 GHz band.']);
	await seedReplies(dave, thread, ['Main B: a firmware update fixed it for me.']);
	// Dave has read all three
	await seedReadRecord(dave, USERS.dave, thread, 3);

	const carol = await signedIn(browser, USERS.carol);
	await carol.goto(thread.url);
	const line = sideLine(carol, 1);
	await expect(line).toBeVisible();
	await expect(line).toHaveAttribute('aria-expanded', 'false');
	await expect(line).toContainText(USERS.dave.displayname);
	await expect(line).toContainText(t('thread.side_last_active', { when: '' }).trim());
	await expect(line).not.toContainText(t('lists.new_replies', { count: 1, n: 1 }));
	// closed: the side reply is not in the page, the main list shows A and B
	await expect(carol.getByTestId('side-conversation')).toHaveCount(0);
	await expect(card(carol, 'Side one')).toHaveCount(0);
	await expect(mainCards(carol)).toHaveCount(2);
	await expect(carol.locator('#replies-heading')).toHaveText(
		t('front.replies_count', { count: 3, n: 3 })
	);

	await line.click();
	await expect(line).toHaveAttribute('aria-expanded', 'true');
	const conversation = carol.getByRole('region', {
		name: t('thread.side_region', { name: USERS.dave.displayname })
	});
	await expect(conversation).toBeVisible();
	await expect(line).toHaveAttribute('aria-controls', (await conversation.getAttribute('id'))!);
	await expect(conversation.getByTestId('reply-card')).toHaveCount(1);
	await expect(card(carol, 'Side one')).toBeVisible();
	// the reply box, then Hide replies, end the conversation
	const tail = await conversation.evaluate((el) =>
		[...el.children].slice(-2).map((c) => c.getAttribute('aria-label') ?? c.textContent?.trim())
	);
	expect(tail).toEqual([t('post.side_reply_label'), t('thread.side_hide')]);

	const text = `Carol: does it happen on cable too? (${RUN})`;
	await postSideReply(conversation, text);
	await expect(toast(carol, t('post.reply_posted'))).toBeVisible();
	const mine = conversation.getByTestId('reply-card').filter({ hasText: text });
	await expect(mine).toBeVisible();
	await expect(mine).toBeFocused();
	await expect(sideLine(carol, 2)).toBeVisible();
	await expect(sideLine(carol, 2)).toContainText(USERS.carol.displayname);
	await expect(mainCards(carol)).toHaveCount(2);
	await expect(carol.locator('#replies-heading')).toHaveText(
		t('front.replies_count', { count: 4, n: 4 })
	);

	// Dave: the thread is in Unread with one new reply, and its line says "1 new"
	const davePage = await signedIn(browser, USERS.dave);
	await openLatest(davePage);
	const r = row(davePage, thread.title);
	await expect(r).toBeVisible();
	await expect(r).toContainText(t('lists.new_replies', { count: 1, n: 1 }));
	await r.getByRole('link', { name: thread.title, exact: true }).click();
	await davePage.waitForURL((u) => u.pathname === thread.url);
	const daveLine = sideLine(davePage, 2);
	await expect(daveLine).toContainText(t('lists.new_replies', { count: 1, n: 1 }));
	// the new reply is the first he hasn't seen: the thread opens in its conversation, at it
	await expect(daveLine).toHaveAttribute('aria-expanded', 'true');
	await expect(card(davePage, text)).toBeFocused();
	await expect(card(davePage, text)).toBeInViewport();
});

test('scrolling past a closed line takes the thread out of Unread (readSeen equals the reply count)', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `Side pass ${RUN}` });
	const [a] = await seedReplies(dave, thread, ['Main A, read by scrolling.']);
	await seedSideReplies(dave, thread, a, ['A side reply Carol never opens.']);
	await seedReplies(dave, thread, ['Main B, after the line.']);
	// Carol opened the thread before any reply
	await seedReadRecord(await apiToken(USERS.carol), USERS.carol, thread, 0);

	const page = await signedIn(browser, USERS.carol);
	await openLatest(page);
	await expect(row(page, thread.title)).toContainText(t('lists.new_replies', { count: 3, n: 3 }));

	await page.goto(thread.url);
	const line = sideLine(page, 1);
	await expect(line).toBeInViewport();
	await expect(line).toHaveAttribute('aria-expanded', 'false');
	await expect(line).toContainText(t('lists.new_replies', { count: 1, n: 1 }));
	await expect(page.getByTestId('side-conversation')).toHaveCount(0);
	// a second on screen passes the line's side reply, like the replies around it
	const token = await pageToken(page);
	await expect.poll(() => readSeen(token, USERS.carol, thread), { timeout: 20_000 }).toBe(3);
	// still closed: passing it did not open it
	await expect(page.getByTestId('side-conversation')).toHaveCount(0);

	await openLatest(page);
	const r = row(page, thread.title);
	await expect(r).toBeVisible();
	await expect(r.getByText(t('lists.unread'), { exact: true })).toHaveCount(0);
	await expect(r).not.toContainText(t('lists.new_replies', { count: 3, n: 3 }));
});

test('Reply on a reply opens its conversation with the box focused; Reply on a side reply prefills "@e2e_dave "; Quote still fills the bottom box with "In reply to"', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `Side reply intent ${RUN}` });
	const [a] = await seedReplies(dave, thread, ['Main A, the host.']);
	const sideText = 'Dave on the side: try channel 6.';
	const [s] = await seedSideReplies(dave, thread, a, [sideText]);
	await seedReplies(dave, thread, ['Main B, a reply with no conversation.']);

	const page = await signedIn(browser, USERS.carol);
	await page.goto(thread.url);
	const line = sideLine(page, 1);
	await expect(line).toHaveAttribute('aria-expanded', 'false');

	// Reply on the top-level reply: its conversation opens, the box focused and empty
	await card(page, 'Main A, the host.')
		.getByRole('button', { name: t('post.reply') })
		.click();
	const conversation = item(page, 'Main A, the host.').getByTestId('side-conversation');
	await expect(conversation).toBeVisible();
	await expect(line).toHaveAttribute('aria-expanded', 'true');
	const box = sideBox(conversation);
	await expect(box).toBeFocused();
	await expect.poll(() => markdownOf(box)).toBe('');

	// Reply on the side reply: the same box, with an @mention of its author
	await card(page, sideText)
		.getByRole('button', { name: t('post.reply') })
		.click();
	await expect(box).toBeFocused();
	await expect.poll(() => markdownOf(box)).toBe(`@${USERS.dave.username} `);
	await expect(page.getByTestId('side-conversation')).toHaveCount(1);

	// Reply on a reply with no conversation yet opens an empty one under it
	await card(page, 'Main B, a reply')
		.getByRole('button', { name: t('post.reply') })
		.click();
	const empty = item(page, 'Main B, a reply').getByTestId('side-conversation');
	await expect(empty).toBeVisible();
	await expect(sideBox(empty)).toBeFocused();
	await expect(empty.getByTestId('reply-card')).toHaveCount(0);
	await expect(sideLine(item(page, 'Main B, a reply'), 1)).toHaveCount(0);
	// Hide replies hides it and gives the focus back to its reply (it has no line)
	await empty.getByRole('button', { name: t('thread.side_hide'), exact: true }).click();
	await expect(empty).toBeHidden();
	await expect(card(page, 'Main B, a reply')).toBeFocused();

	// Quote on the side reply: the bottom box, which posts to the main list with "In reply to"
	await card(page, sideText)
		.getByRole('button', { name: t('post.quote') })
		.click();
	const composer = page.getByRole('region', { name: t('post.reply_composer') });
	const bottom = composer.getByRole('textbox', { name: t('post.reply_label'), exact: true });
	await expect.poll(() => markdownOf(bottom)).toMatch(new RegExp(`^> ${escape(sideText)}`));
	const quoted = `Channel 6 did it, thanks (${RUN}).`;
	await bottom.press('End');
	await bottom.pressSequentially(`\n\n${quoted}`);
	await composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(toast(page, t('post.reply_posted'))).toBeVisible();
	const posted = mainCards(page).filter({ hasText: quoted });
	await expect(posted).toBeVisible();
	await expect(mainCards(page).last()).toContainText(quoted);
	const inReplyTo = posted.getByRole('link', {
		name: t('thread.quoting', { name: USERS.dave.displayname })
	});
	await expect(inReplyTo).toHaveAttribute('href', `#${s}`);
	await expect(sideLine(page, 1)).toBeVisible(); // the quote did not join the conversation

	// "In reply to" leads back into the conversation, to the side reply
	await inReplyTo.click();
	const sideCard = conversation.locator(`[data-testid="reply-card"][id="${s}"]`);
	await expect(sideCard).toBeFocused();
	await expect(sideCard).toBeInViewport();

	await box.fill(''); // leave no unsent draft behind
});

test('a side_reply notification opens the conversation and lands on the reply', async ({
	browser
}) => {
	const carolToken = await apiToken(USERS.carol);
	const daveToken = await apiToken(USERS.dave);
	const thread = await seedThread(carolToken, { title: `Side notice ${RUN}` });
	const [a] = await seedReplies(daveToken, thread, ['Dave starts a side topic here.']);
	await seedSideReplies(
		daveToken,
		thread,
		a,
		Array.from({ length: 8 }, (_, i) => `Dave adds point ${i + 1} on the side.`)
	);
	await seedReplies(carolToken, thread, ['Carol, back in the main thread.']);

	const carol = await signedIn(browser, USERS.carol);
	await carol.goto(thread.url);
	await card(carol, 'Dave starts a side topic')
		.getByRole('button', { name: t('post.reply') })
		.click();
	const conversation = carol.getByTestId('side-conversation');
	const text = `Carol answers Dave on the side (${RUN}).`;
	await expect(sideBox(conversation)).toBeFocused();
	await sideBox(conversation).fill(text);
	await conversation
		.getByRole('button', { name: t('post.side_reply_submit'), exact: true })
		.click();
	await expect(toast(carol, t('post.reply_posted'))).toBeVisible();
	await expect(sideLine(carol, 9)).toBeVisible();

	// Dave, the side topic's author, gets a side_reply notice naming Carol and her reply
	const dave = await signedIn(browser, USERS.dave);
	const notice = dave.getByRole('listitem').filter({ hasText: text });
	await expect(async () => {
		await dave.goto('/notifications');
		await expect(notice).toHaveCount(1, { timeout: 5_000 });
	}).toPass({ timeout: 30_000 });
	await expect(notice).toContainText(`${USERS.carol.displayname} ${t('engage.notif_side_reply')}`);

	await notice.getByRole('link').click();
	await dave.waitForURL((u) => u.pathname === thread.url);
	const hash = new URL(dave.url()).hash;
	expect(hash).toMatch(/^#\w+$/);
	const region = dave.getByTestId('side-conversation');
	await expect(region).toBeVisible();
	await expect(sideLine(dave, 9)).toHaveAttribute('aria-expanded', 'true');
	await expect(card(dave, text)).toHaveAttribute('id', hash.slice(1));
	await expect(card(dave, text)).toBeFocused();
	await expect(card(dave, text)).toBeInViewport();
	await expect(region.getByTestId('reply-card')).toHaveCount(9);
	await expect(dave.getByText(t('front.jump_missing'))).toHaveCount(0);
});

test('a link into a conversation leaves the replies above it unread; scrolling down over them reads them', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `Side link ${RUN}` });
	const long = (s: string) => `${s} ${'The router drops at nine every night. '.repeat(6)}`;
	await seedReplies(
		dave,
		thread,
		Array.from({ length: 6 }, (_, i) => long(`Above the link ${i + 1}.`))
	);
	const [host] = await seedReplies(dave, thread, ['The host of the linked conversation.']);
	const [linked] = await seedSideReplies(dave, thread, host, ['The linked side reply.']);
	await seedReplies(
		dave,
		thread,
		Array.from({ length: 6 }, (_, i) => long(`Below the link ${i + 1}.`))
	);
	// Carol opened the thread before any reply
	await seedReadRecord(await apiToken(USERS.carol), USERS.carol, thread, 0);

	const page = await signedIn(browser, USERS.carol);
	await page.goto(`${thread.url}#${linked}`);
	await expect(card(page, 'The linked side reply.')).toBeFocused();
	await expect(card(page, 'Above the link 1.')).not.toBeInViewport();
	// the page scrolled itself past the replies above: they are not passed, so nothing is
	// written (a second on screen, then the writer's 3 s delay)
	const token = await pageToken(page);
	await page.waitForTimeout(4_500);
	expect(await readSeen(token, USERS.carol, thread)).toBe(0);

	// back to the top, then down over everything: each reply goes through the top and is passed
	await page.keyboard.press('Home');
	await expect(card(page, 'Above the link 1.')).toBeInViewport();
	await page.mouse.move(640, 360);
	for (let i = 0; i < 40; i++) {
		await page.mouse.wheel(0, 200);
		await page.waitForTimeout(50);
	}
	await expect.poll(() => readSeen(token, USERS.carol, thread), { timeout: 20_000 }).toBe(14);
});

test('a thread opens at the first new reply inside a side conversation', async ({ browser }) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `Side opening ${RUN}` });
	const [a] = await seedReplies(dave, thread, ['Main A, seen.']);
	await seedSideReplies(dave, thread, a, ['Side one, seen.', 'Side two, new.']);
	await seedReplies(dave, thread, ['Main B, new.', 'Main C, new.']);
	// Carol has seen Main A and Side one
	await seedReadRecord(await apiToken(USERS.carol), USERS.carol, thread, 2);

	const page = await signedIn(browser, USERS.carol);
	await page.goto(thread.url);
	const conversation = page.getByTestId('side-conversation');
	await expect(conversation).toBeVisible();
	await expect(card(page, 'Side two, new.')).toBeFocused();
	await expect(card(page, 'Side two, new.')).toBeInViewport();
	const line = sideLine(page, 2);
	await expect(line).toHaveAttribute('aria-expanded', 'true');
	await expect(line).toContainText(t('lists.new_replies', { count: 1, n: 1 }));
	await expect(mainCards(page)).toHaveCount(3);
	await expect(conversation.getByTestId('reply-card')).toHaveCount(2);
	// its host is the anchor: nothing folds above it
	for (const count of [1, 2]) {
		const fold = tPattern('thread.show_earlier', ['n'], { count });
		await expect(page.getByRole('button', { name: fold })).toHaveCount(0);
	}

	// reading on passes everything; "N new" keeps the count the visit began with
	const token = await pageToken(page);
	await expect.poll(() => readSeen(token, USERS.carol, thread), { timeout: 20_000 }).toBe(5);
	await expect(line).toContainText(t('lists.new_replies', { count: 1, n: 1 }));

	// Hide replies hides the region and gives the focus back to the line
	await conversation.getByRole('button', { name: t('thread.side_hide'), exact: true }).click();
	await expect(conversation).toBeHidden();
	await expect(line).toHaveAttribute('aria-expanded', 'false');
	await expect(line).toBeFocused();
	await line.click();
	await expect(conversation).toBeVisible();
	await expect(line).toHaveAttribute('aria-expanded', 'true');
});

test('a link to the 25th reply of a long conversation whose host is past the first page lands on it', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, {
		title: `Side deep link ${RUN}`,
		replies: Array.from({ length: 52 }, (_, i) => `Main ${i + 1}.`)
	});
	const [host] = await seedReplies(dave, thread, ['Main host on page two.']);
	const sides = await seedSideReplies(
		dave,
		thread,
		host,
		Array.from({ length: 26 }, (_, i) => `Deep side ${i + 1}.`)
	);

	const page = await signedIn(browser, USERS.carol);
	await page.goto(`${thread.url}#${sides[24]}`);
	await expect(card(page, 'Deep side 25.')).toBeFocused();
	await expect(card(page, 'Deep side 25.')).toBeInViewport();
	await expect(page.getByText(t('front.jump_missing'))).toHaveCount(0);
	// the main list is on the host's page; the conversation on the reply's (its second)
	await expect(card(page, 'Main host on page two.')).toBeVisible();
	await expect(card(page, 'Main 1.')).toHaveCount(0);
	await expect(page.locator('#replies-heading')).toHaveText(
		t('front.replies_count', { count: 79, n: 79 })
	);
	const conversation = page.getByTestId('side-conversation');
	await expect(conversation.getByTestId('reply-card')).toHaveCount(6);
	await expect(sideLine(page, 26)).toHaveAttribute('aria-expanded', 'true');

	// the conversation's earlier page comes in on demand
	const earlier = conversation.getByRole('button', {
		name: t('thread.show_earlier', { count: 20, n: 20 })
	});
	await expect(earlier).toBeVisible();
	await earlier.click();
	await expect(conversation.getByTestId('reply-card')).toHaveCount(26);
	await expect(card(page, 'Deep side 1.')).toBeVisible();
});

test('a deleted parent keeps its conversation under "[deleted]"; the admin\'s hard delete returns its side replies to the main list', async ({
	browser,
	adminPage
}) => {
	const carolToken = await apiToken(USERS.carol);
	const daveToken = await apiToken(USERS.dave);
	const thread = await seedThread(daveToken, { title: `Side deleted parent ${RUN}` });
	const [a] = await seedReplies(carolToken, thread, ['Carol: a parent about to go.']);
	await seedSideReplies(daveToken, thread, a, ['Dave: first side reply.', 'Dave: second one.']);
	await seedReplies(daveToken, thread, ['Dave: Main B.']);
	// Carol's visit must write no read record before her reload: whether it lands is a race that decides the fold
	await seedReadRecord(carolToken, USERS.carol, thread, 4);

	// Carol deletes her reply: "[deleted]" stays, with its line and conversation
	const page = await signedIn(browser, USERS.carol);
	await page.goto(thread.url);
	const parent = card(page, 'Carol: a parent about to go.');
	await parent.getByRole('button', { name: t('post.more_actions') }).click();
	await page.getByRole('menuitem', { name: t('common.delete') }).click();
	await page
		.getByRole('dialog')
		.getByRole('button', { name: t('common.delete'), exact: true })
		.click();
	await expect(parent).toHaveCount(0);
	const host = mainCards(page).first();
	await expect(host).toContainText(t('front.deleted'));
	const line = sideLine(page, 2);
	await expect(line).toBeVisible();
	await expect(line).toContainText(USERS.dave.displayname);
	await expect(line).not.toContainText(USERS.carol.displayname);
	await line.click();
	const conversation = page.getByTestId('side-conversation');
	await expect(conversation.getByTestId('reply-card')).toHaveCount(2);
	await expect(card(page, 'Dave: second one.')).toBeVisible();

	// The admin hard-deletes it: its side replies rejoin the main list, in time order
	borrowed.admin = watch('admin', adminPage);
	await adminPage.goto(thread.url);
	const deleted = mainCards(adminPage).first();
	await expect(deleted).toContainText(t('front.deleted'));
	await expect(sideLine(adminPage, 2)).toBeVisible();
	await deleted.getByRole('button', { name: t('moderation.menu_reply') }).click();
	await adminPage.getByRole('menuitem', { name: t('moderation.delete_reply') }).click();
	await adminPage
		.getByRole('dialog')
		.getByRole('button', { name: t('moderation.delete_confirm'), exact: true })
		.click();
	await expect(toast(adminPage, t('moderation.deleted_done'))).toBeVisible();
	const order = ['Dave: first side reply.', 'Dave: second one.', 'Dave: Main B.'];
	for (const p of [adminPage, page]) {
		if (p === page) await page.reload();
		await expect(mainCards(p)).toHaveCount(3);
		for (const [i, text] of order.entries()) await expect(mainCards(p).nth(i)).toContainText(text);
		await expect(p.getByTestId('side-line')).toHaveCount(0);
		await expect(p.getByTestId('side-conversation')).toHaveCount(0);
		await expect(p.locator('#replies-heading')).toHaveText(
			t('front.replies_count', { count: 3, n: 3 })
		);
	}
});

test("in Arabic the conversation is indented from the right and the line's arrow mirrors", async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `محادثة جانبية ${RUN}` });
	const [a] = await seedReplies(dave, thread, ['الرد الرئيسي: انقطع الاتصال مساء أمس.']);
	await seedSideReplies(dave, thread, a, ['رد جانبي: جرّب إعادة تشغيل الموجّه.']);
	await seedSideReplies(await apiToken(USERS.carol), thread, a, ['وأنا أيضًا، منذ التحديث.']);

	const page = await signedIn(browser, USERS.carol, { locale: 'ar' });
	await page.goto(thread.url);
	await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
	const line = sideLine(page, 2, 'ar');
	await expect(line).toHaveAttribute('aria-expanded', 'false');
	await expect(line).toContainText(t('thread.side_last_active', { when: '' }, 'ar').trim());
	expect(await scaleX(line.locator('svg'))).toBe(-1);
	// the names read right to left, most recent first, though they are Latin
	const names = line.locator('bdi');
	await expect(names).toHaveText([USERS.carol.displayname, USERS.dave.displayname]);
	const [carolName, daveName] = [
		(await names.nth(0).boundingBox())!,
		(await names.nth(1).boundingBox())!
	];
	expect(daveName.x + daveName.width).toBeLessThan(carolName.x);

	await line.click();
	await expect(line).toHaveAttribute('aria-expanded', 'true');
	const conversation = page.getByRole('region', {
		name: t('thread.side_region', { name: USERS.dave.displayname }, 'ar')
	});
	await expect(conversation).toBeVisible();
	await expect(
		conversation.getByRole('button', { name: t('thread.side_hide', {}, 'ar'), exact: true })
	).toBeVisible();
	const host = (await card(page, 'الرد الرئيسي').boundingBox())!;
	const region = (await conversation.boundingBox())!;
	// indented from the right (the start side), flush with the column on the left
	expect(region.x + region.width).toBeLessThan(host.x + host.width - 16);
	expect(Math.abs(region.x - host.x)).toBeLessThanOrEqual(1);
	const rule = await conversation.evaluate((el) => {
		const css = getComputedStyle(el);
		return { right: css.borderRightWidth, left: css.borderLeftWidth };
	});
	expect(rule).toEqual({ right: '1px', left: '0px' });
});

test('visual: a thread with an open and a closed side conversation at 1280 and 375 px, en and ar, light and dark', async ({
	browser
}) => {
	test.setTimeout(360_000);
	const dir = resolve(import.meta.dirname, '../../test-results/side-conversations');
	mkdirSync(dir, { recursive: true });
	const copy = {
		en: {
			title: 'The router drops every evening',
			a: 'It drops at nine every night, on every device in the house. Has anyone else seen this with the new firmware?',
			b: 'Mine did that until I moved it away from the microwave. Worth a try before anything else.',
			b1: 'Ha, the microwave explains a lot in my kitchen too.',
			a1: 'Only on the 5 GHz band here; 2.4 GHz stays up all night.',
			a2: 'Same on cable. I think it is the nightly update check: it reboots the radio.'
		},
		ar: {
			title: 'ينقطع الاتصال كل مساء',
			a: 'ينقطع الاتصال في التاسعة كل ليلة، على كل الأجهزة في البيت. هل لاحظ أحد ذلك مع البرنامج الثابت الجديد؟',
			b: 'كان موجّهي يفعل ذلك حتى أبعدته عن الميكروويف. جرّب هذا أولًا.',
			b1: 'الميكروويف يفسّر الكثير في مطبخي أيضًا.',
			a1: 'على نطاق ٥ غيغاهرتز فقط عندي؛ نطاق ٢٫٤ يبقى متصلًا طوال الليل.',
			a2: 'والأمر نفسه مع الكابل. أظنه فحص التحديث الليلي: يعيد تشغيل الراديو.'
		}
	};

	for (const width of [1280, 375] as const) {
		for (const l of ['en', 'ar'] as const) {
			for (const colorScheme of ['light', 'dark'] as const) {
				const name = `${width}-${l}-${colorScheme}`;
				const c = copy[l];
				// fresh API sessions each round: dmart caps a user's sessions, and every round
				// signs Dave in once more
				const carolToken = await apiToken(USERS.carol);
				const daveToken = await apiToken(USERS.dave);
				// A (Carol) and B (Dave); B's side reply, then two in A's conversation, the last new
				const thread = await seedThread(carolToken, { title: `${c.title} ${RUN} ${name}` });
				const [a] = await seedReplies(carolToken, thread, [c.a]);
				const [b] = await seedReplies(daveToken, thread, [c.b]);
				await seedSideReplies(carolToken, thread, b, [c.b1]);
				await seedSideReplies(daveToken, thread, a, [c.a1]);
				await seedReadRecord(daveToken, USERS.dave, thread, 4);
				await seedSideReplies(carolToken, thread, a, [c.a2]);

				const viewport = { width, height: width === 375 ? 812 : 900 };
				const page = await signedIn(
					browser,
					USERS.dave,
					{ locale: l, viewport, colorScheme },
					name
				);
				await page.goto(thread.url);
				if (colorScheme === 'dark') {
					await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/);
				}
				// A's conversation opens at its new reply; B's line stays closed
				const open = sideLine(item(page, c.a), 2, l);
				const closed = sideLine(item(page, c.b), 1, l);
				await expect(open).toHaveAttribute('aria-expanded', 'true');
				await expect(open).toContainText(t('lists.new_replies', { count: 1, n: 1 }, l));
				await expect(closed).toHaveAttribute('aria-expanded', 'false');
				await expect(card(page, c.a2)).toBeFocused();
				const conversation = item(page, c.a).getByTestId('side-conversation');
				await conversation
					.getByRole('button', { name: t('post.side_reply_placeholder', {}, l) })
					.click();
				await expect(sideBox(conversation, l)).toBeFocused();
				await page.evaluate(() => document.fonts.ready);

				if (width === 375) {
					const { scroll, client } = await page.evaluate(() => ({
						scroll: document.documentElement.scrollWidth,
						client: document.documentElement.clientWidth
					}));
					expect(scroll, `${name}: no sideways scroll`).toBeLessThanOrEqual(client);
				}
				await page.screenshot({ path: resolve(dir, `${name}.png`), fullPage: true });
				await page.context().close();
				delete opened[name];
			}
		}
	}
});

test('a member is told live, without reloading, of a reply to their thread, a quote of their reply, a side reply under it and an @mention', async ({
	browser
}) => {
	const carolToken = await apiToken(USERS.carol);
	const daveToken = await apiToken(USERS.dave);
	const mine = await seedThread(carolToken, { title: `Live notices, Carol's ${RUN}` });
	const theirs = await seedThread(daveToken, { title: `Live notices, Dave's ${RUN}` });
	const carolText = `Carol weighs in on Dave's thread (${RUN}).`;
	await seedReplies(carolToken, theirs, [carolText]);

	// Carol stays on the home page from here on: every notice must reach her without a reload
	const carol = await signedIn(browser, USERS.carol);
	const start = carol.url();
	// the pop-up isolates the actor's name (U+2068 … U+2069) so a right-to-left name can't reorder it
	const told = (phrase: string) =>
		carol
			.locator('[data-sonner-toast]')
			.filter({
				hasText: new RegExp(`${escape(USERS.dave.displayname)}\\u2069? ${escape(t(phrase))}`)
			})
			.first();

	const dave = await signedIn(browser, USERS.dave);
	const composer = dave.getByRole('region', { name: t('post.reply_composer') });
	const bottom = composer.getByRole('textbox', { name: t('post.reply_label'), exact: true });
	const send = () =>
		composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();

	// 1. a reply to her thread
	await dave.goto(mine.url);
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	await bottom.fill(`Dave answers Carol's thread (${RUN}).`);
	await send();
	await expect(told('engage.notif_reply')).toBeVisible();

	// 2. a quote of her reply, posted in the main thread
	await dave.goto(theirs.url);
	const hers = card(dave, carolText).first();
	await hers.getByRole('button', { name: t('post.quote') }).click();
	await expect.poll(() => markdownOf(bottom)).toMatch(new RegExp(`^> ${escape(carolText)}`));
	await bottom.press('End');
	await bottom.pressSequentially(`\n\nDave agrees with that (${RUN}).`);
	await send();
	await expect(told('engage.notif_quote')).toBeVisible();

	// 3. a side reply under her reply
	await hers.getByRole('button', { name: t('post.reply') }).click();
	const conversation = item(dave, carolText).first().getByTestId('side-conversation');
	await expect(sideBox(conversation)).toBeFocused();
	await sideBox(conversation).fill(`Dave, on the side of Carol's reply (${RUN}).`);
	await conversation
		.getByRole('button', { name: t('post.side_reply_submit'), exact: true })
		.click();
	await expect(told('engage.notif_side_reply')).toBeVisible();

	// 4. an @mention
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	await bottom.fill(`@${USERS.carol.username} have a look at this (${RUN}).`);
	await send();
	await expect(told('engage.notif_mention')).toBeVisible();

	expect(carol.url()).toBe(start);
});
