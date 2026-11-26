// The Jawab layout (Saha and Jawab spec §7), end to end: the question list (the header's lists,
// the order tabs and category select, the answer boxes, neutral until the answers are counted,
// the heading's and the right column's counts, a row's helpful count read only once the row nears
// the screen), the thread page (the vote column with Follow, the accepted answer first as a copy
// and in its place, comments open under the answers as they come into view, five then "Show N
// more comments", none under the question, the right column with related questions), the helpful
// vote and what Default shows of it, a thread that is not a question, the keys, a Jawab category
// inside Default's shell, Arabic on a phone, the helpful kind picked in Admin › Settings, and
// Default loading none of Jawab's code. This project runs after Saha's (playwright.config.ts): it
// makes the forum Jawab and puts Default back when it is done. Every test seeds its own threads;
// the forums are made in beforeAll, and the layout and the helpful kind are restored in afterAll.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Browser, Locator, Page } from '@playwright/test';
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
	rail,
	readSeen,
	seedReaction,
	seedIgnores,
	seedReplies,
	seedReplyEdit,
	seedSideReplies,
	seedThread,
	setCategoryLayout,
	setForumLayout,
	t,
	tabBar,
	test,
	USERS,
	type AppContextOptions,
	type Json,
	type SeededThread
} from './fixtures';

const randomLetter = () => String.fromCharCode(97 + Math.floor(Math.random() * 26));
/** Eight random lowercase letters (a search word's unique part). */
const searchLetters = () => Array.from({ length: 8 }, randomLetter).join('');

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
let RUN = Date.now().toString(36); // new for each run of beforeAll (see nameForums)
/**
 * A word of letters only, new for each run: the related questions look for it (a title word with
 * a digit is never looked for, so RUN itself is not one).
 */
let WORD = '';

/**
 * The forums this spec makes: QA (questions and discussions) with its sub-forum SUB, the list
 * test's only, so their counts are known; LONG, the lazy rows'; BOARD, where the thread pages'
 * tests seed; and OVER, the category that takes Jawab inside a Default forum.
 */
const QA = { key: '', name: '' };
const SUB = { key: '', name: '' };
const LONG = { key: '', name: '' };
const BOARD = { key: '', name: '' };
const OVER = { key: '', name: '' };
const MADE = [QA, SUB, LONG, BOARD, OVER];

/** Names the forums (keys and titles) for this run: new each time, so no earlier run's threads are in them. */
function nameForums(): void {
	// three random digits last: RUN always has one, so it is never a title word (base 36 alone can
	// be all letters, and then every title with RUN in it was a related question)
	RUN = `${Date.now().toString(36)}${Math.floor(100 + Math.random() * 900)}`;
	WORD = `zq${RUN.replace(/\d/g, (d) => 'abcdefghij'[Number(d)])}`;
	Object.assign(QA, { key: `ja_qa_${RUN}`, name: `Jawab questions ${RUN}` });
	Object.assign(SUB, { key: `ja_sub_${RUN}`, name: `Jawab sub-forum ${RUN}` });
	Object.assign(LONG, { key: `ja_long_${RUN}`, name: `Jawab long list ${RUN}` });
	Object.assign(BOARD, { key: `ja_board_${RUN}`, name: `Jawab board ${RUN}` });
	Object.assign(OVER, { key: `ja_over_${RUN}`, name: `Jawab inside ${RUN}` });
}

/** The reaction kind the e2e forum counts as helpful (the default, as the wizard leaves it). */
const HELPFUL = 'insightful';

let admin = '';
/** The forum's stored `features` as beforeAll found them: written back whole with a helpful kind. */
let features: Json | null = null;

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};
/** Uncaught exceptions of the running test's pages: a test passes only without any. */
let crashes: string[] = [];

/**
 * dmart answers at most 600 /public requests a minute from one address (its
 * PUBLIC_RATE_LIMIT_PER_MINUTE), then 429, and every page here comes from the same address. A
 * new page waits until the last minute's /public requests of this spec's pages are under
 * PUBLIC_BUDGET: lower than Classic's, as the minute before this project is Saha's own.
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

/** The forum's stored `features` (`/settings/forum`), read through the API. */
async function storedFeatures(): Promise<Json> {
	const j = await apiQuery(admin, {
		subpath: 'settings',
		exact_subpath: true,
		filter_shortnames: ['forum'],
		retrieve_json_payload: true,
		limit: 1
	});
	type Rec = { attributes?: { payload?: { body?: { features?: Json } } } };
	const f = (j.records as Rec[] | undefined)?.[0]?.attributes?.payload?.body?.features;
	expect(f, 'the forum stores its features').toBeTruthy();
	return f!;
}

/**
 * Sets Jawab's helpful kind (`features.helpful_kind`): the features beforeAll found, written whole
 * with that kind, so the update leaves every other feature as it was.
 */
async function setHelpfulKind(kind: string) {
	if (!features) return; // beforeAll never read them: nothing of ours to put back
	const r = await apiRequest(admin, 'update', [
		{
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'forum',
			attributes: {
				payload: { content_type: 'json', body: { features: { ...features, helpful_kind: kind } } }
			}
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
	const types = opts.types ?? ['question'];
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
 * Removes the forums an earlier run of this spec left (every `ja_` category: the entry and the
 * folder). Their threads stay in dmart, so this run's forums have keys and names of their own
 * (RUN) and start empty whatever was left. Absent ones are fine.
 */
async function removeForums(): Promise<void> {
	const j = await apiQuery(admin, { subpath: 'categories', exact_subpath: true, limit: 200 });
	const keys = ((j.records as { shortname: string }[] | undefined) ?? [])
		.map((r) => r.shortname)
		.filter((k) => k.startsWith('ja_'));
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
	// dmart's /public cap counts a fixed minute per address, and the Saha project just before this
	// one can fill most of it (PUBLIC_BUDGET counts only this spec's pages): start on a minute of
	// our own.
	testInfo.setTimeout(testInfo.timeout + 61_000);
	await new Promise((r) => setTimeout(r, 61_000));
	await ensureMember(browser, USERS.carol);
	await ensureMember(browser, USERS.dave);
	admin = await globalAdminToken();
	nameForums();
	// what an aborted run may have left (on a dmart that was kept): Default, Latest at home, the
	// default helpful kind, none of our forums or their threads
	await setForumLayout(admin, 'default');
	await setHomeView('latest');
	features = await storedFeatures();
	expect(features.reactions, 'reactions are on').toBe(true);
	expect(features.reaction_kinds).toEqual(expect.arrayContaining([HELPFUL, 'like']));
	await setHelpfulKind(HELPFUL);
	await removeForums();
	await makeForum(QA, 9200, { types: ['question', 'discussion'] });
	await makeForum(SUB, 9210, { parent: QA.key });
	await makeForum(LONG, 9220);
	await makeForum(BOARD, 9230, { types: ['question', 'discussion'] });
	await makeForum(OVER, 9240);
	for (const c of MADE) {
		const j = await apiQuery(admin, { subpath: `c/pub/${c.key}`, limit: 1 });
		expect((j.records as unknown[] | undefined) ?? [], `${c.key} starts empty`).toHaveLength(0);
	}
});

test.afterAll(async () => {
	// Default, as every other project expects it: no layout, Latest at home, the default helpful
	// kind, no forum of ours. Each step runs even when an earlier one failed.
	await eachStep([
		() => setForumLayout(admin, 'default'),
		() => setHomeView('latest'),
		() => setHelpfulKind(HELPFUL),
		...MADE.map((c) => () => setCategoryLayout(admin, c.key, null)),
		removeForums
	]);
});

/* ------------------------------------------------------------------ helpers */

const row = (page: Page, title: string) =>
	page
		.getByTestId('thread-row')
		.filter({ has: page.getByRole('link', { name: title, exact: true }) });
/** A row's answers box (its state in `data-box`). */
const box = (r: Locator) => r.locator('[data-box]');
const nav = (page: Page) => page.getByTestId('jawab-nav');
const side = (page: Page) => page.getByTestId('jawab-side');
const bell = (page: Page) => page.getByTestId('notification-bell');
const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

const answers = (n: number) => t('jawab.lists.answers', { count: n, n: String(n) });
const replies = (n: number) => t('jawab.lists.replies', { count: n, n: String(n) });
/** A reaction's name as a chip or a row's helpful count says it: "Insightful, 2". */
const reactionName = (kind: string, n: number) =>
	t('engage.reaction_label', { kind: t(`engage.kind_${kind}`), count: n });
/** A word of a "<word> {when}" message, without the time. */
const lead = (key: string) => t(key, { when: '' }).trim();
/** The main list of answers (or replies) on a thread page, one item each. */
const mainList = (page: Page) =>
	page.locator('section[aria-labelledby="answers-heading"] > ol > li');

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

/** The shortnames of the reactions on `thread`'s opening post, through the API. */
async function reactionNames(thread: SeededThread): Promise<string[]> {
	const j = await apiQuery(admin, {
		type: 'attachments',
		subpath: `${thread.subpath}/${thread.shortname}`,
		exact_subpath: true,
		filter_types: ['reaction'],
		limit: 100
	});
	return ((j.records as { shortname: string }[] | undefined) ?? []).map((r) => r.shortname).sort();
}

/** The page has no sideways scroll (the document is no wider than the window). */
async function noSidewaysScroll(page: Page, what: string): Promise<void> {
	const size = await page.evaluate(() => ({
		scrollWidth: document.documentElement.scrollWidth,
		clientWidth: document.documentElement.clientWidth
	}));
	expect(size.scrollWidth, `${what}: no sideways scroll`).toBeLessThanOrEqual(size.clientWidth);
}

/* ------------------------------------------------------------------ a Jawab forum */

test.describe('a Jawab forum', () => {
	test.beforeAll(async () => {
		await setForumLayout(admin, 'jawab');
	});

	test('home: Questions in the header, the order tabs and category select, the heading counts, and the right column', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const seeded = await seedThread(dave, {
			title: `Home question ${RUN}`,
			category: BOARD.key,
			postType: 'question',
			body: `What the home row shows of it ${RUN}.`
		});
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
		await page.goto('/');
		const r = row(page, seeded.title);
		await expect(r).toBeVisible();
		// a list across categories: the row names its category; two lines of the question; who asked
		await expect(r).toContainText(BOARD.name);
		await expect(r).toContainText(`What the home row shows of it ${RUN}.`);
		await expect(r).toContainText(t('jawab.lists.asked'));
		await expect(box(r)).toHaveAttribute('data-box', 'none');
		await expect(box(r)).toHaveText(answers(0));

		// the header: Questions (the home list, current), Following for members, Categories
		const questions = nav(page).getByRole('link', {
			name: t('jawab.shell.questions'),
			exact: true
		});
		await expect(questions).toHaveAttribute('aria-current', 'page');
		await expect(questions).toHaveAttribute('href', '/');
		await expect(
			nav(page).getByRole('link', { name: t('shell.list_following'), exact: true })
		).toBeVisible();
		await expect(
			nav(page).getByRole('link', { name: t('jawab.shell.categories'), exact: true })
		).toHaveAttribute('href', '/categories');
		// the search field, one bell, no rail
		await expect(page.getByRole('search').getByRole('searchbox')).toHaveAttribute(
			'placeholder',
			t('jawab.shell.search_placeholder')
		);
		await expect(bell(page)).toHaveCount(1);
		await expect(rail(page)).toHaveCount(0);

		// the heading: "All questions", "N questions · S% solved" over every category, and Ask a
		// question
		await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(
			t('jawab.lists.all_questions')
		);
		await expect(page.getByTestId('jawab-counts')).toHaveText(/^\d+ questions?\s+·\s+\d+% solved$/);
		await expect(
			page.getByRole('main').getByRole('link', { name: t('jawab.shell.ask'), exact: true })
		).toHaveAttribute('href', '/new');
		// the order tabs: the lists that are not per-member, Active current
		const order = page.getByRole('navigation', { name: t('jawab.lists.order'), exact: true });
		await expect(
			order.getByRole('link', { name: t('jawab.lists.active'), exact: true })
		).toHaveAttribute('aria-current', 'page');
		await expect(
			order.getByRole('link', { name: t('shell.list_top'), exact: true })
		).toHaveAttribute('href', '/top');
		await expect(
			order.getByRole('link', { name: t('shell.list_following'), exact: true })
		).toHaveCount(0);

		// the right column: Your activity, and the categories with their thread counts
		await expect(side(page).getByTestId('jawab-activity')).toContainText(/\d+ questions?/);
		await expect(side(page).getByTestId('jawab-activity')).toContainText(/\d+ answers?/);
		const board = side(page).getByRole('link').filter({ hasText: BOARD.name });
		await expect(board).toHaveAttribute('href', `/c/${BOARD.key}`);
		await expect(board).toContainText(/\d+ threads?/);
		// beside the list from 1100px
		const listBox = (await page.locator('main').boundingBox())!;
		const sideBox = (await side(page).boundingBox())!;
		expect(sideBox.x).toBeGreaterThanOrEqual(listBox.x + listBox.width);
		expect(Math.abs(sideBox.y - listBox.y)).toBeLessThan(40);
		// the slim footer
		await expect(page.locator('footer')).toBeVisible();

		// Top this week keeps its own title, without the questions' counts
		await order.getByRole('link', { name: t('shell.list_top'), exact: true }).click();
		await page.waitForURL((u) => u.pathname === '/top');
		await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(
			t('shell.list_top')
		);
		await expect(page.getByTestId('jawab-counts')).toHaveCount(0);
		await page.goto('/');

		// the category select opens that category's page
		await page
			.getByRole('combobox', { name: t('jawab.lists.category'), exact: true })
			.selectOption(BOARD.key);
		await page.waitForURL((u) => u.pathname === `/c/${BOARD.key}`);
		await expect(row(page, seeded.title)).toBeVisible();
	});

	test('a category page: answer boxes neutral until the answers are counted, then green, outlined or red; the heading and side counts; the sub-forums', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		// in QA: a solved question, an answered one (its comment is no answer), one without
		// answers and a discussion; in SUB, below it: a solved question
		const solved = await seedThread(dave, {
			title: `Solved ${RUN}`,
			category: QA.key,
			postType: 'question'
		});
		const [accepted] = await seedReplies(carol, solved, ['The accepted answer.']);
		await accept(solved, accepted);
		const answered = await seedThread(dave, {
			title: `Answered ${RUN}`,
			category: QA.key,
			postType: 'question'
		});
		const two = await seedReplies(carol, answered, ['The first answer.', 'The second answer.']);
		await seedSideReplies(dave, answered, two[0], ['A comment, not an answer.']);
		const open = await seedThread(dave, {
			title: `Unanswered ${RUN}`,
			category: QA.key,
			postType: 'question'
		});
		const talk = await seedThread(dave, {
			title: `Discussion ${RUN}`,
			category: QA.key,
			replies: ['A reply.']
		});
		const subSolved = await seedThread(dave, {
			title: `Sub solved ${RUN}`,
			category: SUB.key,
			postType: 'question'
		});
		const [subAnswer] = await seedReplies(carol, subSolved, ['The sub-forum answer.']);
		await accept(subSolved, subAnswer);

		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
		// The answers of the page's questions (one aggregation of main replies per scope) wait at
		// this gate, so the boxes can be seen before they are known.
		let release = () => {};
		const gate = new Promise<void>((r) => (release = r));
		let held = 0;
		await page.route(
			(u) => u.pathname.endsWith('/query'),
			async (route) => {
				const body = route.request().postData() ?? '';
				if (/"search":\s*"@subpath:[^"]*@payload\.body\.parent:null/.test(body)) {
					held++;
					await gate;
				}
				await route.fallback();
			}
		);
		try {
			await page.goto(`/c/${QA.key}`);
			await expect(row(page, open.title)).toBeVisible();
			await expect.poll(() => held, { message: 'the answers aggregation was asked' }).toBe(1);
			// unknown answers: neutral, no number, "Counting answers" for screen readers
			for (const title of [open.title, answered.title]) {
				await expect(box(row(page, title))).toHaveAttribute('data-box', 'pending');
				await expect(box(row(page, title))).toContainText(t('jawab.lists.counting'));
				await expect(box(row(page, title))).not.toContainText(/\d/);
			}
			// solved is known from the thread itself; a discussion's replies come with the row
			await expect(box(row(page, solved.title))).toHaveAttribute('data-box', 'accepted');
			await expect(box(row(page, talk.title))).toHaveAttribute('data-box', 'plain');
			await expect(box(row(page, talk.title))).toHaveText(replies(1));
		} finally {
			release();
		}

		// counted: green and ticked when solved, outlined when answered, red without answers
		await expect(box(row(page, solved.title))).toContainText(t('jawab.lists.accepted'));
		await expect(box(row(page, solved.title))).toContainText(answers(1));
		await expect(box(row(page, answered.title))).toHaveAttribute('data-box', 'answered');
		await expect(box(row(page, answered.title))).toHaveText(answers(2));
		await expect(box(row(page, open.title))).toHaveAttribute('data-box', 'none');
		await expect(box(row(page, open.title))).toHaveText(answers(0));
		await expect(box(row(page, talk.title))).toHaveText(replies(1));
		// who acted last: "answered" when every reply is an answer, else "replied" (the answered
		// question's newest reply is Dave's comment)
		await expect(row(page, solved.title)).toContainText(t('jawab.lists.answered'));
		await expect(row(page, answered.title)).toContainText(
			`${USERS.dave.displayname} ${t('jawab.lists.replied')}`
		);
		await expect(row(page, open.title)).toContainText(t('jawab.lists.asked'));
		await expect(row(page, talk.title)).toContainText(t('jawab.lists.replied'));
		// in the category, so no category chip
		await expect(row(page, open.title)).not.toContainText(QA.name);

		// the heading: the name, the questions of QA and SUB (4, 2 solved), Ask a question here,
		// the description and the sub-forums; no order tabs on a category
		const main = page.getByRole('main');
		await expect(main.getByRole('heading', { level: 1 })).toHaveText(QA.name);
		await expect(page.getByTestId('jawab-counts')).toHaveText(
			`${t('jawab.lists.questions', { count: 4, n: '4' })} · ${t('jawab.shell.solved', { n: '50' })}`
		);
		await expect(
			main.getByRole('link', { name: t('jawab.shell.ask'), exact: true })
		).toHaveAttribute('href', `/new?category=${QA.key}`);
		await expect(main.getByText(`${QA.name}: where it happens.`)).toBeVisible();
		const subs = page.getByRole('navigation', { name: t('jawab.lists.subcategories') });
		await expect(subs.getByRole('link', { name: SUB.name })).toHaveAttribute(
			'href',
			`/c/${SUB.key}`
		);
		await expect(page.getByTestId('jawab-order')).toHaveCount(0);
		await expect(
			page.getByRole('combobox', { name: t('jawab.lists.category'), exact: true })
		).toHaveValue(QA.key);
		// the right column: QA's own threads (4) and its own questions' solved share (1 of 3)
		const qa = side(page).getByTestId('jawab-categories').getByRole('link').filter({
			hasText: QA.name
		});
		await expect(qa).toContainText(t('jawab.shell.threads', { count: 4, n: '4' }));
		await expect(qa).toContainText(t('jawab.shell.solved', { n: '33' }));

		// a question's page: "N answers" counts no comment; its side card counts QA and SUB
		await row(page, answered.title).getByRole('link', { name: answered.title }).click();
		await page.waitForURL((u) => u.pathname === answered.url);
		await expect(page.getByTestId('jawab-meta')).toContainText(answers(2));
		await expect(page.getByTestId('jawab-side-counts')).toHaveText(
			`${t('jawab.lists.questions', { count: 4, n: '4' })} · ${t('jawab.shell.solved', { n: '50' })}`
		);
	});

	test("a row's helpful count is read only once the row nears the screen, and once", async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		// oldest first: the far row, the fillers that push it down, then the near row
		const far = await seedThread(dave, {
			title: `Far question ${RUN}`,
			category: LONG.key,
			postType: 'question'
		});
		await seedReaction(carol, USERS.carol, far, HELPFUL);
		for (let i = 1; i <= 24; i++) {
			await seedThread(dave, {
				title: `Filler ${i} ${RUN}`,
				category: LONG.key,
				postType: 'question',
				body: `Filler ${i}: a question between the near row and the far one, long enough to take both lines of the row's excerpt on a desktop screen, and then a few words more.`
			});
		}
		const near = await seedThread(dave, {
			title: `Near question ${RUN}`,
			category: LONG.key,
			postType: 'question'
		});
		await seedReaction(carol, USERS.carol, near, HELPFUL);
		await seedReaction(dave, USERS.dave, near, HELPFUL);

		const height = 720;
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height } });
		// a row's helpful count is its opening post's reactions: an attachments query naming it
		// (the answers aggregation names every row, but it is no attachments query)
		const reads = { near: 0, far: 0 };
		page.on('request', (r) => {
			const body = r.postData() ?? '';
			if (/\/query\b/.test(r.url()) && /"type":\s*"attachments"/.test(body)) {
				if (body.includes(near.shortname)) reads.near++;
				if (body.includes(far.shortname)) reads.far++;
			}
		});
		await page.goto(`/c/${LONG.key}`);

		// the control: the near row's count, read without any scrolling
		const nearRow = row(page, near.title);
		await expect(nearRow).toContainText(reactionName(HELPFUL, 2));
		expect(reads.near).toBeGreaterThan(0);

		// the far row: more than a screen below the one-screen margin, nothing read for it yet
		const farRow = row(page, far.title);
		await expect(farRow).toBeAttached();
		expect(await page.evaluate(() => window.scrollY)).toBe(0);
		const top = (await farRow.boundingBox())!.y;
		expect(top, `the far row starts at ${top}px`).toBeGreaterThan(2 * height + 100);
		await expect(farRow).not.toContainText(reactionName(HELPFUL, 1));
		expect(reads.far).toBe(0);

		// scrolled to: its count comes in
		await farRow.scrollIntoViewIfNeeded();
		await expect(farRow).toContainText(reactionName(HELPFUL, 1));
		expect(reads.far).toBeGreaterThan(0);

		// scrolled away and back: nothing is read again
		const after = { ...reads };
		await page.evaluate(() => window.scrollTo(0, 0));
		await expect(nearRow).toBeInViewport();
		await farRow.scrollIntoViewIfNeeded();
		await expect(farRow).toBeInViewport();
		await page.waitForTimeout(1000);
		expect(reads).toEqual(after);
	});

	test('the thread: the title area, the vote column with Follow, the accepted answer first and in its place, comments open under answers as they come into view (5, then Show N more), none under the question', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		const question = `It stops every evening ${RUN}.`;
		const thread = await seedThread(dave, {
			title: `How do I keep it running ${RUN}`,
			category: BOARD.key,
			postType: 'question',
			body: `${question} What should I check?`
		});
		// The first two answers are short, so the accepted one (the second) and its comments sit
		// within the one-screen margin at the top; the five after them are long, so the last one is
		// far below it.
		const more =
			'This answer goes on for a while, so that the answers take more than a screen between them. ';
		const texts = [1, 2, 3, 4, 5, 6, 7, 8].map((n) =>
			n <= 2 || n === 8
				? `Answer ${n} of 8 ${RUN}.`
				: `Answer ${n} of 8 ${RUN}.\n\n${more.repeat(3)}\n\n${more.repeat(3)}`
		);
		const names = await seedReplies(carol, thread, texts);
		const acceptedName = names[1];
		const lastName = names[7];
		const comments = [1, 2, 3, 4, 5, 6, 7].map((n) => `Comment ${n} of 7 ${RUN}.`);
		await seedSideReplies(dave, thread, acceptedName, comments);
		await seedSideReplies(dave, thread, lastName, [
			`Last comment 1 ${RUN}.`,
			`Last comment 2 ${RUN}.`
		]);
		await accept(thread, acceptedName);

		const height = 720;
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height } });
		await page.goto(thread.url);

		// the title area: the breadcrumb, the title, "Asked · Active · N answers"
		const head = page.getByTestId('jawab-title');
		await expect(head.getByRole('heading', { level: 1 })).toHaveText(thread.title);
		const crumbs = head.getByRole('navigation', { name: t('jawab.thread.breadcrumb') });
		await expect(
			crumbs.getByRole('link', { name: t('jawab.shell.questions'), exact: true })
		).toHaveAttribute('href', '/');
		await expect(crumbs.getByRole('link', { name: BOARD.name, exact: true })).toHaveAttribute(
			'href',
			`/c/${BOARD.key}`
		);
		const meta = page.getByTestId('jawab-meta');
		await expect(meta).toContainText(lead('jawab.thread.asked'));
		await expect(meta).toContainText(lead('jawab.thread.active'));
		await expect(meta).toContainText(answers(8));
		await expect(page.locator('#answers-heading')).toHaveText(answers(8));

		// the question's vote column: the helpful button, the count, "Helpful", and Follow, at the
		// reading start of the question's text
		const first = page.getByTestId('first-post');
		const votes = first.getByTestId('jawab-votes');
		const vote = votes.getByTestId('jawab-vote');
		await expect(vote).toHaveAttribute('aria-pressed', 'false');
		await expect(vote).toHaveAccessibleName(t('jawab.thread.vote_label', { count: 0, n: '0' }));
		await expect(votes.getByTestId('jawab-votes-count')).toHaveText('0');
		await expect(votes).toContainText(t('jawab.thread.helpful'));
		await expect(
			votes.getByRole('button', { name: t('thread.follow'), exact: true })
		).toBeVisible();
		const votesBox = (await votes.boundingBox())!;
		const textBox = (await first.getByText(question).first().boundingBox())!;
		expect(votesBox.x + votesBox.width).toBeLessThanOrEqual(textBox.x);

		// no comments under the question; one comments part per answer in the main list, none on
		// the copy; "Add a comment" under the six answers without comments
		const answerItems = mainList(page);
		await expect(answerItems).toHaveCount(8);
		await expect(first.getByTestId('side-conversation')).toHaveCount(0);
		await expect(page.getByTestId('jawab-comments')).toHaveCount(8);
		await expect(answerItems.getByTestId('jawab-comments')).toHaveCount(8);
		await expect(
			page.getByRole('button', { name: t('jawab.thread.add_comment'), exact: true })
		).toHaveCount(6);
		// Follow is the question's only: the answers' vote columns have none
		await expect(page.getByRole('button', { name: t('thread.follow'), exact: true })).toHaveCount(
			1
		);
		await expect(answerItems.nth(0).getByTestId('jawab-vote')).toBeVisible();

		// the accepted answer first: a copy above the answers, no comments of its own, "7 comments"
		// linking to the original's
		const copy = page.getByTestId('jawab-accepted');
		await expect(copy.getByRole('heading', { level: 3 })).toHaveText(t('jawab.lists.accepted'));
		await expect(copy).toContainText(`Answer 2 of 8 ${RUN}.`);
		await expect(copy.getByTestId('jawab-comments')).toHaveCount(0);
		await expect(copy.getByTestId('side-conversation')).toHaveCount(0);
		const toComments = copy.getByTestId('jawab-accepted-comments');
		await expect(toComments).toHaveText(t('jawab.thread.comments', { count: 7, n: '7' }));
		await expect(toComments).toHaveAttribute('href', `#${acceptedName}`);
		expect((await copy.boundingBox())!.y).toBeLessThan((await answerItems.nth(0).boundingBox())!.y);
		// the copy is no anchor: the original keeps the id
		await expect(page.locator(`[id="${acceptedName}"]`)).toHaveCount(1);

		// the original in its place (second), marked accepted, its comments open: five, then more
		const original = answerItems.nth(1);
		await expect(original.locator(`[id="${acceptedName}"]`)).toContainText(`Answer 2 of 8 ${RUN}.`);
		await expect(original.getByTestId('accepted-label')).toHaveText(t('jawab.lists.accepted'));
		await expect(answerItems.getByTestId('accepted-label')).toHaveCount(1);
		const conversation = original.getByTestId('side-conversation');
		await expect(conversation.getByTestId('reply-card')).toHaveCount(5);
		await expect(conversation).toContainText(comments[4]);
		await expect(conversation).not.toContainText(comments[5]);
		const showMore = original.getByTestId('jawab-more-comments');
		await expect(showMore).toHaveText(t('jawab.thread.more_comments', { count: 2, n: '2' }));

		// the last answer, more than a screen below the one-screen margin: its comments not open
		// yet ("2 comments" offered instead)
		const far = answerItems.nth(7);
		expect(await page.evaluate(() => window.scrollY)).toBe(0);
		const top = (await far.boundingBox())!.y;
		expect(top, `the last answer starts at ${top}px`).toBeGreaterThan(2 * height + 100);
		await expect(far.getByTestId('jawab-comments-toggle')).toHaveText(
			t('jawab.thread.comments', { count: 2, n: '2' })
		);
		await expect(far.getByTestId('side-conversation')).toHaveCount(0);

		// Show 2 more comments: all seven
		await showMore.click();
		await expect(conversation.getByTestId('reply-card')).toHaveCount(7);
		await expect(conversation).toContainText(comments[6]);
		await expect(showMore).toHaveCount(0);

		// scrolled to, the last answer's comments open
		await far.scrollIntoViewIfNeeded();
		await expect(far.getByTestId('side-conversation').getByTestId('reply-card')).toHaveCount(2);
		await expect(far.getByTestId('jawab-comments-toggle')).toHaveCount(0);

		// "7 comments" on the copy lands on the original
		await page.evaluate(() => window.scrollTo(0, 0));
		await toComments.click();
		await expect(page.locator(`[id="${acceptedName}"]`)).toBeInViewport();

		// Follow toggles
		await page.evaluate(() => window.scrollTo(0, 0));
		await votes.getByRole('button', { name: t('thread.follow'), exact: true }).click();
		await expect(
			votes.getByRole('button', { name: t('thread.following'), exact: true })
		).toBeVisible();
	});

	test('comments that open above the screen count as read once scrolled past (an instant jump to the end)', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		// Six long answers, then one comment under each (posted after every answer, so they end the
		// read run): from the top, a jump to the end lands past most of them.
		const long = 'This answer goes on for a while, so that each one takes most of a screen. ';
		const body = (n: number) =>
			`Read answer ${n} ${RUN}.\n\n${long.repeat(5)}\n\n${long.repeat(5)}`;
		const thread = await seedThread(dave, {
			title: `Read past the comments ${RUN}`,
			category: BOARD.key,
			postType: 'question'
		});
		const names = await seedReplies(dave, thread, [1, 2, 3, 4, 5, 6].map(body));
		const comments: string[] = [];
		for (const [i, name] of names.entries())
			comments.push(
				...(await seedSideReplies(dave, thread, name, [`Read comment ${i + 1} ${RUN}.`]))
			);

		// The comments' own reads wait, so a conversation that opens near the end of the jump draws
		// its comments only once the page is already past them, above the screen.
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 720 } });
		await page.route(
			(u) => u.pathname.endsWith('/query'),
			async (route) => {
				const body = route.request().postData() ?? '';
				if (comments.some((c) => body.includes(`"${c}"`)))
					await new Promise((r) => setTimeout(r, 2000));
				await route.fallback();
			}
		);
		await page.goto(thread.url);
		await expect(page.getByTestId('first-post')).toBeVisible();
		await expect(mainList(page)).toHaveCount(6);
		await page.waitForTimeout(1500); // the visit has landed (at the top) and settled
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		// every answer and every comment: those drawn above the screen as well
		await expect.poll(() => readSeen(carol, USERS.carol, thread), { timeout: 25_000 }).toBe(12);
	});

	test('the helpful vote toggles the chosen reaction; Default shows it on the same thread as that reaction; a visitor sees the count alone', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, {
			title: `Vote on it ${RUN}`,
			category: BOARD.key,
			postType: 'question',
			replies: ['An answer under it.']
		});
		const viewport = { width: 1280, height: 800 };
		const page = await signedIn(browser, USERS.carol, { viewport });
		await page.goto(thread.url);
		const first = page.getByTestId('first-post');
		const votes = first.getByTestId('jawab-votes');
		const vote = votes.getByTestId('jawab-vote');
		const count = votes.getByTestId('jawab-votes-count');
		await expect(vote).toHaveAttribute('aria-pressed', 'false');
		await expect(count).toHaveText('0');

		await vote.click();
		await expect(vote).toHaveAttribute('aria-pressed', 'true');
		await expect(vote).toHaveAccessibleName(t('jawab.thread.vote_label', { count: 1, n: '1' }));
		await expect(count).toHaveText('1');
		await expect(vote).not.toHaveAttribute('aria-disabled', 'true');
		// stored as Carol's reaction of the helpful kind on the question, nothing else
		const mine = `${USERS.carol.username}_${HELPFUL}`;
		await expect.poll(() => reactionNames(thread)).toEqual([mine]);
		// the foot's reactions leave the helpful kind to the vote column
		const foot = first.getByRole('group', { name: t('engage.reactions') });
		await expect(
			foot.getByRole('button', { name: new RegExp(`^${t('engage.kind_like')},`) })
		).toBeVisible();
		await expect(
			foot.getByRole('button', { name: new RegExp(`^${t(`engage.kind_${HELPFUL}`)},`) })
		).toHaveCount(0);

		// a visitor: the count, and no button
		const guest = await visitor(browser, { viewport });
		await guest.goto(thread.url);
		const guestVotes = guest.getByTestId('first-post').getByTestId('jawab-votes');
		await expect(guestVotes.getByTestId('jawab-votes-count')).toHaveText('1');
		await expect(guestVotes.getByRole('button')).toHaveCount(0);

		// the forum on Default: the same thread shows the vote as that reaction's chip, with 1
		await setForumLayout(admin, 'default');
		try {
			await page.goto(thread.url);
			await expect(rail(page)).toBeVisible();
			const chip = page
				.getByTestId('first-post')
				.getByRole('group', { name: t('engage.reactions') })
				.getByRole('button', { name: reactionName(HELPFUL, 1), exact: true });
			await expect(chip).toHaveAttribute('aria-pressed', 'true');
			await expect(page.getByTestId('jawab-votes')).toHaveCount(0);
		} finally {
			await setForumLayout(admin, 'jawab');
		}

		// back on Jawab: the vote is still Carol's, and a second click takes it back
		await page.goto(thread.url);
		await expect(vote).toHaveAttribute('aria-pressed', 'true');
		await vote.click();
		await expect(vote).toHaveAttribute('aria-pressed', 'false');
		await expect(count).toHaveText('0');
		await expect.poll(() => reactionNames(thread)).toEqual([]);
	});

	test('a thread that is not a question: "replies" in its row and on its page, "Reply", "posted", and no Accept', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		const talk = await seedThread(dave, { title: `Just talking ${RUN}`, category: BOARD.key });
		await seedReplies(carol, talk, ['One reply.', 'Another reply.']);
		const asked = await seedThread(dave, {
			title: `Asked by Dave ${RUN}`,
			category: BOARD.key,
			postType: 'question'
		});
		await seedReplies(carol, asked, ['An answer Dave may accept.']);
		// the starter of both: the one who may accept an answer
		const page = await signedIn(browser, USERS.dave, { viewport: { width: 1280, height: 800 } });

		await page.goto(`/c/${BOARD.key}`);
		const talkRow = row(page, talk.title);
		await expect(box(talkRow)).toHaveAttribute('data-box', 'plain');
		await expect(box(talkRow)).toHaveText(replies(2));
		await expect(talkRow).toContainText(t('jawab.lists.replied'));
		await expect(box(row(page, asked.title))).toHaveText(answers(1));

		// the control: on his question, Dave may accept the answer
		await page.goto(asked.url);
		await expect(page.getByTestId('reply-card')).toHaveCount(1);
		await expect(page.getByRole('button', { name: t('post.accept'), exact: true })).toHaveCount(1);
		await expect(page.locator('#your-answer')).toHaveText(t('jawab.thread.your_answer'));

		await page.goto(talk.url);
		await expect(page.getByTestId('reply-card')).toHaveCount(2);
		await expect(page.locator('#answers-heading')).toHaveText(replies(2));
		const meta = page.getByTestId('jawab-meta');
		await expect(meta).toContainText(lead('jawab.thread.posted'));
		await expect(meta).toContainText(replies(2));
		await expect(page.getByTestId('first-post').getByTestId('jawab-author')).toContainText(
			lead('jawab.thread.posted_at')
		);
		await expect(page.getByTestId('reply-card').first().getByTestId('jawab-author')).toContainText(
			lead('jawab.thread.replied_at')
		);
		await expect(page.locator('#your-answer')).toHaveText(t('jawab.thread.your_reply'));
		await expect(page.getByTestId('jawab-your-answer')).toContainText(t('jawab.thread.reply_hint'));
		await expect(page.getByRole('button', { name: t('post.accept'), exact: true })).toHaveCount(0);
	});

	test('who acted last on a row: the newest reply\'s author, and "answered" only when every reply is an answer, never beside 0 answers', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		// two answers by Carol, then Dave's comment: the newest reply is a comment
		const commentLast = await seedThread(dave, {
			title: `Newest is a comment ${RUN}`,
			category: BOARD.key,
			postType: 'question'
		});
		const [first] = await seedReplies(carol, commentLast, ['An answer.', 'Another answer.']);
		await seedSideReplies(dave, commentLast, first, ['A comment, posted last.']);
		// answers only, from two people: Carol's is the newest
		const twoPeople = await seedThread(dave, {
			title: `Two people reply ${RUN}`,
			category: BOARD.key,
			postType: 'question'
		});
		await seedReplies(dave, twoPeople, ['Dave goes first.']);
		await seedReplies(carol, twoPeople, ['Carol goes last.']);
		// comments only: the answer they hang under was taken back
		const onlyComments = await seedThread(dave, {
			title: `Only a comment left ${RUN}`,
			category: BOARD.key,
			postType: 'question'
		});
		const [gone] = await seedReplies(carol, onlyComments, ['An answer taken back.']);
		await seedSideReplies(dave, onlyComments, gone, ['A comment left behind.']);
		const r = await apiRequest(admin, 'update', [
			{
				resource_type: 'content',
				subpath: `${onlyComments.subpath}/${onlyComments.shortname}`,
				shortname: gone,
				attributes: { payload: { content_type: 'json', body: { deleted: true } } }
			}
		]);
		expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
		await page.goto(`/c/${BOARD.key}`);
		const last = row(page, commentLast.title);
		await expect(box(last)).toHaveText(answers(2));
		await expect(last).toContainText(`${USERS.dave.displayname} ${t('jawab.lists.replied')}`);
		await expect(last).not.toContainText(t('jawab.lists.answered'));
		const two = row(page, twoPeople.title);
		await expect(box(two)).toHaveText(answers(2));
		await expect(two).toContainText(`${USERS.carol.displayname} ${t('jawab.lists.answered')}`);
		const only = row(page, onlyComments.title);
		await expect(box(only)).toHaveAttribute('data-box', 'none');
		await expect(box(only)).toHaveText(answers(0));
		await expect(only).toContainText(`${USERS.dave.displayname} ${t('jawab.lists.replied')}`);
		await expect(only).not.toContainText(t('jawab.lists.answered'));
	});

	test('the right column on a question: its category, and the related questions that share a word of its title', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		// The titles' only word of three letters or more is this run's own (RUN has digits, so
		// it is no word): only this run's threads can match.
		const kin = await seedThread(dave, {
			title: `${WORD} 2`,
			category: BOARD.key,
			postType: 'question'
		});
		await seedReplies(carol, kin, ['It answers the other one.']);
		const unrelated = await seedThread(dave, { title: `No match ${RUN}`, category: BOARD.key });
		const thread = await seedThread(dave, {
			title: `Is ${WORD} 1 ok?`,
			category: BOARD.key,
			postType: 'question'
		});

		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
		await page.goto(thread.url);
		const right = page.getByTestId('jawab-thread-side');
		// the category: its name (a link), description and "N questions · S% solved"
		await expect(right.getByRole('link', { name: BOARD.name })).toHaveAttribute(
			'href',
			`/c/${BOARD.key}`
		);
		await expect(right).toContainText(`${BOARD.name}: where it happens.`);
		await expect(page.getByTestId('jawab-side-counts')).toHaveText(
			/^\d+ questions?\s+·\s+\d+% solved$/
		);
		// related: the other thread with the word, with its answers; not this one, not the other
		const related = page.getByTestId('jawab-related');
		await expect(related.getByRole('heading', { level: 2 })).toHaveText(t('jawab.thread.related'));
		const links = related.getByRole('link');
		await expect(links).toHaveCount(1);
		await expect(links.first()).toHaveAttribute('href', kin.url);
		await expect(links.first()).toContainText(kin.title);
		await expect(links.first()).toContainText(answers(1));
		await expect(links.filter({ hasText: unrelated.title })).toHaveCount(0);
		// beside the posts from 1100px
		const postBox = (await page.getByTestId('first-post').boundingBox())!;
		expect((await right.boundingBox())!.x).toBeGreaterThanOrEqual(postBox.x + postBox.width);
		// the shell leaves the right column to the thread view
		await expect(side(page)).toHaveCount(0);
	});

	test('keys: j and k move along the rows, o opens one, j and k step its posts, Esc goes back, / searches', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		await seedThread(dave, {
			title: `Keys first ${RUN}`,
			category: BOARD.key,
			postType: 'question'
		});
		const second = await seedThread(dave, {
			title: `Keys second ${RUN}`,
			category: BOARD.key,
			postType: 'question',
			replies: ['The one answer.']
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
		// the newest thread of the board is the first row: the one with an answer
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

	test("search: a row shows the question's snippet and the answers that match, and an answer's link opens it", async ({
		browser
	}) => {
		// A word no other post has, with a digit in it (dmart's search also matches a word without
		// digits loosely), in the question and in one of its answers.
		const word = `qj7${searchLetters()}`;
		const hit = `The ${word} sits in an answer.`;
		const thread = await seedThread(await apiToken(USERS.dave), {
			title: `Search row ${RUN}`,
			category: BOARD.key,
			postType: 'question',
			body: `A question that names ${word} once.`,
			replies: ['A first answer that matches nothing.', hit]
		});
		const page = await visitor(browser, { viewport: { width: 1280, height: 800 } });
		await page.goto(`/search?q=${word}`);
		const r = row(page, thread.title);
		await expect(r).toHaveCount(1);
		await expect(r.getByTestId('hit-snippet')).toContainText(word);
		const hits = r.getByRole('list', { name: t('pages.reply_hits') });
		await expect(hits.getByRole('listitem')).toHaveCount(1);
		await expect(hits).toContainText(hit);
		// the answer's link takes the click, not the row's title link under it
		await hits.getByRole('link', { name: hit }).click();
		await page.waitForURL((u) => u.pathname === thread.url);
		await expect(page.getByTestId('reply-card').filter({ hasText: hit })).toBeVisible();
	});

	test('Arabic on a phone (375px): right to left, the lists row, one bell, the stats under the text, and no sideways scroll on the list, a category and a thread', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, {
			title: `سؤال عن الشبكة ${RUN}`,
			category: BOARD.key,
			postType: 'question',
			body: `تنقطع الشبكة كل مساء، فما الحل؟ ${RUN}`,
			replies: ['أعد تشغيل الموجّه مرتين.']
		});
		const page = await signedIn(browser, USERS.carol, {
			locale: 'ar',
			viewport: { width: 375, height: 812 }
		});
		await page.goto('/');
		await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
		const r = row(page, thread.title);
		await expect(r).toBeVisible();
		await expect(box(r)).toHaveText(t('jawab.lists.answers', { count: 1, n: '1' }, 'ar'));
		await expect(tabBar(page, 'ar')).toHaveCount(0);
		await expect(
			page.getByRole('button', { name: t('common.search', {}, 'ar'), exact: true })
		).toBeVisible();
		await expect(bell(page)).toHaveCount(1);
		await expect(bell(page)).toBeVisible();
		// the lists: a row under the bar, starting at the right edge
		const links = nav(page).getByRole('link');
		await expect(links.first()).toHaveText(t('jawab.shell.questions', {}, 'ar'));
		const firstLink = (await links.nth(0).boundingBox())!;
		const secondLink = (await links.nth(1).boundingBox())!;
		expect(firstLink.x).toBeGreaterThan(secondLink.x);
		// a row's stats go under its text
		const titleBox = (await r.getByRole('link', { name: thread.title }).boundingBox())!;
		expect((await box(r).boundingBox())!.y).toBeGreaterThan(titleBox.y);
		// the right column moves under the list
		await expect(side(page).getByTestId('jawab-categories')).toBeVisible();
		expect((await side(page).boundingBox())!.y).toBeGreaterThan((await r.boundingBox())!.y);
		await noSidewaysScroll(page, 'the list');

		await page.goto(`/c/${BOARD.key}`);
		await expect(row(page, thread.title)).toBeVisible();
		await expect(page.getByTestId('jawab-counts')).toBeVisible();
		await noSidewaysScroll(page, 'a category');

		await page.goto(thread.url);
		const first = page.getByTestId('first-post');
		await expect(first).toBeVisible();
		const reply = page.getByTestId('reply-card');
		await expect(reply).toBeVisible();
		// the vote column is a row: the button at the reading start (the right), then the count
		const votes = first.getByTestId('jawab-votes');
		const voteBox = (await votes.getByTestId('jawab-vote').boundingBox())!;
		const countBox = (await votes.getByTestId('jawab-votes-count').boundingBox())!;
		expect(voteBox.x).toBeGreaterThan(countBox.x);
		expect((await votes.boundingBox())!.height).toBeLessThan(64);
		// the right column under the answers
		const right = page.getByTestId('jawab-thread-side');
		await expect(right).toBeVisible();
		expect((await right.boundingBox())!.y).toBeGreaterThan((await reply.boundingBox())!.y);
		await noSidewaysScroll(page, 'a thread');
	});

	test('Admin › Settings: another helpful kind changes what the vote counts', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		const thread = await seedThread(dave, {
			title: `What counts ${RUN}`,
			category: BOARD.key,
			postType: 'question'
		});
		await seedReaction(dave, USERS.dave, thread, HELPFUL);
		await seedReaction(dave, USERS.dave, thread, 'like');
		await seedReaction(carol, USERS.carol, thread, 'like');

		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });
		await page.goto(thread.url);
		const first = page.getByTestId('first-post');
		const votes = first.getByTestId('jawab-votes');
		const vote = votes.getByTestId('jawab-vote');
		const count = votes.getByTestId('jawab-votes-count');
		const foot = first.getByRole('group', { name: t('engage.reactions') });
		const chips = (kind: string) =>
			foot.getByRole('button', { name: new RegExp(`^${t(`engage.kind_${kind}`)},`) });
		// insightful is helpful: Dave's one; the likes are in the foot
		await expect(count).toHaveText('1');
		await expect(vote).toHaveAttribute('aria-pressed', 'false');
		await expect(chips('like')).toHaveAccessibleName(reactionName('like', 2));
		await expect(chips('like')).toHaveAttribute('aria-pressed', 'true');
		await expect(chips(HELPFUL)).toHaveCount(0);

		const adminPage = await signedIn(browser, USERS.admin, {
			viewport: { width: 1280, height: 900 }
		});
		try {
			await adminPage.goto('/admin/settings');
			const helpful = adminPage.getByRole('group', {
				name: t('customize.helpful_kind'),
				exact: true
			});
			await expect(helpful.getByRole('radio', { name: HELPFUL, exact: true })).toBeChecked();
			// a visually hidden radio under its chip (the chip is what takes the click)
			await helpful.getByRole('radio', { name: 'like', exact: true }).check({ force: true });
			await adminPage.getByRole('button', { name: t('customize.save'), exact: true }).click();
			await expect(toast(adminPage, t('customize.settings_saved'))).toBeVisible();
			expect((await storedFeatures()).helpful_kind).toBe('like');

			// like is helpful now: two votes, one of them Carol's; insightful moves to the foot
			await page.goto(thread.url);
			await expect(count).toHaveText('2');
			await expect(vote).toHaveAttribute('aria-pressed', 'true');
			await expect(vote).toHaveAccessibleName(t('jawab.thread.vote_label', { count: 2, n: '2' }));
			await expect(chips(HELPFUL)).toHaveAccessibleName(reactionName(HELPFUL, 1));
			await expect(chips('like')).toHaveCount(0);
			// and so does the row's helpful count
			await page.goto(`/c/${BOARD.key}`);
			await expect(row(page, thread.title)).toContainText(reactionName('like', 2));
			// a vote now toggles a like: Carol's goes, the rest stay
			await page.goto(thread.url);
			await vote.click();
			await expect(vote).toHaveAttribute('aria-pressed', 'false');
			await expect(count).toHaveText('1');
			await expect
				.poll(() => reactionNames(thread))
				.toEqual([`${USERS.dave.username}_${HELPFUL}`, `${USERS.dave.username}_like`].sort());
		} finally {
			await setHelpfulKind(HELPFUL);
		}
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
			title: `Jawab quick wins ${RUN}`,
			category: QA.key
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
			await page.goto(`/c/${QA.key}`);
			const mute = page.getByTestId('mute-category');
			await expect(mute).toHaveText(t('mutes.mute_category'));
			await mute.click();
			await expect(mute).toHaveText(t('mutes.unmute_category'));
			// stored before the cleanup below, which a late save would otherwise undo
			await expect.poll(() => mutedCategories(carolToken, USERS.carol)).toEqual([QA.key]);
		} finally {
			await clearMutes(carolToken, USERS.carol);
		}
	});
});

/* ------------------------------------------------------------------ a category's own layout */

test.describe('a Default forum with one Jawab category', () => {
	test.beforeAll(async () => {
		await setForumLayout(admin, 'default');
		await setCategoryLayout(admin, OVER.key, 'jawab');
	});
	test.afterAll(async () => {
		await setCategoryLayout(admin, OVER.key, null);
	});

	// The shell's parts (Jawab's header and its right column on lists) are the shell's: inside
	// Default's shell they are not there. The thread view's own right column is the view's
	// (spec §7.3), so it comes with it.
	test("Jawab's rows and thread view inside Default's shell: no Jawab header or list column, and one bell", async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const carol = await apiToken(USERS.carol);
		const excerptText = `What the row shows of it ${RUN}`;
		const thread = await seedThread(dave, {
			title: `Inside ${RUN}`,
			category: OVER.key,
			postType: 'question',
			body: `${excerptText}.`
		});
		await seedReplies(carol, thread, ['An answer inside.']);
		const page = await signedIn(browser, USERS.carol, { viewport: { width: 1280, height: 800 } });

		await page.goto(`/c/${OVER.key}`);
		const r = row(page, thread.title);
		await expect(r).toContainText(excerptText);
		await expect(box(r)).toHaveText(answers(1));
		await expect(
			page.getByRole('main').getByRole('link', { name: t('jawab.shell.ask'), exact: true })
		).toHaveAttribute('href', `/new?category=${OVER.key}`);
		await expect(rail(page)).toBeVisible();
		await expect(nav(page)).toHaveCount(0);
		await expect(side(page)).toHaveCount(0);
		await expect(bell(page)).toHaveCount(1);

		await page.goto(thread.url);
		await expect(page.getByTestId('jawab-title').getByRole('heading', { level: 1 })).toHaveText(
			thread.title
		);
		await expect(page.getByTestId('first-post').getByTestId('jawab-vote')).toBeVisible();
		await expect(page.getByTestId('jawab-thread-side')).toBeVisible();
		await expect(rail(page)).toBeVisible();
		await expect(nav(page)).toHaveCount(0);
		await expect(side(page)).toHaveCount(0);
		await expect(bell(page)).toHaveCount(1);

		// the lists outside the category are the forum's: Default's rows, no answers box
		await page.goto('/latest');
		await expect(row(page, thread.title)).toBeVisible();
		await expect(box(row(page, thread.title))).toHaveCount(0);
		await expect(row(page, thread.title)).not.toContainText(excerptText);
		await expect(page.getByTestId('jawab-counts')).toHaveCount(0);
	});
});

/* ------------------------------------------------------------------ Default untouched */

test.describe('Default loads no Jawab code', () => {
	/**
	 * Jawab's three entry points' chunk files, and every chunk only they reach (its words), from
	 * the Vite manifest of the build under test.
	 */
	function jawabChunks(): { entries: string[]; only: string[] } {
		type Chunk = { file: string; imports?: string[]; isEntry?: boolean; isDynamicEntry?: boolean };
		const manifest = JSON.parse(
			readFileSync(resolve('.svelte-kit/output/client/.vite/manifest.json'), 'utf8')
		) as Record<string, Chunk>;
		const keys = ['shell', 'list', 'thread'].map((n) => `src/lib/layouts/jawab/jawab-${n}.ts`);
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

	test('a Jawab forum requests them, and Default loads none on its home, a category and a thread', async ({
		browser
	}) => {
		const { entries, only } = jawabChunks();
		expect(only).toEqual(expect.arrayContaining(entries));
		const dave = await apiToken(USERS.dave);
		const thread = await seedThread(dave, {
			title: `No code ${RUN}`,
			category: BOARD.key,
			postType: 'question',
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

		// the control: a Jawab forum does ask for its shell, lists and thread
		await setForumLayout(admin, 'jawab');
		try {
			const control = await visitor(browser);
			const asked = requested(control);
			await control.goto('/');
			await expect(nav(control)).toBeVisible();
			await expect(control.getByTestId('thread-row').first()).toBeVisible();
			// a visitor is offered no Ask a question
			await expect(
				control.getByRole('link', { name: t('jawab.shell.ask'), exact: true })
			).toHaveCount(0);
			await control.goto(`/c/${BOARD.key}`);
			await expect(row(control, thread.title)).toBeVisible();
			await control.goto(thread.url);
			await expect(control.getByTestId('jawab-thread-side')).toBeVisible();
			expect(new Set(asked.filter((f) => entries.includes(f)))).toEqual(new Set(entries));
		} finally {
			await setForumLayout(admin, 'default');
		}

		const page = await visitor(browser);
		const seen = requested(page);
		await page.goto('/');
		await expect(page.getByTestId('thread-row').first()).toBeVisible();
		await page.goto(`/c/${BOARD.key}`);
		await expect(row(page, thread.title)).toBeVisible();
		await page.goto(thread.url);
		await expect(page.getByTestId('first-post')).toBeVisible();
		await expect(rail(page)).toBeVisible();
		expect(seen).toEqual([]);
	});
});
