// Daftar (spec §6, §9): what the redesign adds, end to end. Carol reads and Dave posts; both are
// registered once (beforeAll) and every test seeds its own threads, replies and read records
// through dmart's API, so the tests pass in any order, alone or after the v1 specs.
// The forum runs without the montada_follow plugin (features.follow_alerts off). The live
// follow alert (Carol follows, Dave replies, Carol's bell rises live and names Dave) needs that
// plugin and is left for when it exists; until then the owner's reply notification still comes
// from the replying client, which is covered here.
import type { APIResponse, Browser, Locator, Page, Route } from '@playwright/test';
import {
	accountMenu,
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	loginViaUi,
	markdownOf,
	newAppPage,
	pageToken,
	png,
	rail,
	readSeen,
	seedReadRecord,
	seedReplies,
	seedThread,
	t,
	tabBar,
	test,
	tPattern,
	USERS,
	type AppContextOptions,
	type User
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

const randomLetter = () => String.fromCharCode(97 + Math.floor(Math.random() * 26));
/** Eight random lowercase letters (a search word's unique part). */
const searchLetters = () => Array.from({ length: 8 }, randomLetter).join('');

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

/** A page signed in as `user` (password form), on Latest. */
async function signedIn(browser: Browser, user: User, opts: AppContextOptions = {}) {
	const page = await openPage(browser, user.username, opts);
	await loginViaUi(page, user, opts.locale);
	return page;
}

const row = (page: Page, title: string) =>
	page
		.getByTestId('thread-row')
		.filter({ has: page.getByRole('link', { name: title, exact: true }) });
const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const replyCard = (page: Page, text: string) =>
	page.getByTestId('reply-card').filter({ hasText: text });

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

test('a reply makes a read thread bold with "1 new"; reading it and Esc clear both and restore the focus', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `Unread check ${RUN}` });
	// Carol opened the thread before Dave replied
	await seedReadRecord(await apiToken(USERS.carol), USERS.carol, thread, 0);
	const text = 'A reply Carol has not seen yet.';
	await seedReplies(dave, thread, [text]);

	const page = await signedIn(browser, USERS.carol);
	await expect(page).toHaveURL((u) => u.pathname === '/');
	const r = row(page, thread.title);
	const title = r.getByRole('link', { name: thread.title, exact: true });
	await expect(r).toContainText(t('lists.new_replies', { count: 1, n: 1 }));
	await expect(r.getByText(t('lists.unread'), { exact: true })).toHaveCount(1);
	await expect(title).toHaveCSS('font-weight', '600');

	await title.click();
	await page.waitForURL((u) => u.pathname === thread.url);
	await expect(replyCard(page, text)).toBeInViewport();
	// the reply counts as seen after a second on screen; the record is saved a moment later
	const token = await pageToken(page);
	await expect.poll(() => readSeen(token, USERS.carol, thread)).toBe(1);

	await page.keyboard.press('Escape');
	await page.waitForURL((u) => u.pathname === '/');
	await expect(r.getByText(t('lists.unread'), { exact: true })).toHaveCount(0);
	await expect(r).not.toContainText(t('lists.new_replies', { count: 1, n: 1 }));
	await expect(title).toHaveCSS('font-weight', '400');
	// back on the row it was opened from
	await expect(r).toHaveAttribute('aria-current', 'true');
	await expect(title).toBeFocused();
});

test('a thread opens at the first unread reply, the earlier ones folded', async ({ browser }) => {
	const replies = Array.from({ length: 25 }, (_, i) => `Reply ${i + 1} of 25.`);
	const thread = await seedThread(await apiToken(USERS.dave), {
		title: `Opening point ${RUN}`,
		replies
	});
	await seedReadRecord(await apiToken(USERS.carol), USERS.carol, thread, 21);

	const page = await signedIn(browser, USERS.carol);
	await page.goto(thread.url);
	const fold = page.getByRole('button', { name: t('thread.show_earlier', { count: 21, n: 21 }) });
	await expect(fold).toBeVisible();
	await expect(replyCard(page, replies[21])).toBeInViewport();
	await expect(page.getByTestId('reply-card').first()).toContainText(replies[21]);
	await expect(replyCard(page, replies[20])).toHaveCount(0);
	await expect(page.getByTestId('reply-card')).toHaveCount(4);

	// the fold opens on demand, and the first reply takes the focus
	await fold.click();
	await expect(page.getByTestId('reply-card')).toHaveCount(25);
	await expect(replyCard(page, replies[0])).toBeFocused();
});

test('End straight to the bottom of a 20-reply thread reads it all: seen 20, out of Unread', async ({
	browser
}) => {
	const replies = Array.from({ length: 20 }, (_, i) => `Skimmed reply ${i + 1} of 20.`);
	const thread = await seedThread(await apiToken(USERS.dave), {
		title: `Skimmed ${RUN}`,
		replies
	});
	// Carol opened the thread before any reply
	await seedReadRecord(await apiToken(USERS.carol), USERS.carol, thread, 0);

	const page = await signedIn(browser, USERS.carol);
	const latest = async () => {
		await page.goto('/');
		await expect(
			page.getByRole('heading', { level: 1, name: t('shell.list_latest') })
		).toBeVisible();
		await expect(page.getByLabel(t('lists.loading'))).toHaveCount(0);
	};
	await latest();
	await expect(row(page, thread.title)).toContainText(t('lists.new_replies', { count: 20, n: 20 }));

	await page.goto(thread.url);
	await expect(replyCard(page, replies[0])).toBeInViewport();
	// straight to the bottom: the replies in between are on screen for no time at all
	await page.keyboard.press('End');
	await expect(replyCard(page, replies[19])).toBeInViewport();
	await expect(replyCard(page, replies[9])).not.toBeInViewport();
	const token = await pageToken(page);
	await expect.poll(() => readSeen(token, USERS.carol, thread), { timeout: 20_000 }).toBe(20);

	await latest();
	await expect(row(page, thread.title).getByText(t('lists.unread'), { exact: true })).toHaveCount(
		0
	);
	await expect(row(page, thread.title)).not.toContainText(
		t('lists.new_replies', { count: 20, n: 20 })
	);
});

// ── The thread timeline: beside the column on a wide screen, it follows the reading and jumps to
// any post, also one not loaded yet (past the first 20 replies) or folded.
const WIDE = { viewport: { width: 1600, height: 900 } };
const timelineSlider = (page: Page, l: 'en' | 'ar' = 'en') =>
	page.getByRole('slider', { name: t('thread.timeline', {}, l) });
const valueNow = async (page: Page) =>
	Number(await timelineSlider(page).getAttribute('aria-valuenow'));

test('on a wide screen the timeline follows the reading and End jumps to the last post; Escape before the jump calls it off', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `Timeline ${RUN}` });
	const replies = Array.from({ length: 45 }, (_, i) => `Timeline reply ${i + 1} of 45.`);
	const names = await seedReplies(dave, thread, replies);

	const page = await signedIn(browser, USERS.carol, WIDE);
	await page.goto(thread.url);
	const timeline = page.getByTestId('thread-timeline');
	const slider = timelineSlider(page);
	await expect(slider).toHaveAttribute('aria-valuenow', '1');
	await expect(slider).toHaveAttribute('aria-valuemax', '46');
	await expect(timeline).toContainText(t('thread.timeline_position', { n: '1', total: '46' }));
	// on top, the opening post's short date: the thread was made just now (today, or yesterday
	// when the test crosses midnight)
	const shortDate = (d: Date) =>
		new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(d);
	const today = new Date();
	const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
	await expect(timeline.locator('p').first()).toHaveText(
		new RegExp(`^(${shortDate(today)}|${shortDate(yesterday)})$`)
	);
	// a touch drag on the track moves the marker, not the page
	await expect(page.getByTestId('timeline-track')).toHaveCSS('touch-action', 'none');

	// End, then Escape while the keys pause: the jump is off, the marker goes back, and the page
	// stays (no Esc-to-go-back), also once the pause is over
	await slider.focus();
	await page.keyboard.press('End');
	await page.keyboard.press('Escape');
	await expect(slider).toHaveAttribute('aria-valuenow', '1');
	await page.waitForTimeout(600);
	await expect(page).toHaveURL((u) => u.pathname === thread.url && u.hash === '');
	await expect(slider).toHaveAttribute('aria-valuenow', '1');

	// scrolling down moves the marker
	await replyCard(page, replies[9]).evaluate((el) => el.scrollIntoView({ block: 'start' }));
	await expect.poll(() => valueNow(page)).toBeGreaterThanOrEqual(11);

	// End on the slider: the last post, not loaded yet, comes on screen. While its page loads
	// (held back here), the marker stays on it: it never goes back to where the page still is.
	const isQuery = (u: URL) => u.pathname.endsWith('/query');
	const slow = async (route: Route) => {
		await new Promise((r) => setTimeout(r, 1500));
		await route.continue();
	};
	await page.route(isQuery, slow);
	await slider.evaluate((el) => {
		const w = window as unknown as { markerValues: string[] };
		w.markerValues = [];
		new MutationObserver(() => w.markerValues.push(el.getAttribute('aria-valuenow') ?? '')).observe(
			el,
			{ attributeFilter: ['aria-valuenow'] }
		);
	});
	await slider.focus();
	await page.keyboard.press('End');
	await expect(page).toHaveURL((u) => u.hash === `#${names[44]}`);
	await expect(page.getByText(t('front.jump_locating'))).toBeVisible();
	await expect(slider).toHaveAttribute('aria-valuenow', '46', { timeout: 500 });
	// let the held-back requests through (waiting for them, so none is left mid-delay)
	await page.unrouteAll({ behavior: 'wait' });
	await expect(replyCard(page, replies[44])).toBeInViewport();
	await expect(slider).toHaveAttribute('aria-valuenow', '46');
	const values = await page.evaluate(
		() => (window as unknown as { markerValues: string[] }).markerValues
	);
	expect(values, 'the marker showed the jump').toContain('46');
	expect(
		values.filter((v) => v !== '46'),
		'the marker went back during the jump'
	).toEqual([]);
	// a key jump leaves the focus on the slider, so the keys go on moving it
	await expect(slider).toBeFocused();
	await expect(replyCard(page, replies[44])).not.toBeFocused();

	// End again, on the post the hash already names: it scrolls back there, the focus still stays
	// (scrolled to the top first: the window now shows the last replies, under the opening post)
	await page.evaluate(() => window.scrollTo(0, 0));
	await expect.poll(() => valueNow(page)).toBeLessThan(46);
	await page.keyboard.press('End');
	await expect(replyCard(page, replies[44])).toBeInViewport();
	await expect(slider).toHaveAttribute('aria-valuenow', '46');
	await expect(slider).toBeFocused();

	// the jump replaced the hash (no history entry): Back leaves the thread
	await page.goBack();
	await expect(page).toHaveURL((u) => u.pathname === '/');
});

test('dragging the marker jumps on release, Escape or a lost capture cancels a drag, and the same post again still jumps; a press without a drag stays put', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `Timeline drag ${RUN}` });
	const replies = Array.from({ length: 30 }, (_, i) => `Dragged-to reply ${i + 1} of 30.`);
	await seedReplies(dave, thread, replies);

	const page = await signedIn(browser, USERS.carol, WIDE);
	await page.goto(thread.url);
	const timeline = page.getByTestId('thread-timeline');
	const slider = timelineSlider(page);
	const track = page.getByTestId('timeline-track');
	await expect(slider).toHaveAttribute('aria-valuenow', '1');

	/** Presses on the marker, `grab` px below its centre, and drags it to the track's bottom edge. */
	const dragToEnd = async (grab = 0) => {
		const m = (await slider.boundingBox())!;
		const tr = (await track.boundingBox())!;
		const x = m.x + m.width / 2;
		await page.mouse.move(x, m.y + m.height / 2 + grab);
		await page.mouse.down();
		await page.mouse.move(x, tr.y + tr.height, { steps: 5 });
	};

	// a press on the marker off its centre, let go without a move: the marker stays where it is,
	// and nothing jumps (no hash, no scroll, the focus stays on the slider)
	const scrollY = await page.evaluate(() => window.scrollY);
	const box = (await slider.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 15);
	await page.mouse.down();
	await expect(slider).toHaveAttribute('aria-valuenow', '1');
	await page.mouse.up();
	await page.waitForTimeout(500);
	await expect(page).toHaveURL((u) => u.pathname === thread.url && u.hash === '');
	await expect(slider).toHaveAttribute('aria-valuenow', '1');
	await expect(slider).toBeFocused();
	expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);

	// Escape while dragging: the drag ends where it began, and the page stays (no Esc-to-go-back)
	await dragToEnd();
	await expect(timeline).toContainText(t('thread.timeline_position', { n: '31', total: '31' }));
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await expect(page).toHaveURL((u) => u.pathname === thread.url && u.hash === '');
	await expect(slider).toHaveAttribute('aria-valuenow', '1');
	await expect(page.getByTestId('first-post')).toBeInViewport();

	// released at the bottom (the marker grabbed off its centre): the last post, not loaded yet,
	// comes on screen
	await dragToEnd(-15);
	await expect(timeline).toContainText(t('thread.timeline_position', { n: '31', total: '31' }));
	await page.mouse.up();
	await expect(replyCard(page, replies[29])).toBeInViewport();
	await expect(slider).toHaveAttribute('aria-valuenow', '31');
	// a pointer jump hands the focus to the post, as a link does
	await expect(replyCard(page, replies[29])).toBeFocused();

	// the same post again (the hash stays as it is): the page still goes there, focus and all
	await page.evaluate(() => window.scrollTo(0, 0));
	await expect(slider).toHaveAttribute('aria-valuenow', '1');
	await dragToEnd();
	await page.mouse.up();
	await expect(replyCard(page, replies[29])).toBeInViewport();
	await expect(replyCard(page, replies[29])).toBeFocused();

	// the drag loses its pointer capture with the button still down (the window loses the focus,
	// say): the drag ends there without a jump, a move no longer drags, and Escape goes back to the
	// list as usual. (The browser reports the loss at its next frame or pointer event: the move.)
	await page.evaluate(() => window.scrollTo(0, 0));
	await expect(slider).toHaveAttribute('aria-valuenow', '1');
	await track.evaluate((el) =>
		el.addEventListener(
			'pointerdown',
			(e) => ((window as unknown as { pointer: number }).pointer = e.pointerId),
			{ once: true }
		)
	);
	await dragToEnd();
	await expect(timeline).toContainText(t('thread.timeline_position', { n: '31', total: '31' }));
	await track.evaluate((el) =>
		el.releasePointerCapture((window as unknown as { pointer: number }).pointer)
	);
	const tr = (await track.boundingBox())!;
	await page.mouse.move(tr.x + tr.width / 2, tr.y + tr.height / 2);
	await expect(slider).toHaveAttribute('aria-valuenow', '1');
	await page.keyboard.press('Escape');
	await expect(page).toHaveURL((u) => u.pathname === '/');
	await page.mouse.up();
});

test('the timeline sits past the column end: right in English, left in Arabic; none when narrow or without replies', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `Timeline side ${RUN}` });
	await seedReplies(
		dave,
		thread,
		Array.from({ length: 3 }, (_, i) => `Timeline side reply ${i + 1} of 3.`)
	);

	const page = await signedIn(browser, USERS.carol, WIDE);
	await page.goto(thread.url);
	await expect(timelineSlider(page)).toBeVisible();
	const post = (await page.getByTestId('first-post').boundingBox())!;
	const box = (await page.getByTestId('thread-timeline').boundingBox())!;
	expect(box.x).toBeGreaterThanOrEqual(post.x + post.width);

	const ar = await openPage(browser, 'arabic', { ...WIDE, locale: 'ar' });
	await ar.goto(thread.url);
	await expect(timelineSlider(ar, 'ar')).toBeVisible();
	const arPost = (await ar.getByTestId('first-post').boundingBox())!;
	const arBox = (await ar.getByTestId('thread-timeline').boundingBox())!;
	expect(arBox.x + arBox.width).toBeLessThanOrEqual(arPost.x);

	// at 1280px the band is too narrow: no timeline
	const narrow = await openPage(browser, 'narrow');
	await narrow.goto(thread.url);
	await expect(narrow.getByTestId('reply-card')).toHaveCount(3);
	await expect(narrow.getByTestId('thread-timeline')).toBeHidden();

	// a thread without replies has nothing to follow
	const empty = await seedThread(dave, { title: `Timeline none ${RUN}` });
	await page.goto(empty.url);
	await expect(page.getByTestId('first-post')).toBeVisible();
	await expect(page.getByText(t('front.no_replies'), { exact: true })).toBeVisible();
	await expect(page.getByTestId('thread-timeline')).toBeHidden();
});

test('opening at a folded point the marker shows the post being read, and a jump into the fold opens it', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const thread = await seedThread(dave, { title: `Timeline fold ${RUN}` });
	const replies = Array.from({ length: 25 }, (_, i) => `Folded timeline reply ${i + 1} of 25.`);
	const names = await seedReplies(dave, thread, replies);
	await seedReadRecord(await apiToken(USERS.carol), USERS.carol, thread, 21);

	const page = await signedIn(browser, USERS.carol, WIDE);
	await page.goto(thread.url);
	await expect(replyCard(page, replies[21])).toBeInViewport();
	await expect.poll(() => valueNow(page)).toBeGreaterThanOrEqual(23);

	// Home, then two posts on: the third post, folded under "Show 21 earlier replies"
	await timelineSlider(page).focus();
	await page.keyboard.press('Home');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(replyCard(page, replies[1])).toBeInViewport();
	await expect(page).toHaveURL((u) => u.hash === `#${names[1]}`);
	// the marker reads the post jumped to, though the next one starts close below it
	await expect(timelineSlider(page)).toHaveAttribute('aria-valuenow', '3');
	await expect(page.getByTestId('thread-timeline')).toContainText(
		t('thread.timeline_position', { n: '3', total: '26' })
	);
	// the slider keeps the focus after a key jump
	await expect(timelineSlider(page)).toBeFocused();
});

test('the timeline starts afresh in the next thread: a key jump still waiting in the last one is off', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	// the next thread first, so that the one left tops Latest with it just below
	const nextTitle = `Timeline next ${RUN}`;
	const next = await seedThread(dave, { title: nextTitle });
	await seedReplies(dave, next, ['Timeline next reply 1 of 2.', 'Timeline next reply 2 of 2.']);
	const leftTitle = `Timeline left ${RUN}`;
	const left = await seedThread(dave, { title: leftTitle });
	await seedReplies(
		dave,
		left,
		Array.from({ length: 30 }, (_, i) => `Timeline left reply ${i + 1} of 30.`)
	);

	const page = await signedIn(browser, USERS.carol, WIDE);
	const slider = timelineSlider(page);
	const open = (title: string) =>
		row(page, title).getByRole('link', { name: title, exact: true }).click();
	// the next thread once, so its thread and replies are cached: going back to it renders at once,
	// with no loading state in between (the case where the timeline isn't rebuilt by itself)
	await open(nextTitle);
	await expect(slider).toHaveAttribute('aria-valuemax', '3');
	await page.keyboard.press('Escape');
	await expect(page).toHaveURL((u) => u.pathname === '/');

	// End in the thread left, then its Next link within the keys' pause
	await open(leftTitle);
	await expect(page).toHaveURL((u) => u.pathname === left.url);
	await expect(slider).toHaveAttribute('aria-valuemax', '31');
	await slider.focus();
	await page.keyboard.press('End');
	await page.getByRole('link', { name: t('thread.next_thread'), exact: true }).click();
	await expect(page).toHaveURL((u) => u.pathname === next.url);
	await expect(slider).toHaveAttribute('aria-valuemax', '3');

	// a second later the next thread has jumped nowhere, and the marker reads its own reading
	// (the whole thread fits in the window: at its end)
	await page.waitForTimeout(1000);
	await expect(page).toHaveURL((u) => u.pathname === next.url && u.hash === '');
	await expect(slider).toHaveAttribute('aria-valuenow', '3');
});

test('j, j, o opens the second thread; ? shows the shortcuts; j typed in the reply box stays there', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	for (const n of [1, 2, 3]) await seedThread(dave, { title: `Keyboard ${n} ${RUN}` });

	const page = await signedIn(browser, USERS.carol);
	const rows = page.getByTestId('thread-row');
	await expect(row(page, `Keyboard 3 ${RUN}`)).toBeVisible();

	await page.keyboard.press('j');
	await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');
	await page.keyboard.press('j');
	await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
	await expect(rows.nth(0)).not.toHaveAttribute('aria-current');
	// `j` puts the keyboard focus on the row's title
	const focused = page.locator('[data-testid="thread-row"] a:focus');
	await expect(focused).toHaveCount(1);
	const href = (await focused.getAttribute('href'))!;
	const title = (await focused.textContent())!.trim();
	expect(href).toMatch(/^\/t\//);

	await page.keyboard.press('o');
	await page.waitForURL((u) => u.pathname === href);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);

	// `?` shows the shortcut list, and hides it again
	await page.keyboard.press('?');
	const help = page.getByRole('dialog', { name: t('keys.title') });
	await expect(help).toBeVisible();
	await expect(help).toContainText(t('keys.next'));
	await page.keyboard.press('?');
	await expect(help).toBeHidden();

	// `r` opens the reply box; a `j` typed there is text, not "next thread"
	await page.keyboard.press('r');
	const box = page
		.getByRole('region', { name: t('post.reply_composer') })
		.getByRole('textbox', { name: t('post.reply_label'), exact: true });
	await expect(box).toBeFocused();
	await page.keyboard.press('j');
	await expect.poll(() => markdownOf(box)).toBe('j');
	await expect(box).toBeFocused();
	await expect(page).toHaveURL((u) => u.pathname === href);
	await box.fill(''); // leave no unsent draft behind
});

test('the rail lists the categories under "Categories", with no counts', async ({ browser }) => {
	const page = await newAppPage(browser);
	await page.goto('/');
	const section = rail(page).getByRole('region', { name: t('shell.categories'), exact: true });
	await expect(
		section.getByRole('heading', { level: 2, name: t('shell.categories'), exact: true })
	).toBeVisible();
	// a category is just its name: no number shown, and none read aloud
	const general = section.getByRole('link', { name: 'General', exact: true });
	await expect(general).toBeVisible();
	await expect(general).toHaveText('General');
	await page.context().close();
});

test('on a 375px phone the tab bar replaces the rail', async ({ browser }) => {
	const phone = { viewport: { width: 375, height: 812 } };
	const page = await signedIn(browser, USERS.carol, phone);
	const tabs = tabBar(page);
	await expect(tabs).toBeVisible();
	await expect(tabs.getByRole('listitem')).toHaveCount(4);
	await expect(tabs.getByRole('link', { name: t('shell.list_latest'), exact: true })).toBeVisible();
	await expect(tabs.getByRole('link', { name: t('common.search'), exact: true })).toBeVisible();
	await expect(
		tabs.getByRole('link', { name: new RegExp(`^${t('shell.notifications')}\\b`) })
	).toBeVisible();
	await expect(tabs.getByRole('button', { name: t('shell.you'), exact: true })).toBeVisible();
	await expect(rail(page)).toHaveCount(1); // mounted (its bell watches the inbox)…
	await expect(rail(page)).toBeHidden(); // …but not shown

	// a visitor gets Latest, Search and Sign in
	const visitor = await openPage(browser, 'visitor', phone);
	await visitor.goto('/');
	const visitorTabs = tabBar(visitor);
	await expect(visitorTabs.getByRole('listitem')).toHaveCount(3);
	await expect(
		visitorTabs.getByRole('link', { name: t('shell.list_latest'), exact: true })
	).toBeVisible();
	await expect(
		visitorTabs.getByRole('link', { name: t('common.search'), exact: true })
	).toBeVisible();
	await expect(
		visitorTabs.getByRole('link', { name: t('common.sign_in'), exact: true })
	).toBeVisible();
	await expect(rail(visitor)).toBeHidden();
});

test('in Arabic the rail is on the right, and in dark mode the keyboard row stands out without yellow', async ({
	browser
}) => {
	const thread = await seedThread(await apiToken(USERS.dave), { title: `Dark row ${RUN}` });
	const page = await signedIn(browser, USERS.carol, { locale: 'ar' });
	await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
	const width = page.viewportSize()!.width;
	const railBox = (await rail(page).boundingBox())!;
	const mainBox = (await page.locator('main').boundingBox())!;
	expect(Math.abs(railBox.x + railBox.width - width)).toBeLessThanOrEqual(1);
	expect(mainBox.x + mainBox.width).toBeLessThanOrEqual(railBox.x + 1);

	// dark, through the rail's color-scheme menu
	await rail(page)
		.getByRole('button', { name: t('common.theme_toggle', {}, 'ar'), exact: true })
		.click();
	await page.getByRole('menuitem', { name: t('common.theme_dark', {}, 'ar') }).click();
	await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/);

	// The new thread has no replies, so its row's count reads a plain 0, like any other count. The
	// keyboard reaches it: focus its title, then `j` and `k` back (keyboard focus, so the ring shows).
	const target = row(page, thread.title);
	await expect(target).toBeVisible();
	await target.getByRole('link', { name: thread.title, exact: true }).focus();
	await page.keyboard.press('j');
	await page.keyboard.press('k');
	await expect(target).toHaveAttribute('aria-current', 'true');
	await expect(page.locator('[data-testid="thread-row"][aria-current="true"]')).toHaveCount(1);
	const zero = target.getByText(t('front.replies_count', { count: 0, n: '0' }, 'ar'), {
		exact: true
	});
	await expect(zero).toBeAttached();
	const colors = await target.evaluate((el) => {
		const ctx = document.createElement('canvas').getContext('2d')!;
		/** Any computed CSS color as sRGB 0..255 (painted, so oklch and color-mix resolve too). */
		const rgb = (css: string) => {
			ctx.clearRect(0, 0, 1, 1);
			ctx.fillStyle = css;
			ctx.fillRect(0, 0, 1, 1);
			return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
		};
		const style = getComputedStyle(el);
		const title = el.querySelector('a[href^="/t/"]')!;
		const count = el.querySelector('.tabular-nums > span')!;
		const rows = [...document.querySelectorAll('[data-testid="thread-row"]')];
		const neighbour = rows[rows.indexOf(el) + 1] ?? rows[rows.indexOf(el) - 1];
		return {
			row: rgb(style.backgroundColor),
			neighbour: rgb(getComputedStyle(neighbour).backgroundColor),
			pane: rgb(getComputedStyle(el.closest('main')!).backgroundColor),
			text: rgb(getComputedStyle(title).color),
			count: rgb(getComputedStyle(count).color),
			outline: {
				style: style.outlineStyle,
				width: parseFloat(style.outlineWidth),
				color: rgb(style.outlineColor)
			}
		};
	});
	const luminance = (c: number[]) => {
		const [r, g, b] = c.map((v) => {
			const s = v / 255;
			return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const contrast = (a: number[], b: number[]) => {
		const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
		return (hi + 0.05) / (lo + 0.05);
	};
	// a quiet tint of the theme's own surfaces, not the amber highlight (whose blue channel sits
	// far below red and green), dark, and distinct from the rows around it…
	const [r, g, b] = colors.row;
	expect(b).toBeGreaterThanOrEqual(Math.max(r, g) - 8);
	expect(luminance(colors.row)).toBeLessThan(0.2);
	expect(colors.row).not.toEqual(colors.neighbour);
	expect(colors.row).not.toEqual(colors.pane);
	// …with a keyboard focus ring that stands out from it (WCAG 1.4.11, 3:1)…
	expect(colors.outline.style).toBe('solid');
	expect(colors.outline.width).toBeGreaterThanOrEqual(2);
	expect(contrast(colors.outline.color, colors.row)).toBeGreaterThanOrEqual(3);
	// …and text that reads at WCAG AA on it, the reply count included
	expect(contrast(colors.row, colors.text)).toBeGreaterThanOrEqual(4.5);
	expect(contrast(colors.row, colors.count)).toBeGreaterThanOrEqual(4.5);
});

test('an @mention links to the profile, and resting on it shows the profile card', async ({
	browser
}) => {
	const text = `Thanks @${USERS.carol.username} for the idea (${RUN}).`;
	const thread = await seedThread(await apiToken(USERS.dave), {
		title: `Mention card ${RUN}`,
		replies: [text]
	});
	const page = await signedIn(browser, USERS.dave);
	await page.goto(thread.url);
	const mention = replyCard(page, text).getByRole('link', {
		name: `@${USERS.carol.username}`,
		exact: true
	});
	await expect(mention).toHaveAttribute('href', `/u/${USERS.carol.username}`);

	// the card waits a second, then shows the member, described by the link
	const card = page.getByTestId('mention-card');
	await mention.hover();
	await page.waitForTimeout(400);
	await expect(card).toHaveCount(0);
	await page.waitForTimeout(800);
	await expect(card).toBeVisible();
	await expect(card).toHaveAttribute('role', 'tooltip');
	await expect(card).toContainText(USERS.carol.displayname);
	await expect(card).toContainText(`@${USERS.carol.username}`);
	await expect(mention).toHaveAttribute('aria-describedby', (await card.getAttribute('id'))!);

	// Escape closes the card and stays on the thread (it is not "back to the list" then)
	await page.keyboard.press('Escape');
	await expect(card).toHaveCount(0);
	await expect(page).toHaveURL((u) => u.pathname === thread.url);

	// a click opens the profile
	await mention.click();
	await page.waitForURL((u) => u.pathname === `/u/${USERS.carol.username}`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(USERS.carol.displayname);
});

test('in the editor, resting on an @mention shows the profile card', async ({ browser }) => {
	const page = await signedIn(browser, USERS.dave);
	await page.goto('/new?category=general');
	const editor = page.getByRole('textbox', { name: t('post.body'), exact: true });
	const text = `Thanks @${USERS.carol.username} for the idea.`;
	await editor.fill(text);
	// the mention is a chip in the text; it has no address, so it can't leave the unsent draft
	const mention = editor.locator(`a[data-mention="${USERS.carol.username}"]`);
	await expect(mention).toHaveText(`@${USERS.carol.username}`);
	await expect(mention).not.toHaveAttribute('href');

	const card = page.getByTestId('mention-card');
	await mention.hover();
	await expect(card).toBeVisible();
	await expect(card).toContainText(USERS.carol.displayname);

	// Escape closes it, and the draft is still there
	await page.keyboard.press('Escape');
	await expect(card).toHaveCount(0);
	await expect.poll(() => markdownOf(editor)).toBe(text);
});

test('Follow on the thread page lists the thread in Following, and unfollowing takes it out', async ({
	browser
}) => {
	const thread = await seedThread(await apiToken(USERS.dave), { title: `Follow toggle ${RUN}` });
	const page = await signedIn(browser, USERS.carol);
	await page.goto(thread.url);
	const follow = page.getByRole('button', { name: t('thread.follow'), exact: true });
	const following = page.getByRole('button', { name: t('thread.following'), exact: true });
	await expect(follow).toBeEnabled();
	await follow.click();
	await expect(toast(page, t('thread.followed'))).toBeVisible();
	await expect(following).toBeEnabled();

	await rail(page)
		.getByRole('link', { name: t('shell.list_following'), exact: true })
		.click();
	await page.waitForURL((u) => u.pathname === '/following');
	await expect(row(page, thread.title)).toBeVisible();

	await row(page, thread.title).getByRole('link', { name: thread.title, exact: true }).click();
	await page.waitForURL((u) => u.pathname === thread.url);
	await expect(following).toBeEnabled();
	await page.keyboard.press('f'); // the shortcut toggles it back
	await expect(toast(page, t('thread.unfollowed'))).toBeVisible();
	await expect(follow).toBeEnabled();

	// Esc goes back to Following, which no longer lists it
	await page.keyboard.press('Escape');
	await page.waitForURL((u) => u.pathname === '/following');
	await expect(
		page.getByRole('heading', { level: 1, name: t('shell.list_following') })
	).toBeVisible();
	await expect(page.getByLabel(t('lists.loading'))).toHaveCount(0);
	await expect(row(page, thread.title)).toHaveCount(0);
});

test('a new thread with a poll and an image posts with Ctrl+Enter, and its author follows it', async ({
	browser
}) => {
	const page = await signedIn(browser, USERS.carol);
	const title = `Posted with Ctrl+Enter ${RUN}`;
	const body = 'Which of these desk lamps would you buy?';
	const poll = { question: 'Your pick?', options: ['The brass one', 'The white one'] };

	await page.goto('/new?category=general');
	await expect(page.getByRole('heading', { name: t('post.new_thread_title') })).toBeVisible();
	await page.getByLabel(t('post.title'), { exact: true }).fill(title);
	const editor = page.getByRole('textbox', { name: t('post.body'), exact: true });
	await editor.fill(body);
	await page.locator('input[type="file"]').setInputFiles({
		name: 'lamp.png',
		mimeType: 'image/png',
		buffer: png()
	});
	await expect.poll(() => markdownOf(editor)).toMatch(/!\[lamp\]\(pending:\w+\)/);
	// the body is labelled "Content", and the queued image shows inside it, from its thumbnail
	await expect(editor).toHaveAccessibleName('Content');
	const queued = editor.locator('img.cm-md-image');
	await expect(queued).toBeVisible();
	await expect(queued).toHaveAttribute('src', /^blob:/);
	await expect(queued).toHaveAttribute('alt', 'lamp');

	await page.getByRole('button', { name: t('post.poll_add') }).click();
	await page.getByLabel(t('post.poll_question'), { exact: true }).fill(poll.question);
	for (const [i, option] of poll.options.entries()) {
		await page.getByLabel(t('post.poll_option_n', { n: i + 1 }), { exact: true }).fill(option);
	}

	await editor.press('Control+Enter');
	await page.waitForURL(/\/t\/general\//);
	const first = page.getByTestId('first-post');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
	await expect(first).toContainText(body);
	await expect(page.getByRole('region', { name: poll.question })).toBeVisible();
	const img = first.locator('.md img');
	await expect(img).toHaveCount(1);
	await expect
		.poll(() =>
			img.evaluate((i) =>
				(i as HTMLImageElement).complete ? (i as HTMLImageElement).naturalWidth : -1
			)
		)
		.toBe(24);
	// the author follows their own new thread
	await expect(
		page.getByRole('button', { name: t('thread.following'), exact: true })
	).toBeVisible();
	await page.goto('/following');
	await expect(row(page, title)).toBeVisible();
});

async function openReplyBox(browser: Browser, title: string) {
	const thread = await seedThread(await apiToken(USERS.dave), { title: `${title} ${RUN}` });
	const page = await signedIn(browser, USERS.carol);
	await page.goto(thread.url);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(thread.title);
	const box = page
		.getByRole('region', { name: t('post.reply_composer') })
		.getByRole('textbox', { name: t('post.reply_label'), exact: true });
	// the page may not be hydrated yet when the key is first pressed
	await expect(async () => {
		await page.keyboard.press('r');
		await expect(box).toBeFocused({ timeout: 1000 });
	}).toPass();
	return { page, box };
}

test('a photo still being shrunk when the thread is posted goes up with it', async ({
	browser
}) => {
	const page = await signedIn(browser, USERS.carol);
	// decoding (the shrink's first step) takes 1.5 s, as for a large photo on a phone
	await page.addInitScript(() => {
		const real = window.createImageBitmap.bind(window);
		window.createImageBitmap = ((...a: Parameters<typeof createImageBitmap>) =>
			new Promise((r) => setTimeout(() => r(real(...a)), 1500))) as typeof createImageBitmap;
	});
	const title = `Posted while shrinking ${RUN}`;
	await page.goto('/new?category=general');
	await expect(page.getByRole('heading', { name: t('post.new_thread_title') })).toBeVisible();
	await page.getByLabel(t('post.title'), { exact: true }).fill(title);
	const editor = page.getByRole('textbox', { name: t('post.body'), exact: true });
	await editor.fill('The photo below was picked a moment before posting.');
	await page.locator('input[type="file"]').setInputFiles({
		name: 'desk.png',
		mimeType: 'image/png',
		buffer: png()
	});
	await editor.press('Control+Enter');
	await page.waitForURL(/\/t\/general\//);
	const img = page.getByTestId('first-post').locator('.md img');
	await expect(img).toHaveCount(1);
	await expect
		.poll(() =>
			img.evaluate((i) =>
				(i as HTMLImageElement).complete ? (i as HTMLImageElement).naturalWidth : -1
			)
		)
		.toBe(24);
});

test('in a reply box Enter continues and ends a list, Ctrl+B undoes with Ctrl+Z, and a pasted link wraps the selection', async ({
	browser
}) => {
	const { box } = await openReplyBox(browser, 'Typing help');
	await box.fill('- one');
	await box.press('End');
	await box.press('Enter');
	await expect.poll(() => markdownOf(box)).toBe('- one\n- ');
	await box.press('Enter'); // an empty item ends the list
	await expect.poll(() => markdownOf(box)).toBe('- one\n\n');

	await box.fill('word');
	await box.press('Control+a');
	await box.press('Control+b');
	await expect.poll(() => markdownOf(box)).toBe('**word**');
	await box.press('Control+z');
	await expect.poll(() => markdownOf(box)).toBe('word');

	await box.fill('see docs');
	for (let i = 0; i < 4; i++) await box.press('Shift+ArrowLeft'); // selects "docs"
	await box.evaluate((el) => {
		const dt = new DataTransfer();
		dt.setData('text/plain', 'https://example.com');
		el.dispatchEvent(
			new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
		);
	});
	await expect.poll(() => markdownOf(box)).toBe('see [docs](https://example.com)');
	await box.fill(''); // leave no draft behind
});

test('Enter during input-method composition, or with the mention menu open, does not continue a list', async ({
	browser
}) => {
	const { page, box } = await openReplyBox(browser, 'Typing help IME');
	await box.fill('- one');
	await box.press('End');
	await box.evaluate((el) => {
		el.dispatchEvent(
			new KeyboardEvent('keydown', {
				key: 'Enter',
				isComposing: true,
				bubbles: true,
				cancelable: true
			})
		);
	});
	// no list item: the key is left to the editor's own Enter, a plain line break
	await expect.poll(() => markdownOf(box)).toBe('- one\n');

	await box.fill('');
	await box.pressSequentially('- @e2e_da');
	await expect(page.getByRole('option', { name: /e2e_dave/ })).toBeVisible();
	await box.press('Enter');
	await expect.poll(() => markdownOf(box)).toBe('- @e2e_dave ');
	await box.fill('');
});

/**
 * Routes the editor's code to `handler`; every other chunk passes unchanged. CodeMirror comes in
 * a chunk of its own named by its hash alone, so it is told apart by what it holds: the
 * live-preview classes (`cm-md-`).
 */
async function routeEditorCode(
	page: Page,
	handler: (route: Route, response: APIResponse) => Promise<void>
): Promise<void> {
	await page.route('**/_app/immutable/chunks/*.js', async (route) => {
		const response = await route.fetch();
		if ((await response.text()).includes('cm-md-')) await handler(route, response);
		else await route.fulfill({ response });
	});
}

test('the editor library loads only when an editor opens', async ({ browser }) => {
	const thread = await seedThread(await apiToken(USERS.dave), { title: `Lazy editor ${RUN}` });
	const page = await signedIn(browser, USERS.carol);
	const loaded: string[] = [];
	await routeEditorCode(page, async (route, response) => {
		loaded.push(route.request().url());
		await route.fulfill({ response });
	});
	await page.goto(thread.url);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(thread.title);
	const composer = page.getByRole('region', { name: t('post.reply_composer') });
	const open = composer.getByRole('button', { name: t('post.reply_placeholder') });
	await expect(open).toBeVisible();
	expect(loaded).toEqual([]);

	await open.click();
	await expect(
		composer.getByRole('textbox', { name: t('post.reply_label'), exact: true })
	).toBeVisible();
	expect(loaded).toHaveLength(1);
	await page.unrouteAll({ behavior: 'wait' });
});

/** A thread with one reply to quote, open as Carol, with `handler` given the editor's code. */
async function threadWithEditorRoute(
	browser: Browser,
	title: string,
	quoted: string,
	handler: (route: Route, response: APIResponse) => Promise<void>
) {
	const thread = await seedThread(await apiToken(USERS.dave), {
		title: `${title} ${RUN}`,
		replies: [quoted]
	});
	const page = await signedIn(browser, USERS.carol);
	await routeEditorCode(page, handler);
	await page.goto(thread.url);
	await expect(replyCard(page, quoted)).toBeVisible();
	const composer = page.getByRole('region', { name: t('post.reply_composer') });
	const box = composer.getByRole('textbox', { name: t('post.reply_label'), exact: true });
	return { page, composer, box };
}

test('a quote made while the editor loads lands in it', async ({ browser }) => {
	const quoted = 'A reply quoted while the editor loads';
	const { page, composer, box } = await threadWithEditorRoute(
		browser,
		'Quote while loading',
		quoted,
		async (route, response) => {
			await new Promise((done) => setTimeout(done, 1500));
			await route.fulfill({ response });
		}
	);
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	// the frame and the toolbar show at once; the buttons wait for the editor
	const bold = composer.getByRole('button', {
		name: t('post.editor_with_keys', { name: t('post.editor_bold'), keys: '\u2068Ctrl+B\u2069' })
	});
	await expect(bold).toBeDisabled();
	await expect(box).toHaveCount(0);

	await replyCard(page, quoted)
		.getByRole('button', { name: t('post.quote') })
		.click();
	await expect.poll(() => markdownOf(box)).toMatch(new RegExp(`^> ${quoted}`));
	await expect(box).toBeFocused();
	await expect(bold).toBeEnabled();
	await page.unrouteAll({ behavior: 'wait' });
	await box.fill(''); // leave no unsent draft behind
});

test('a failed editor load shows a retry and keeps the draft', async ({ browser }) => {
	const quoted = 'A reply quoted while the editor fails';
	const { page, composer, box } = await threadWithEditorRoute(
		browser,
		'Editor load fails',
		quoted,
		(route) => route.abort()
	);
	await replyCard(page, quoted)
		.getByRole('button', { name: t('post.quote') })
		.click();
	await expect(composer.getByText(t('post.editor_load_failed'))).toBeVisible();
	await expect(box).toHaveCount(0);

	await page.unrouteAll({ behavior: 'wait' });
	await composer.getByRole('button', { name: t('common.retry'), exact: true }).click();
	await expect(box).toBeVisible();
	await expect(composer.getByText(t('post.editor_load_failed'))).toHaveCount(0);
	await expect.poll(() => markdownOf(box)).toMatch(new RegExp(`^> ${quoted}`));
	// the keyboard lands in the editor once it's there, not on the page
	await expect(box).toBeFocused();
	await box.fill(''); // leave no unsent draft behind
});

test('a reply box that fails to load says so, and Retry brings it', async ({ browser }) => {
	const thread = await seedThread(await apiToken(USERS.dave), { title: `Parts fail ${RUN}` });
	const page = await signedIn(browser, USERS.carol);
	// the reply box's own code (its chunk names the composer region) fails once
	await page.route('**/_app/immutable/chunks/*.js', async (route) => {
		const response = await route.fetch();
		if ((await response.text()).includes('post.reply_composer')) await route.abort();
		else await route.fulfill({ response });
	});
	await page.goto(thread.url);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(thread.title);
	const notice = page.getByTestId('parts-load-failed');
	await expect(notice).toContainText(t('post.editor_load_failed'));
	const composer = page.getByRole('region', { name: t('post.reply_composer') });
	await expect(composer).toHaveCount(0);

	await page.unrouteAll({ behavior: 'wait' });
	await notice.getByRole('button', { name: t('common.retry'), exact: true }).click();
	await expect(composer).toBeVisible();
	await expect(notice).toHaveCount(0);
});

test('on the new-thread page, a retry that loads the editor puts the keyboard in it', async ({
	browser
}) => {
	const page = await signedIn(browser, USERS.carol);
	await routeEditorCode(page, (route) => route.abort());
	await page.goto('/new?category=general');
	await expect(page.getByText(t('post.editor_load_failed'))).toBeVisible();
	await page.unrouteAll({ behavior: 'wait' });
	await page.getByRole('button', { name: t('common.retry'), exact: true }).click();
	const editor = page.getByRole('textbox', { name: t('post.body'), exact: true });
	await expect(editor).toBeVisible();
	await expect(editor).toBeFocused();
});

test('when a retry fails too, the button reloads the page', async ({ browser }) => {
	const quoted = 'A reply quoted while the editor stays gone';
	const { page, composer, box } = await threadWithEditorRoute(
		browser,
		'Editor load fails twice',
		quoted,
		(route) => route.abort()
	);
	await replyCard(page, quoted)
		.getByRole('button', { name: t('post.quote') })
		.click();
	const retry = composer.getByRole('button', { name: t('common.retry'), exact: true });
	await retry.click();
	const reload = composer.getByRole('button', { name: t('post.editor_reload'), exact: true });
	await expect(reload).toBeVisible();
	await expect(retry).toHaveCount(0);
	await expect(composer.getByText(t('post.editor_load_failed'))).toBeVisible();
	await expect(box).toHaveCount(0);

	// the quote is an unsent draft, so the browser asks before leaving
	await page.unrouteAll({ behavior: 'wait' });
	const asked: string[] = [];
	page.on('dialog', (d) => {
		asked.push(d.type());
		void d.accept();
	});
	await page.evaluate(() => ((window as { beforeReload?: boolean }).beforeReload = true));
	await Promise.all([page.waitForEvent('load'), reload.click()]);
	expect(asked).toEqual(['beforeunload']);
	expect(await page.evaluate(() => (window as { beforeReload?: boolean }).beforeReload)).toBe(
		undefined
	);
	await expect(replyCard(page, quoted)).toBeVisible();
});

test("with follow alerts off, a reply still notifies the thread's owner", async ({ browser }) => {
	const thread = await seedThread(await apiToken(USERS.carol), { title: `Owner notice ${RUN}` });
	const owner = await signedIn(browser, USERS.carol);
	const replier = await signedIn(browser, USERS.dave);
	const text = `Dave answers the owner (${RUN}).`;

	await replier.goto(thread.url);
	const composer = replier.getByRole('region', { name: t('post.reply_composer') });
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	await composer.getByRole('textbox', { name: t('post.reply_label'), exact: true }).fill(text);
	await composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(toast(replier, t('post.reply_posted'))).toBeVisible();

	// the owner's bell counts it live, and the inbox names the reply and its author
	await expect(owner.getByTestId('notification-bell')).toHaveAccessibleName(
		tPattern('engage.bell_unread', ['n'])
	);
	await owner.goto('/notifications');
	const item = owner.getByRole('listitem').filter({ hasText: text });
	await expect(item).toHaveCount(1);
	await expect(item).toContainText(`${USERS.dave.displayname} ${t('engage.notif_reply')}`);
});

test('search lists a reply hit under its thread row', async ({ browser }) => {
	// A word no other post has, unrelated to RUN, with a digit in it: dmart's search also matches
	// a word without digits loosely (shared runs of letters), and every title of this run ends in
	// RUN, which is sometimes all letters. The assertions stay on the target thread's row.
	const word = `qk7${searchLetters()}`;
	const hit = `The ${word} lives on an island.`;
	const thread = await seedThread(await apiToken(USERS.dave), {
		title: `Search target ${RUN}`,
		replies: ['A first reply that matches nothing.', hit]
	});

	const page = await openPage(browser, 'visitor');
	await page.goto(`/search?q=${word}`);
	const r = row(page, thread.title);
	await expect(r).toHaveCount(1);
	const hits = r.getByRole('list', { name: t('pages.reply_hits') });
	await expect(hits.getByRole('listitem')).toHaveCount(1);
	await expect(hits).toContainText(hit);
	await hits.getByRole('link', { name: hit }).click();
	await page.waitForURL((u) => u.pathname === thread.url);
	await expect(replyCard(page, hit)).toBeVisible();
});

test('the back office reads follow alerts off and offers the Daftar preset', async ({
	adminPage
}) => {
	borrow('admin', adminPage);
	await adminPage.goto('/admin');
	await expect(adminPage.getByTestId('follow-alerts-tile')).toHaveText(
		new RegExp(`^${t('followstatus.tile_label')}\\s*${t('followstatus.tile_off')}$`)
	);

	await adminPage.goto('/admin/theme');
	const presets = adminPage.getByRole('region', { name: t('customize.presets') });
	await expect(
		presets.getByRole('button', { name: new RegExp(`^${t('customize.preset_daftar')}\\b`) })
	).toBeVisible();
	await expect(adminPage.getByLabel(t('theme2.reading_font'), { exact: true })).toBeVisible();
});

test('the back office has its own rail at the start edge, and a row of links on phones', async ({
	adminPage
}) => {
	borrow('admin', adminPage);
	await adminPage.goto('/admin/settings');
	const bar = adminPage.getByTestId('admin-rail');
	await expect(bar).toBeVisible();
	await expect(bar).toHaveAccessibleName(t('common.admin_title'));
	await expect(
		bar.getByRole('link', { name: t('common.nav_settings'), exact: true })
	).toHaveAttribute('aria-current', 'page');
	await expect(
		bar.getByRole('link', { name: t('common.back_to_forum'), exact: true })
	).toBeVisible();
	// pinned to the start edge, 236px wide from 1024px, the main column beside it
	const barBox = (await bar.boundingBox())!;
	const mainBox = (await adminPage.locator('main').boundingBox())!;
	expect(barBox.x).toBeLessThanOrEqual(1);
	expect(Math.round(barBox.width)).toBe(236);
	expect(mainBox.x).toBeGreaterThanOrEqual(barBox.x + barBox.width - 1);

	// the account menu offers the forum here, not the admin area
	await accountMenu(adminPage).click();
	await expect(
		adminPage.getByRole('menuitem', { name: t('common.forum'), exact: true })
	).toBeVisible();
	await expect(
		adminPage.getByRole('menuitem', { name: t('common.admin'), exact: true })
	).toHaveCount(0);
	await adminPage.keyboard.press('Escape');

	// on a phone the rail gives way to a top row and a sideways row of links; nothing overflows
	await adminPage.setViewportSize({ width: 375, height: 812 });
	await expect(bar).toBeHidden();
	const links = adminPage.getByRole('navigation', { name: t('common.admin_title'), exact: true });
	await expect(
		links.getByRole('link', { name: t('common.nav_settings'), exact: true })
	).toHaveAttribute('aria-current', 'page');
	await expect(accountMenu(adminPage)).toBeVisible();
	expect(await adminPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		375
	);
});

test('the new-thread toolbar writes a heading, a table and a numbered list, the heading formatted in place; replies keep the basic toolbar', async ({
	browser
}) => {
	const page = await signedIn(browser, USERS.carol);
	await page.goto('/new?category=general');
	const editor = page.getByRole('textbox', { name: t('post.body'), exact: true });
	const bar = page.getByRole('toolbar', { name: t('post.editor_toolbar') });

	const headingBtn = bar.getByRole('button', { name: t('post.editor_heading'), exact: true });
	const helpBtn = bar.getByRole('button', { name: t('post.editor_help') });
	// the full toolbar is one row on a desktop viewport
	const [h, q] = [await headingBtn.boundingBox(), await helpBtn.boundingBox()];
	expect(Math.abs(h!.y - q!.y)).toBeLessThan(2);
	await editor.fill('Ingredients');
	await headingBtn.click();
	await page.getByRole('menuitem', { name: t('post.editor_heading_2'), exact: true }).click();
	await expect.poll(() => markdownOf(editor)).toBe('## Ingredients');
	// the menu hands focus back to the editor, so typing lands there, not on a shortcut
	await expect(editor).toBeFocused();
	await page.keyboard.type('!');
	await expect.poll(() => markdownOf(editor)).toBe('## Ingredients!');

	await editor.press('End');
	await bar.getByRole('button', { name: t('post.editor_table'), exact: true }).click();
	await expect.poll(() => markdownOf(editor)).toMatch(/\| Column 1 \| Column 2 \|/);

	await editor.press('Control+End');
	await editor.pressSequentially('Eggs');
	await bar
		.getByRole('button', {
			name: t('post.editor_with_keys', {
				name: t('post.editor_numbered'),
				keys: '\u2068Ctrl+Shift+7\u2069'
			})
		})
		.click();
	await editor.press('End');
	await editor.press('Enter');
	await expect.poll(() => markdownOf(editor)).toMatch(/1\. Eggs\n2\. $/);

	// with the caret on another line, the heading shows as one, without its `## `
	await expect(editor.locator('.cm-md-h2')).toHaveText('Ingredients!');

	await bar.getByRole('button', { name: t('post.editor_help') }).click();
	await expect(page.getByRole('dialog')).toContainText('<mark>text</mark>');
	await editor.click();
	await expect(editor).toBeFocused();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await editor.fill('');

	// a reply box: the seven basic buttons only
	const { page: replyPage } = await openReplyBox(browser, 'Basic bar');
	const replyBar = replyPage
		.getByRole('region', { name: t('post.reply_composer') })
		.getByRole('toolbar', { name: t('post.editor_toolbar') });
	await expect(replyBar.getByRole('button')).toHaveCount(7);
	await expect(replyBar.getByRole('button', { name: t('post.editor_table') })).toHaveCount(0);
});

test('in Arabic the new-thread toolbar runs from the right', async ({ browser }) => {
	const page = await signedIn(browser, USERS.carol, { locale: 'ar' });
	await page.goto('/new?category=general');
	const bar = page.getByRole('toolbar', { name: t('post.editor_toolbar', {}, 'ar') });
	const heading = await bar
		.getByRole('button', { name: t('post.editor_heading', {}, 'ar'), exact: true })
		.boundingBox();
	const help = await bar
		.getByRole('button', { name: t('post.editor_help', {}, 'ar') })
		.boundingBox();
	expect(heading!.x).toBeGreaterThan(help!.x);
	expect(Math.abs(heading!.y - help!.y)).toBeLessThan(2);
});

/* ------------------------------------------------------------------ format in place */

const lineText = (line: Locator) => line.evaluate((el) => (el as HTMLElement).innerText);

test("marks hide off the caret's line and come back on it", async ({ browser }) => {
	const { box } = await openReplyBox(browser, 'Marks hide');
	await box.fill('');
	await box.pressSequentially('**bold**');
	await box.press('Enter');
	await box.pressSequentially('next');
	const first = box.locator('.cm-line').first();
	await expect(first.locator('.cm-md-strong')).toHaveText('bold');
	expect(await lineText(first)).not.toContain('**');
	await box.press('ArrowUp');
	await expect.poll(() => lineText(first)).toContain('**bold**');
	await expect.poll(() => markdownOf(box)).toBe('**bold**\nnext');
	await box.fill('');
});

test('a heading is bigger than the text under it', async ({ browser }) => {
	const { box } = await openReplyBox(browser, 'Heading size');
	await box.fill('');
	await box.pressSequentially('## Title');
	await box.press('Enter');
	await box.press('Enter');
	await box.pressSequentially('x');
	const size = (sel: string) =>
		box
			.locator(sel)
			.first()
			.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
	const heading = await size('.cm-md-h2');
	const lines = box.locator('.cm-line');
	const body = await lines.nth(2).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
	expect(heading).toBeGreaterThan(body);
	await box.fill('');
});

test('the box direction follows the first letter', async ({ browser }) => {
	const { box } = await openReplyBox(browser, 'Direction');
	const dir = () => box.evaluate((el) => getComputedStyle(el).direction);
	await box.fill('مرحبا بكم');
	await expect.poll(dir).toBe('rtl');
	await box.fill('Hello');
	await expect.poll(dir).toBe('ltr');
	await box.fill('');
});

test('in an Arabic reply a code block still reads left to right', async ({ browser }) => {
	const { box } = await openReplyBox(browser, 'Code direction');
	await box.fill('مرحبا\n\n```\nlet x = 1;\n```\n\nx');
	await box.press('Control+End'); // the caret off the code
	const style = (el: Element) => {
		const s = getComputedStyle(el);
		return { direction: s.direction, left: s.paddingLeft, right: s.paddingRight };
	};
	expect((await box.evaluate(style)).direction).toBe('rtl');
	const code = box.locator('.cm-md-codeblock').filter({ hasText: 'let x = 1;' });
	expect((await code.evaluate(style)).direction).toBe('ltr');
	// `let` before `;`, and the line starts on the left, as the post's code does
	const layout = await code.evaluate((el) => {
		const leftOf = (ch: string) => {
			const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			for (let n = walker.nextNode(); n; n = walker.nextNode()) {
				const i = (n.textContent ?? '').indexOf(ch);
				if (i < 0) continue;
				const range = document.createRange();
				range.setStart(n, i);
				range.setEnd(n, i + 1);
				return range.getBoundingClientRect().left;
			}
			return NaN;
		};
		const box = el.getBoundingClientRect();
		return {
			l: leftOf('l'),
			semicolon: leftOf(';'),
			start: box.left + parseFloat(getComputedStyle(el).paddingLeft)
		};
	});
	expect(layout.semicolon).toBeGreaterThan(layout.l);
	expect(Math.abs(layout.l - layout.start)).toBeLessThan(4);
	// a line's padding is the same on both sides, so right-to-left isn't shifted
	const line = box.locator('.cm-line').first();
	const { left, right } = await line.evaluate(style);
	expect(left).toBe(right);
	await box.fill('');
});

test('Ctrl+Enter in a reply box posts once', async ({ browser }) => {
	const { page, box } = await openReplyBox(browser, 'Post once');
	const text = `Posted by the chord ${RUN}`;
	await box.fill(text);
	let posts = 0;
	page.on('request', (r) => {
		if (r.method() !== 'POST' || !r.url().endsWith('/managed/request')) return;
		const body = r.postData() ?? '';
		// the reply itself, not the owner's notification that quotes it
		if (
			body.includes('"create"') &&
			body.includes('"schema_shortname":"reply"') &&
			body.includes(text)
		)
			posts++;
	});
	await box.press('Control+Enter');
	await expect(toast(page, t('post.reply_posted'))).toBeVisible();
	await expect(replyCard(page, text)).toBeVisible();
	await page.waitForTimeout(500);
	expect(posts).toBe(1);
});

test('Escape in the mention list closes it and stays on the page', async ({ browser }) => {
	const { page, box } = await openReplyBox(browser, 'Escape mention');
	await box.fill('');
	await box.pressSequentially('@e2e_da');
	const list = page.getByRole('listbox');
	await expect(list).toBeVisible();
	const url = page.url();
	await box.press('Escape');
	await expect(list).toHaveCount(0);
	expect(page.url()).toBe(url);
	await expect.poll(() => markdownOf(box)).toBe('@e2e_da');
	await box.fill('');
});

test('the typing aids stay on', async ({ browser }) => {
	const { box } = await openReplyBox(browser, 'Typing aids');
	await expect(box).toHaveAttribute('spellcheck', 'true');
	await expect(box).toHaveAttribute('autocorrect', 'on');
	await expect(box).toHaveAttribute('autocapitalize', 'sentences');
	// Safari's inline predictive text; the page is still never machine-translated
	await expect(box).toHaveAttribute('writingsuggestions', 'true');
	await expect(box).toHaveAttribute('translate', 'no');
});

test('pasted rich text arrives as plain text', async ({ browser }) => {
	const { box } = await openReplyBox(browser, 'Rich paste');
	await box.fill('');
	await box.evaluate((el) => {
		const dt = new DataTransfer();
		dt.setData('text/html', '<b>hi</b>');
		dt.setData('text/plain', 'hi');
		el.dispatchEvent(
			new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
		);
	});
	await expect.poll(() => markdownOf(box)).toBe('hi');
	await box.fill('');
});

test('Ctrl+B then Ctrl+Z is one undo step and brings the selection back', async ({ browser }) => {
	const { box } = await openReplyBox(browser, 'Undo one step');
	await box.fill('word');
	await box.press('Shift+Home');
	await box.press('Control+b');
	await expect.poll(() => markdownOf(box)).toBe('**word**');
	await box.press('Control+z');
	await expect.poll(() => markdownOf(box)).toBe('word');
	await box.pressSequentially('X'); // replaces the selection, so it was restored
	await expect.poll(() => markdownOf(box)).toBe('X');
	await box.fill('');
});

test('clicking a link or a mention chip in the box does not navigate', async ({ browser }) => {
	const { page, box } = await openReplyBox(browser, 'No navigation');
	const text = `see [docs](https://example.com) and @${USERS.carol.username}`;
	await box.fill(text);
	await box.press('Enter'); // the caret leaves the line, so the marks hide
	const url = page.url();
	let opened = 0; // a target=_blank link would open a page without changing this one's URL
	page.context().on('page', () => opened++);
	page.on('popup', () => opened++);
	const link = box.locator('.cm-md-link');
	await expect(link).toHaveText('docs');
	await link.click();
	await box.locator('.cm-md-mention').click();
	await page.waitForTimeout(500);
	expect(page.url()).toBe(url);
	expect(opened).toBe(0);
	await expect.poll(() => markdownOf(box)).toBe(text + '\n');
	await box.fill('');
});

test('in an empty reply box a click near the bottom focuses the editor', async ({ browser }) => {
	const { page, box } = await openReplyBox(browser, 'Click bottom');
	await page.keyboard.press('Escape');
	await page.getByRole('heading', { level: 1 }).click();
	await expect(box).not.toBeFocused();
	// the whole editor box, not the content (which would shrink with the bug)
	const frame = box.locator('xpath=ancestor::*[contains(@class,"cm-editor")]');
	const area = await frame.boundingBox();
	await page.mouse.click(area!.x + area!.width / 2, area!.y + area!.height - 6);
	await expect(box).toBeFocused();
});

test('the edit box holds the exact Markdown, and saving unchanged keeps it', async ({
	browser
}) => {
	const text = '1. a\n1. b  \nc';
	const thread = await seedThread(await apiToken(USERS.dave), { title: `Exact edit ${RUN}` });
	const page = await signedIn(browser, USERS.carol);
	await page.goto(thread.url);
	const composer = page.getByRole('region', { name: t('post.reply_composer') });
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	await composer.getByRole('textbox', { name: t('post.reply_label'), exact: true }).fill(text);
	await composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(toast(page, t('post.reply_posted'))).toBeVisible();
	const card = page.getByTestId('reply-card').filter({ has: page.locator('.md li') });
	await card.getByRole('button', { name: t('post.more_actions') }).click();
	await page.getByRole('menuitem', { name: t('common.edit') }).click();
	const edit = card.getByRole('textbox', { name: t('post.body'), exact: true });
	await expect(edit).toBeVisible();
	await expect.poll(() => markdownOf(edit)).toBe(text);
	await card.getByRole('button', { name: t('common.save') }).click();
	await expect(toast(page, t('post.edit_saved'))).toBeVisible();
	await expect(card.locator('.md li')).toHaveCount(2);
	await expect(card.locator('.md br')).toHaveCount(1);
	// the stored body is the same text, character for character: reloaded, Edit holds it again
	// (the rendering alone can't tell: `b\nc` also breaks the line, and `2.` numbers like `1.`)
	await page.reload();
	const again = page.getByTestId('reply-card').filter({ has: page.locator('.md li') });
	await expect(again.locator('.md li')).toHaveCount(2);
	await again.getByRole('button', { name: t('post.more_actions') }).click();
	await page.getByRole('menuitem', { name: t('common.edit') }).click();
	const reopened = again.getByRole('textbox', { name: t('post.body'), exact: true });
	await expect(reopened).toBeVisible();
	await expect.poll(() => markdownOf(reopened)).toBe(text);
	await again.getByRole('button', { name: t('common.cancel') }).click();
});

test('editing a post whose image no longer loads leaves its text as it was', async ({
	browser
}) => {
	const text = `before\n![lamp](/missing-${RUN}.png)\nafter`;
	const thread = await seedThread(await apiToken(USERS.carol), {
		title: `Broken image ${RUN}`,
		replies: [text]
	});
	const page = await signedIn(browser, USERS.carol);
	await page.goto(thread.url);
	const card = replyCard(page, 'before');
	await card.getByRole('button', { name: t('post.more_actions') }).click();
	await page.getByRole('menuitem', { name: t('common.edit') }).click();
	const edit = card.getByRole('textbox', { name: t('post.body'), exact: true });
	await expect(edit).toBeVisible();
	// the failed image shows its alt text, and the Markdown is untouched
	await expect(edit.locator('.cm-md-dim').filter({ hasText: 'lamp' })).toBeVisible();
	await page.waitForTimeout(300);
	expect(await markdownOf(edit)).toBe(text);
	await card.getByRole('button', { name: t('common.cancel') }).click();
});
