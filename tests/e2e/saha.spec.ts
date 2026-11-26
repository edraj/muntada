// The Saha layout (Saha and Jawab spec §6), end to end: the feed of cards (excerpts, a picture,
// poll results and an accepted answer, the extras read only once a card nears the screen), a
// category page, the thread page with its "New since your last visit" divider and right column,
// the keys, a Saha category inside Default's shell, Arabic on a phone, and Default loading none
// of Saha's code. This project runs after Classic's (playwright.config.ts): it makes the forum
// Saha and puts Default back when it is done. Every test seeds its own threads; the forum and
// the categories it needs are set in beforeAll, and everything is restored in afterAll.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import {
	apiQuery,
	apiRequest,
	apiToken,
	captureOnFailure,
	clearMutes,
	content,
	deleteCategoryEntries,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	mutedCategories,
	newAppPage,
	png,
	rail,
	seedReadRecord,
	seedIgnores,
	seedReplies,
	seedReplyEdit,
	seedThread,
	seedVote,
	setCategoryLayout,
	setForumLayout,
	t,
	tabBar,
	test,
	USERS,
	type AppContextOptions,
	type SeededPoll,
	type SeededThread
} from './fixtures';

const randomLetter = () => String.fromCharCode(97 + Math.floor(Math.random() * 26));
/** Eight random lowercase letters (a search word's unique part). */
const searchLetters = () => Array.from({ length: 8 }, randomLetter).join('');

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
let RUN = Date.now().toString(36); // new for each run of beforeAll (see nameForums)

/**
 * The forums this spec makes: the feed (discussions and questions), a board with a sub-forum,
 * and the category that takes Saha inside a Default forum.
 */
const FEED = { key: '', name: '' };
const BOARD = { key: '', name: '' };
const SUB = { key: '', name: '' };
const OVER = { key: '', name: '' };
const MADE = [FEED, BOARD, SUB, OVER];

/** Names the forums (keys and titles) for this run: new each time, so no earlier run's threads are in them. */
function nameForums(): void {
	RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
	Object.assign(FEED, { key: `sa_feed_${RUN}`, name: `Saha feed ${RUN}` });
	Object.assign(BOARD, { key: `sa_board_${RUN}`, name: `Saha board ${RUN}` });
	Object.assign(SUB, { key: `sa_sub_${RUN}`, name: `Saha sub-forum ${RUN}` });
	Object.assign(OVER, { key: `sa_over_${RUN}`, name: `Saha inside ${RUN}` });
}

let admin = '';

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};
/** Uncaught exceptions of the running test's pages: a test passes only without any. */
let crashes: string[] = [];

/**
 * dmart answers at most 600 /public requests a minute from one address (its
 * PUBLIC_RATE_LIMIT_PER_MINUTE), then 429, and every page here comes from the same address. A
 * Saha card reads its extras as it nears the screen, so a visitor's feed asks more than a table
 * does. A new page waits until the last minute's /public requests of this spec's pages are under
 * PUBLIC_BUDGET: lower than Classic's, as the minute before this project is Classic's own.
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
	// the feed's seeded pictures (`/saha-e2e-<run>.png`), on whichever page shows them
	await page
		.context()
		.route('**/saha-e2e-*.png', (r) => r.fulfill({ body: png(64), contentType: 'image/png' }));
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

/** A public forum taking `types` (post type keys): its folder and its `/categories` entry. */
async function makeForum(
	c: { key: string; name: string },
	order: number,
	opts: { parent?: string; types?: string[] } = {}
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
						content_schema_shortnames: types.map((t) => `thread_${t}`)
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
			post_types: types,
			tier: 'pub'
		})
	]);
	if (!JSON.stringify(entry).includes('entry exists')) {
		expect(entry.status, JSON.stringify(entry.error ?? null)).toBe('success');
	}
}

/**
 * Removes the forums an earlier run of this spec left (every `sa_` category: the entry and the
 * folder). Their threads stay in dmart, so this run's forums have keys and names of their own
 * (RUN) and start empty whatever was left. Absent ones are fine.
 */
async function removeForums(): Promise<void> {
	const j = await apiQuery(admin, { subpath: 'categories', exact_subpath: true, limit: 200 });
	const keys = ((j.records as { shortname: string }[] | undefined) ?? [])
		.map((r) => r.shortname)
		.filter((k) => k.startsWith('sa_'));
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
	// what an aborted run may have left (on a dmart that was kept): Default, Latest at home, none
	// of our forums or their threads
	await setForumLayout(admin, 'default');
	await setHomeView('latest');
	await removeForums();
	await makeForum(FEED, 9100, { types: ['discussion', 'question'] });
	await makeForum(BOARD, 9110);
	await makeForum(SUB, 9120, { parent: BOARD.key });
	await makeForum(OVER, 9130);
	for (const c of MADE) {
		const j = await apiQuery(admin, { subpath: `c/pub/${c.key}`, limit: 1 });
		expect((j.records as unknown[] | undefined) ?? [], `${c.key} starts empty`).toHaveLength(0);
	}
});

test.afterAll(async () => {
	// Default, as every other project expects it: no layout, Latest at home, no forum of ours.
	// Each step runs even when an earlier one failed.
	await eachStep([
		() => setForumLayout(admin, 'default'),
		() => setHomeView('latest'),
		...MADE.map((c) => () => setCategoryLayout(admin, c.key, null)),
		removeForums
	]);
});

/* ------------------------------------------------------------------ helpers */

const row = (page: Page, title: string) =>
	page
		.getByTestId('thread-row')
		.filter({ has: page.getByRole('link', { name: title, exact: true }) });
const nav = (page: Page) => page.getByTestId('saha-nav');
const side = (page: Page) => page.getByTestId('saha-side');
const bell = (page: Page) => page.getByTestId('notification-bell');

/** A two-option poll. */
const yesNo = (question: string): SeededPoll => ({
	question,
	options: [
		{ key: 'a', label: 'Yes' },
		{ key: 'b', label: 'No' }
	]
});

/** Marks `reply` the accepted answer of `thread` (as its starter would, through the admin here). */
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

/** The page has no sideways scroll (the document is no wider than the window). */
async function noSidewaysScroll(page: Page, what: string): Promise<void> {
	const box = await page.evaluate(() => ({
		scrollWidth: document.documentElement.scrollWidth,
		clientWidth: document.documentElement.clientWidth
	}));
	expect(box.scrollWidth, `${what}: no sideways scroll`).toBeLessThanOrEqual(box.clientWidth);
}

/* ------------------------------------------------------------------ a Saha forum */

test.describe('a Saha forum', () => {
	test.beforeAll(async () => {
		await setForumLayout(admin, 'saha');
	});

	test('home: the lists and categories, the order tabs, the forum card and Active today', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const seeded = await seedThread(dave, { title: `Home ${RUN}`, category: FEED.key });
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
		await page.goto('/');
		const card = row(page, seeded.title);
		await expect(card).toBeVisible();
		// a list across categories: the card names its category
		await expect(card).toContainText(FEED.name);
		await expect(card).toContainText(`${seeded.title}: the opening post.`);
		// the left column: the lists (Following for members) with Latest current, then the forums
		const latest = t('shell.list_latest');
		await expect(nav(page).getByRole('link', { name: latest, exact: true })).toHaveAttribute(
			'aria-current',
			'page'
		);
		await expect(
			nav(page).getByRole('link', { name: t('shell.list_following'), exact: true })
		).toBeVisible();
		await expect(nav(page).getByRole('link', { name: FEED.name, exact: true })).toBeVisible();
		// the sub-forum sits in the column under its forum, indented
		const boardLink = nav(page).getByRole('link', { name: BOARD.name, exact: true });
		const subLink = nav(page).getByRole('link', { name: SUB.name, exact: true });
		await expect(subLink).toHaveAttribute('href', `/c/${SUB.key}`);
		await expect(
			nav(page)
				.getByRole('listitem')
				// `has` is matched inside each item, so this locator is not rooted at the nav
				.filter({ has: page.getByRole('link', { name: BOARD.name, exact: true }) })
				.getByRole('link', { name: SUB.name })
		).toHaveCount(1);
		expect((await subLink.boundingBox())!.x).toBeGreaterThan((await boardLink.boundingBox())!.x);
		// the order tabs: the lists that are not per-member, Latest current
		const order = page.getByRole('navigation', { name: t('saha.lists.order'), exact: true });
		await expect(order.getByRole('link', { name: latest, exact: true })).toHaveAttribute(
			'aria-current',
			'page'
		);
		await expect(
			order.getByRole('link', { name: t('shell.list_following'), exact: true })
		).toHaveCount(0);
		// the start box for a member who may start a thread
		await expect(page.getByTestId('saha-start')).toHaveAttribute('href', '/new');
		// the right column: the forum's card and Active today, which counts this forum
		await expect(side(page).getByTestId('saha-side-card')).toBeVisible();
		await expect(side(page).getByRole('link', { name: FEED.name })).toBeVisible();
		// three columns from 1100px: the lists, the feed, then the right column beside it
		const feedBox = (await page.locator('main').boundingBox())!;
		const navBox = (await nav(page).boundingBox())!;
		const sideBox = (await side(page).boundingBox())!;
		expect(navBox.x + navBox.width).toBeLessThanOrEqual(feedBox.x);
		expect(sideBox.x).toBeGreaterThanOrEqual(feedBox.x + feedBox.width);
		expect(Math.abs(sideBox.y - feedBox.y)).toBeLessThan(40);
		// the header: the search field and one bell; no rail
		await expect(page.getByRole('search').getByRole('searchbox')).toBeVisible();
		await expect(bell(page)).toHaveCount(1);
		await expect(rail(page)).toHaveCount(0);
	});

	test("the feed: a card's excerpt, picture and poll at once; a far card's extras only once it nears the screen, and once", async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		// oldest first: two far cards, the fillers that push them down, then the near card
		const farQa = await seedThread(dave, {
			title: `Far question ${RUN}`,
			category: FEED.key,
			postType: 'question'
		});
		const answerText = `Restart it twice ${RUN}.`;
		const [answer] = await seedReplies(carol, farQa, [answerText]);
		await accept(farQa, answer);
		const farPoll = await seedThread(dave, {
			title: `Far poll ${RUN}`,
			category: FEED.key,
			poll: yesNo(`Far vote ${RUN}`)
		});
		await seedVote(dave, USERS.dave, farPoll, ['a']);
		for (let i = 1; i <= 14; i++) {
			await seedThread(dave, {
				title: `Filler ${i} ${RUN}`,
				category: FEED.key,
				body: `Filler ${i}: a card between the near one and the far ones, long enough to take two lines of the card's excerpt on a desktop.`
			});
		}
		const excerptText = `The first lines of the near card ${RUN}`;
		const picture = `/saha-e2e-${RUN}.png`;
		const near = await seedThread(dave, {
			title: `Near ${RUN}`,
			category: FEED.key,
			body: `${excerptText}, shown under its title.\n\n![a picture](${picture})`,
			poll: yesNo(`Near vote ${RUN}`)
		});
		await seedVote(dave, USERS.dave, near, ['a']);
		await seedVote(carol, USERS.carol, near, ['b']);

		const height = 720;
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height } });
		// the extras' reads per thread: its attachments (the poll's votes, the post's reactions),
		// and the accepted answer's entry
		const reads = { near: 0, farPoll: 0, farQa: 0, answer: 0 };
		page.on('request', (r) => {
			const body = r.postData() ?? '';
			if (/\/query\b/.test(r.url()) && /"type":\s*"attachments"/.test(body)) {
				if (body.includes(near.shortname)) reads.near++;
				if (body.includes(farPoll.shortname)) reads.farPoll++;
				if (body.includes(farQa.shortname)) reads.farQa++;
			}
			if (/\/entry\//.test(r.url()) && r.url().includes(answer)) reads.answer++;
		});
		await page.goto(`/c/${FEED.key}`);

		// the near card: excerpt, picture, and the poll's results with my vote
		const nearCard = row(page, near.title);
		await expect(nearCard).toContainText(excerptText);
		const img = nearCard.locator(`img[src="${picture}"]`);
		await expect(img).toBeVisible();
		await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(64);
		const nearPoll = nearCard.getByTestId('card-poll');
		await expect(nearPoll).toContainText(`Near vote ${RUN}`);
		await expect(nearPoll.getByRole('listitem').filter({ hasText: 'Yes' })).toContainText('50%');
		const mine = nearPoll.getByRole('listitem').filter({ hasText: 'No' });
		await expect(mine).toContainText('50%');
		await expect(mine).toContainText(t('engage.your_vote'));
		await expect(nearPoll).toContainText(
			t('saha.lists.poll_meta', {
				votes: t('engage.votes_total', { count: 2, n: '2' }),
				state: t('saha.lists.poll_open')
			})
		);
		// the control: a card near the screen read its extras without any scrolling
		expect(reads.near).toBeGreaterThan(0);

		// the far cards: more than a screen below the one-screen margin, nothing read for them yet
		const qaCard = row(page, farQa.title);
		const pollCard = row(page, farPoll.title);
		await expect(qaCard).toBeAttached();
		expect(await page.evaluate(() => window.scrollY)).toBe(0);
		const top = (await qaCard.boundingBox())!.y;
		expect(top, `the far card starts at ${top}px`).toBeGreaterThan(2 * height + 100);
		expect((await pollCard.boundingBox())!.y).toBeGreaterThan(2 * height + 100);
		await expect(qaCard.getByTestId('card-answer')).toHaveCount(0);
		await expect(pollCard.getByTestId('card-poll')).toHaveCount(0);
		expect(reads).toMatchObject({ farPoll: 0, farQa: 0, answer: 0 });

		// scrolled to: the accepted answer and the poll's results come in
		await qaCard.scrollIntoViewIfNeeded();
		await pollCard.scrollIntoViewIfNeeded();
		const answerBox = qaCard.getByTestId('card-answer');
		await expect(answerBox).toContainText(
			t('saha.lists.answer_by', { name: USERS.carol.displayname })
		);
		await expect(answerBox).toContainText(answerText);
		await expect(qaCard).toContainText(t('lists.solved'));
		const farResults = pollCard.getByTestId('card-poll');
		await expect(farResults.getByRole('listitem').filter({ hasText: 'Yes' })).toContainText('100%');
		await expect(farResults).toContainText(t('engage.votes_total', { count: 1, n: '1' }));
		expect(reads.farPoll).toBeGreaterThan(0);
		expect(reads.answer).toBeGreaterThan(0);

		// scrolled away and back: nothing is read again
		const after = { ...reads };
		await page.evaluate(() => window.scrollTo(0, 0));
		await expect(nearCard).toBeInViewport();
		await qaCard.scrollIntoViewIfNeeded();
		await expect(answerBox).toBeInViewport();
		await page.waitForTimeout(1000);
		expect(reads).toEqual(after);
	});

	test('a category page: its name, description and sub-forums, its cards, and its card on the right', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		await seedThread(dave, { title: `Board one ${RUN}`, category: BOARD.key });
		const two = await seedThread(dave, {
			title: `Board two ${RUN}`,
			category: BOARD.key,
			replies: ['A reply']
		});
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
		await page.goto(`/c/${BOARD.key}`);
		const main = page.locator('main');
		await expect(main.getByRole('heading', { level: 1 })).toHaveText(BOARD.name);
		await expect(main.getByText(`${BOARD.name}: where it happens.`)).toBeVisible();
		const subs = page.getByRole('navigation', { name: t('saha.lists.subcategories') });
		await expect(subs.getByRole('link', { name: SUB.name })).toHaveAttribute(
			'href',
			`/c/${SUB.key}`
		);
		// the cards: in the category, so no category chip
		const card = row(page, two.title);
		await expect(card).toBeVisible();
		await expect(card).toContainText(t('front.replies_count', { count: 1, n: '1' }));
		await expect(card).not.toContainText(BOARD.name);
		await expect(row(page, `Board one ${RUN}`)).toBeVisible();
		// the start box opens the new-thread page in this category; no order tabs on a category
		await expect(page.getByTestId('saha-start')).toHaveAttribute(
			'href',
			`/new?category=${BOARD.key}`
		);
		await expect(page.getByTestId('saha-order')).toHaveCount(0);
		// the left column marks the category; the right column is its card, with its count
		await expect(nav(page).getByRole('link', { name: BOARD.name, exact: true })).toHaveAttribute(
			'aria-current',
			'page'
		);
		const about = side(page).getByTestId('saha-side-card');
		await expect(about.getByRole('heading', { level: 2 })).toHaveText(BOARD.name);
		const j = await apiQuery(admin, {
			subpath: `c/pub/${BOARD.key}`,
			exact_subpath: true,
			limit: 100
		});
		const threads = ((j.records as unknown[] | undefined) ?? []).length;
		expect(threads).toBeGreaterThanOrEqual(2);
		await expect(about.locator('dd').first()).toHaveText(String(threads));
		await expect(about.getByRole('link', { name: t('common.new_thread') })).toHaveAttribute(
			'href',
			`/new?category=${BOARD.key}`
		);

		// a sub-forum: its page names its forum; its thread shows "forum › sub-forum" up top and in
		// the right column's card; the left column marks the sub-forum
		const inSub = await seedThread(dave, { title: `In the sub-forum ${RUN}`, category: SUB.key });
		await page.goto(`/c/${SUB.key}`);
		await expect(main.getByRole('link', { name: BOARD.name, exact: true })).toHaveAttribute(
			'href',
			`/c/${BOARD.key}`
		);
		await expect(nav(page).getByRole('link', { name: SUB.name, exact: true })).toHaveAttribute(
			'aria-current',
			'page'
		);
		await page.goto(inSub.url);
		const head = page.getByTestId('first-post');
		await expect(head.getByRole('link', { name: BOARD.name, exact: true })).toHaveAttribute(
			'href',
			`/c/${BOARD.key}`
		);
		await expect(head.getByRole('link', { name: SUB.name, exact: true })).toHaveAttribute(
			'href',
			`/c/${SUB.key}`
		);
		await expect(
			page.getByTestId('saha-thread-side').getByRole('link', { name: BOARD.name, exact: true })
		).toHaveAttribute('href', `/c/${BOARD.key}`);
	});

	test('the thread: the opening card, "New since your last visit" after a read record, and the right column', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const other = await seedThread(dave, { title: `Other thread ${RUN}`, category: BOARD.key });
		const texts = [1, 2, 3, 4, 5].map((n) => `Visit reply ${n} of 5 ${RUN}.`);
		const thread = await seedThread(dave, {
			title: `Visited ${RUN}`,
			category: BOARD.key,
			replies: texts
		});
		await seedReadRecord(await apiToken(USERS.carol), USERS.carol, thread, 2);
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
		await page.goto(thread.url);

		// the opening post: chips, title and byline in one card
		const first = page.getByTestId('first-post');
		await expect(first.getByRole('heading', { level: 1 })).toHaveText(thread.title);
		await expect(first).toContainText(`@${USERS.dave.username}`);
		await expect(first).toContainText(USERS.dave.displayname);
		await expect(first.getByRole('link', { name: BOARD.name })).toBeVisible();

		// the replies header, and the divider above the first reply the read record didn't cover
		await expect(page.locator('#replies-heading')).toHaveText(
			t('front.replies_count', { count: 5, n: '5' })
		);
		const jump = page.getByTestId('saha-jump-new');
		await expect(jump).toHaveText(t('saha.thread.new_jump', { count: 3, n: '3' }));
		const divider = page.getByTestId('saha-new-divider');
		await expect(divider).toHaveCount(1);
		await expect(divider).toHaveText(t('saha.thread.new_divider'));
		const withDivider = page.getByRole('listitem').filter({ has: divider });
		await expect(withDivider.getByTestId('reply-card')).toHaveCount(1);
		await expect(withDivider.getByTestId('reply-card')).toContainText(texts[2]);
		await jump.click();
		await expect(page.getByTestId('reply-card').filter({ hasText: texts[2] })).toBeInViewport();

		// the right column: the category's card, who has posted, and more in the category
		const right = page.getByTestId('saha-thread-side');
		await expect(right.getByRole('link', { name: BOARD.name })).toHaveAttribute(
			'href',
			`/c/${BOARD.key}`
		);
		await expect(page.getByTestId('saha-in-thread')).toContainText(
			t('saha.thread.people', { count: 1, n: '1' })
		);
		const more = page.getByTestId('saha-more-in');
		await expect(more.getByRole('heading')).toHaveText(
			t('saha.thread.more_in', { name: BOARD.name })
		);
		await expect(more.getByRole('link', { name: new RegExp(other.title) })).toHaveAttribute(
			'href',
			other.url
		);
		await expect(more.getByRole('link', { name: new RegExp(thread.title) })).toHaveCount(0);
		// the shell leaves the right column to the thread view
		await expect(side(page)).toHaveCount(0);
	});

	test('keys: j and k move along the cards, o opens one, j and k step its posts, Esc goes back, / searches', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		await seedThread(dave, { title: `Keys first ${RUN}`, category: BOARD.key });
		const second = await seedThread(dave, {
			title: `Keys second ${RUN}`,
			category: BOARD.key,
			replies: ['The one reply.']
		});
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
		await page.goto(`/c/${BOARD.key}`);
		const rows = page.getByTestId('thread-row');
		await expect(row(page, second.title)).toBeVisible();
		await page.keyboard.press('j');
		await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');
		await page.keyboard.press('j');
		await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
		await expect(rows.nth(0)).not.toHaveAttribute('aria-current');
		await page.keyboard.press('k');
		await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');
		await expect(rows.nth(1)).not.toHaveAttribute('aria-current');
		// the newest thread of the board is the first card: the one with a reply
		await page.keyboard.press('o');
		await page.waitForURL((u) => u.pathname === second.url);
		await expect(page.getByTestId('first-post')).toBeVisible();
		await expect(page.getByTestId('reply-card')).toHaveCount(1);
		// opened from the list, j with no post focused would open the list's next thread: the
		// keys step the posts from a focused one
		const first = page.locator(`[data-post="${second.shortname}"]`);
		await expect(first).toHaveAttribute('data-testid', 'first-post');
		await first.focus();
		await page.keyboard.press('j');
		await expect(page.getByTestId('reply-card')).toBeFocused();
		await page.keyboard.press('k');
		await expect(page.getByTestId('first-post')).toBeFocused();
		await page.keyboard.press('Escape');
		await page.waitForURL((u) => u.pathname === `/c/${BOARD.key}`);
		await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');
		await page.keyboard.press('/');
		await expect(page.getByRole('search').getByRole('searchbox')).toBeFocused();
	});

	test("search: a card shows the post's snippet and the replies that match, and a reply's link opens it", async ({
		browser
	}) => {
		// A word no other post has, with a digit in it (dmart's search also matches a word without
		// digits loosely), in the opening post and in one of the replies.
		const word = `qs7${searchLetters()}`;
		const hit = `The ${word} sits in a reply.`;
		const thread = await seedThread(await apiToken(USERS.dave), {
			title: `Search card ${RUN}`,
			category: FEED.key,
			body: `An opening post that names ${word} once.`,
			replies: ['A first reply that matches nothing.', hit]
		});
		const page = await visitor(browser, { viewport: { width: 1280, height: 800 } });
		await page.goto(`/search?q=${word}`);
		const card = row(page, thread.title);
		await expect(card).toHaveCount(1);
		await expect(card.getByTestId('hit-snippet')).toContainText(word);
		const hits = card.getByRole('list', { name: t('pages.reply_hits') });
		await expect(hits.getByRole('listitem')).toHaveCount(1);
		await expect(hits).toContainText(hit);
		// the reply's link takes the click, not the card's title link under it
		await hits.getByRole('link', { name: hit }).click();
		await page.waitForURL((u) => u.pathname === thread.url);
		await expect(page.getByTestId('reply-card').filter({ hasText: hit })).toBeVisible();
	});

	test('Arabic on a phone (375px): right to left, the tab row, one bell, and no sideways scroll on the feed, a category and a thread', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, {
			title: `سؤال عن الشبكة ${RUN}`,
			category: BOARD.key,
			body: `تنقطع الشبكة كل مساء، فما الحل؟ ${RUN}`,
			replies: ['أعد تشغيل الموجّه مرتين.']
		});
		const page = await signedIn(browser, USERS.carol, {
			locale: 'ar',
			viewport: { width: 375, height: 812 }
		});
		await page.goto('/');
		await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
		await expect(row(page, thread.title)).toBeVisible();
		await expect(tabBar(page, 'ar')).toHaveCount(0);
		await expect(
			page.getByRole('button', { name: t('common.search', {}, 'ar'), exact: true })
		).toBeVisible();
		await expect(bell(page)).toHaveCount(1);
		await expect(bell(page)).toBeVisible();
		// the tab row starts at the right edge and scrolls sideways within itself
		const tabs = nav(page).getByRole('link');
		await expect(tabs.first()).toHaveText(t('shell.list_latest', {}, 'ar'));
		const firstTab = (await tabs.nth(0).boundingBox())!;
		const secondTab = (await tabs.nth(1).boundingBox())!;
		expect(firstTab.x).toBeGreaterThan(secondTab.x);
		expect(await nav(page).evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		// the right column moves under the feed
		await expect(side(page).getByTestId('saha-side-card')).toBeVisible();
		const feedTop = (await row(page, thread.title).boundingBox())!.y;
		expect((await side(page).boundingBox())!.y).toBeGreaterThan(feedTop);
		await noSidewaysScroll(page, 'the feed');

		await page.goto(`/c/${BOARD.key}`);
		await expect(row(page, thread.title)).toBeVisible();
		await expect(
			page.getByRole('navigation', { name: t('saha.lists.subcategories', {}, 'ar') })
		).toBeVisible();
		await noSidewaysScroll(page, 'a category');

		await page.goto(thread.url);
		await expect(page.getByTestId('first-post')).toBeVisible();
		const reply = page.getByTestId('reply-card');
		await expect(reply).toBeVisible();
		const right = page.getByTestId('saha-thread-side');
		await expect(page.getByTestId('saha-in-thread')).toBeVisible();
		expect((await right.boundingBox())!.y).toBeGreaterThan((await reply.boundingBox())!.y);
		await noSidewaysScroll(page, 'a thread');
	});

	test("quick wins: an ignored member's reply folds until Show, an edited reply opens its history, a category offers Mute", async ({
		browser
	}) => {
		const carolToken = await apiToken(USERS.carol);
		const daveToken = await apiToken(USERS.dave);
		const ignored = `Dave: a reply Carol ignores ${RUN}.`;
		const before = `Carol: the first wording ${RUN}.`;
		const after = `Carol: the second wording ${RUN}.`;
		const thread = await seedThread(daveToken, {
			title: `Saha quick wins ${RUN}`,
			category: FEED.key
		});
		await seedReplies(daveToken, thread, [ignored]);
		const [mine] = await seedReplies(carolToken, thread, [before]);
		await seedReplyEdit(carolToken, thread, mine, before, after);
		await clearMutes(carolToken, USERS.carol);
		await seedIgnores(carolToken, USERS.carol, [USERS.dave.username]);
		try {
			const page = await signedIn(browser, USERS.carol);
			await page.goto(thread.url);
			// Dave's reply folds to one line until Show
			const folded = page.getByTestId('ignored-reply');
			await expect(folded).toHaveCount(1);
			await expect(page.getByText(ignored)).toHaveCount(0);
			await folded.getByRole('button', { name: t('mutes.show') }).click();
			await expect(page.getByText(ignored)).toBeVisible();
			// Carol's edited reply opens its edit history, with the wording it had
			const opens = t('post.history_open', { date: '@' }).split('@')[1];
			await page
				.getByTestId('reply-card')
				.filter({ hasText: after })
				.getByRole('button', { name: opens })
				.click();
			const history = page.getByRole('dialog', { name: t('post.history_title') });
			await expect(history).toContainText(before);
			await page.keyboard.press('Escape');
			await expect(history).toHaveCount(0);
			// a category's page offers Mute, which toggles
			await page.goto(`/c/${FEED.key}`);
			const mute = page.getByTestId('mute-category');
			await expect(mute).toHaveText(t('mutes.mute_category'));
			await mute.click();
			await expect(mute).toHaveText(t('mutes.unmute_category'));
			// stored before the cleanup below, which a late save would otherwise undo
			await expect.poll(() => mutedCategories(carolToken, USERS.carol)).toEqual([FEED.key]);
		} finally {
			await clearMutes(carolToken, USERS.carol);
		}
	});
});

/* ------------------------------------------------------------------ a category's own layout */

test.describe('a Default forum with one Saha category', () => {
	test.beforeAll(async () => {
		await setForumLayout(admin, 'default');
		await setCategoryLayout(admin, OVER.key, 'saha');
	});
	test.afterAll(async () => {
		await setCategoryLayout(admin, OVER.key, null);
	});

	// The shell's columns (Saha's lists column and its right column) are the shell's: inside
	// Default's shell they are not there. The thread view's own right column is the view's
	// (spec §6.3), so it comes with it.
	test("Saha's cards and thread view inside Default's shell: no Saha columns, and one bell", async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const excerptText = `What the card shows of it ${RUN}`;
		const thread = await seedThread(dave, {
			title: `Inside ${RUN}`,
			category: OVER.key,
			body: `${excerptText}.`,
			replies: ['A reply inside.']
		});
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });

		await page.goto(`/c/${OVER.key}`);
		await expect(row(page, thread.title)).toContainText(excerptText);
		await expect(page.getByTestId('saha-start')).toBeVisible();
		await expect(rail(page)).toBeVisible();
		await expect(nav(page)).toHaveCount(0);
		await expect(side(page)).toHaveCount(0);
		await expect(bell(page)).toHaveCount(1);

		await page.goto(thread.url);
		await expect(page.getByTestId('first-post').getByRole('heading', { level: 1 })).toHaveText(
			thread.title
		);
		await expect(page.getByTestId('saha-thread-side')).toBeVisible();
		await expect(rail(page)).toBeVisible();
		await expect(nav(page)).toHaveCount(0);
		await expect(side(page)).toHaveCount(0);
		await expect(bell(page)).toHaveCount(1);

		// the lists outside the category are the forum's: Default's rows, no excerpt
		await page.goto('/latest');
		await expect(row(page, thread.title)).toBeVisible();
		await expect(row(page, thread.title)).not.toContainText(excerptText);
		await expect(page.getByTestId('saha-start')).toHaveCount(0);
	});
});

/* ------------------------------------------------------------------ Default untouched */

test.describe('Default loads no Saha code', () => {
	/**
	 * Saha's three entry points' chunk files, and every chunk only they reach (its words), from
	 * the Vite manifest of the build under test.
	 */
	function sahaChunks(): { entries: string[]; only: string[] } {
		type Chunk = { file: string; imports?: string[]; isEntry?: boolean; isDynamicEntry?: boolean };
		const manifest = JSON.parse(
			readFileSync(resolve('.svelte-kit/output/client/.vite/manifest.json'), 'utf8')
		) as Record<string, Chunk>;
		const keys = ['shell', 'list', 'thread'].map((n) => `src/lib/layouts/saha/saha-${n}.ts`);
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

	test('a Saha forum requests them, and Default loads none on its home, a category and a thread', async ({
		browser
	}) => {
		const { entries, only } = sahaChunks();
		expect(only).toEqual(expect.arrayContaining(entries));
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, {
			title: `No code ${RUN}`,
			category: FEED.key,
			replies: ['one', 'two']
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
			await page.goto(`/c/${FEED.key}`);
			await expect(row(page, thread.title)).toBeVisible();
			await page.goto(thread.url);
			await expect(page.getByTestId('first-post')).toBeVisible();
		};

		// the control: a Saha forum does ask for its shell, lists and thread
		await setForumLayout(admin, 'saha');
		try {
			const control = await visitor(browser);
			const asked = requested(control);
			await control.goto('/');
			await expect(nav(control)).toBeVisible();
			await expect(control.getByTestId('thread-row').first()).toBeVisible();
			// a visitor has no start box
			await expect(control.getByTestId('saha-start')).toHaveCount(0);
			await control.goto(`/c/${FEED.key}`);
			await expect(row(control, thread.title)).toBeVisible();
			await control.goto(thread.url);
			await expect(control.getByTestId('saha-thread-side')).toBeVisible();
			expect(new Set(asked.filter((f) => entries.includes(f)))).toEqual(new Set(entries));
		} finally {
			await setForumLayout(admin, 'default');
		}

		const page = await visitor(browser);
		const seen = requested(page);
		await visit(page);
		await expect(rail(page)).toBeVisible();
		expect(seen).toEqual([]);
	});
});
