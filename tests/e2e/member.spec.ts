// Spec §9/§13/§16: a visitor registers and starts a Q&A thread with a poll and an image; a
// second member reacts, votes and replies with a mention; the author is notified live, marks
// it read and accepts the answer. Each user has their own browser context (a second sign-in
// of one account may end its first session). The pages are Daftar's (rail, full-page thread);
// the forum runs without the follow plugin (features.follow_alerts off), so the thread owner's
// reply notification still comes from the replying client, as in v1.
import type { Page } from '@playwright/test';
import {
	accountMenu,
	ALICE_THREAD,
	captureOnFailure,
	expect,
	markdownOf,
	newAppPage,
	pageToken,
	png,
	rail,
	registerViaUi,
	seedThread,
	t,
	test,
	USERS
} from './fixtures';

test.describe.configure({ mode: 'serial' });

let alice: Page | undefined;
let bob: Page | undefined;
let visitor: Page | undefined;
let threadUrl = '';
const REPLY = `@${USERS.alice.username} turn it off for ten seconds, then on again.`;

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => captureOnFailure(testInfo, { alice, bob, visitor }));
test.afterAll(async () => {
	for (const p of [alice, bob, visitor]) await p?.context().close();
});

const bell = (page: Page) => page.getByTestId('notification-bell');
const firstPost = (page: Page) => page.getByTestId('first-post');
const poll = (page: Page) => page.getByRole('region', { name: ALICE_THREAD.pollQuestion });

/** Whether every <img> in `scope` has loaded real pixels. */
async function imagesLoaded(page: Page, selector: string): Promise<number[]> {
	return page
		.locator(selector)
		.evaluateAll((imgs) =>
			(imgs as HTMLImageElement[]).map((i) => (i.complete ? i.naturalWidth : -1))
		);
}

test('a visitor registers and reads the forum (not sent to /setup)', async ({ browser }) => {
	alice = await newAppPage(browser);
	await registerViaUi(alice, USERS.alice);
	await expect(alice).toHaveURL((u) => u.pathname === '/');
	await alice.reload();
	await expect(accountMenu(alice)).toBeVisible();
	await expect(alice).toHaveURL((u) => u.pathname === '/');
	// the home page is Latest: the rail marks it as the current list
	await expect(
		rail(alice).getByRole('link', { name: t('shell.list_latest'), exact: true })
	).toHaveAttribute('aria-current', 'page');
	await expect(
		alice.getByRole('heading', { level: 1, name: t('shell.list_latest') })
	).toBeVisible();
	await expect(bell(alice)).toHaveAccessibleName(t('engage.bell'));
});

test('the member starts a Q&A thread with a poll and an uploaded image', async () => {
	const page = alice!;
	await page.goto('/new?category=qa');
	await expect(page.getByRole('heading', { name: t('post.new_thread_title') })).toBeVisible();
	await page.getByLabel(t('post.title'), { exact: true }).fill(ALICE_THREAD.title);
	const body = page.getByRole('textbox', { name: t('post.body'), exact: true });
	await body.fill(ALICE_THREAD.body);
	await page.locator('input[type="file"]').setInputFiles({
		name: 'router.png',
		mimeType: 'image/png',
		buffer: png()
	});
	await expect.poll(() => markdownOf(body)).toMatch(/!\[router\]\(pending:\w+\)/);

	await page.getByRole('button', { name: t('post.poll_add') }).click();
	await page.getByLabel(t('post.poll_question'), { exact: true }).fill(ALICE_THREAD.pollQuestion);
	await page
		.getByLabel(t('post.poll_option_n', { n: 1 }), { exact: true })
		.fill(ALICE_THREAD.options[0]);
	await page
		.getByLabel(t('post.poll_option_n', { n: 2 }), { exact: true })
		.fill(ALICE_THREAD.options[1]);

	await page.getByRole('button', { name: t('post.create_submit'), exact: true }).click();
	await page.waitForURL(/\/t\/qa\//);
	threadUrl = new URL(page.url()).pathname;

	await expect(page.getByRole('heading', { level: 1 })).toContainText(ALICE_THREAD.title);
	await expect(firstPost(page)).toContainText(ALICE_THREAD.body);
	await expect(poll(page)).toBeVisible();
	await expect(page.getByText(t('post.uploads_failed', { names: 'router.png' }))).toHaveCount(0);
	// the placeholder was replaced by the uploaded image, which loads
	await expect(firstPost(page).locator('.md img')).toHaveCount(1);
	await expect(firstPost(page).locator('.md img')).not.toHaveAttribute('src', /^pending:/);
	await expect.poll(() => imagesLoaded(page, '[data-testid="first-post"] .md img')).toEqual([24]);
});

test('an anonymous reader sees the thread and its image', async ({ browser }) => {
	visitor = await newAppPage(browser);
	await visitor.goto(threadUrl);
	await expect(visitor.getByRole('heading', { level: 1 })).toContainText(ALICE_THREAD.title);
	await expect(visitor.getByRole('link', { name: t('engage.sign_in_to_vote') })).toBeVisible();
	await expect(firstPost(visitor).locator('.md img')).toHaveCount(1);
	await expect
		.poll(() => imagesLoaded(visitor!, '[data-testid="first-post"] .md img'))
		.toEqual([24]);
});

test('a second member toggles a reaction', async ({ browser }) => {
	bob = await newAppPage(browser);
	await registerViaUi(bob, USERS.bob);
	await bob.goto(threadUrl);
	const reactions = firstPost(bob).getByRole('group', { name: t('engage.reactions') });
	const like = reactions.getByRole('button', { name: new RegExp(`^${t('engage.kind_like')},`) });

	await like.click();
	await expect(like).toHaveAttribute('aria-pressed', 'true');
	await expect(like).toHaveAccessibleName(t('engage.reaction_label', { kind: 'Like', count: 1 }));
	await expect(like).not.toHaveAttribute('aria-disabled', 'true');

	await like.click();
	await expect(like).toHaveAttribute('aria-pressed', 'false');
	await expect(like).toHaveAccessibleName(t('engage.reaction_label', { kind: 'Like', count: 0 }));
	await expect(like).not.toHaveAttribute('aria-disabled', 'true');

	await like.click();
	await expect(like).toHaveAttribute('aria-pressed', 'true');
	await expect(like).toHaveAccessibleName(t('engage.reaction_label', { kind: 'Like', count: 1 }));
	// the button shows the new state while it saves: a reload before the save ends would cancel it
	await expect(like).not.toHaveAttribute('aria-disabled', 'true');

	// what others see after a reload: one like, by Bob
	await bob.reload();
	await expect(like).toHaveAccessibleName(t('engage.reaction_label', { kind: 'Like', count: 1 }));
	await expect(like).toHaveAttribute('aria-pressed', 'true');
});

test('the second member votes, then changes the vote', async () => {
	const page = bob!;
	const box = poll(page);
	const row = (label: string) => box.getByRole('listitem').filter({ hasText: label }).first();
	const [a, b] = ALICE_THREAD.options;

	await box.getByRole('radio', { name: a }).check();
	await box.getByRole('button', { name: t('engage.vote'), exact: true }).click();
	await expect(row(a).getByLabel(t('engage.your_vote'))).toBeVisible();
	await expect(row(a)).toContainText(USERS.bob.displayname);

	await box.getByRole('button', { name: t('engage.change_vote'), exact: true }).click();
	await box.getByRole('radio', { name: b }).check();
	await box.getByRole('button', { name: t('engage.change_vote'), exact: true }).click();
	await expect(row(b).getByLabel(t('engage.your_vote'))).toBeVisible();
	await expect(row(a).getByLabel(t('engage.your_vote'))).toHaveCount(0);
	await expect(row(b)).toContainText(USERS.bob.displayname);
	await expect(row(a)).not.toContainText(USERS.bob.displayname);

	// still one vote (vote_<me> was updated, not duplicated) after a reload
	await page.reload();
	await expect(row(b).getByLabel(t('engage.your_vote'))).toBeVisible();
	await expect(row(a)).not.toContainText(USERS.bob.displayname);
});

test('the second member replies with an @mention of the author', async () => {
	const page = bob!;
	await alice!.goto(threadUrl);
	await expect(bell(alice!)).toHaveAccessibleName(t('engage.bell'));
	await expect(alice!.getByRole('region', { name: t('post.reply_composer') })).toBeVisible();

	const composer = page.getByRole('region', { name: t('post.reply_composer') });
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	await composer.getByRole('textbox', { name: t('post.reply_label'), exact: true }).fill(REPLY);
	await composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(page.getByText(t('post.reply_posted'))).toBeVisible();
	await expect(page.getByTestId('reply-card').filter({ hasText: REPLY })).toBeVisible();
});

test("the author's bell bumps live and a toast shows (no reload)", async () => {
	// LIVE-1: the socket listens to the user's inbox, /notifications/<me> (csdmart publishes only
	// to non-root subpath prefixes and keeps one channel per user; src/lib/state/live.svelte.ts).
	const toast = alice!
		.locator('[data-sonner-toast]')
		.filter({ hasText: new RegExp(`${t('engage.notif_reply')}|${t('engage.notif_mention')}`) });
	await expect(toast.first()).toBeVisible();
	await expect(bell(alice!)).toHaveAccessibleName(t('engage.bell_unread', { count: 1, n: 1 }));
});

test("the reply appears on the author's open thread page without a reload", async () => {
	// the reply notification that reached the author's inbox refreshes the post it points at
	await expect(alice!.getByTestId('reply-card').filter({ hasText: 'turn it off' })).toBeVisible();
	await expect(
		alice!.getByRole('heading', { level: 2 }).filter({ hasText: /1 reply/ })
	).toBeVisible();
});

test('after a reload the author has exactly one unread notification (reply + mention)', async () => {
	const page = alice!;
	await page.reload();
	await expect(bell(page)).toHaveAccessibleName(t('engage.bell_unread', { count: 1, n: 1 }));
	await expect(page.getByTestId('reply-card').filter({ hasText: 'turn it off' })).toBeVisible();
});

test('the author marks the notification read', async () => {
	const page = alice!;
	await page.goto('/notifications');
	await expect(page.getByRole('heading', { name: t('engage.notifications') })).toBeVisible();
	const items = page.getByRole('listitem').filter({ hasText: USERS.bob.displayname });
	await expect(items).toHaveCount(1);
	// the list flips at once (optimistic); wait for dmart to take the patch before reloading. Only
	// the inbox patch counts: the page sends other writes meanwhile (presence, reads).
	const saved = page.waitForResponse((r) => {
		if (!r.url().endsWith('/managed/request') || r.request().method() !== 'POST') return false;
		const body = r.request().postData() ?? '';
		return body.includes('"patch"') && body.includes(`notifications/${USERS.alice.username}`);
	});
	await items.getByRole('button', { name: t('engage.mark_read') }).click();
	expect((await saved).ok()).toBe(true);
	await expect(items.getByRole('button', { name: t('engage.mark_read') })).toHaveCount(0);
	await expect(bell(page)).toHaveAccessibleName(t('engage.bell'));
	await page.reload();
	await expect(bell(page)).toHaveAccessibleName(t('engage.bell'));
	await expect(items.getByRole('button', { name: t('engage.mark_read') })).toHaveCount(0);
});

test('the author accepts the reply and it renders under the question', async () => {
	const page = alice!;
	await page.goto(threadUrl);
	const reply = page.getByTestId('reply-card').filter({ hasText: 'turn it off' });
	await reply.getByRole('button', { name: t('post.accept') }).click();
	await expect(page.getByText(t('post.accepted_done'))).toBeVisible();

	const accepted = page.getByRole('region', { name: t('front.accepted_answer') });
	await expect(accepted).toBeVisible();
	await expect(accepted).toContainText('turn it off');
	// pinned right under the question: between the first post and the replies heading
	const order = await page.evaluate((label) => {
		const first = document.querySelector('[data-testid="first-post"]');
		const section = document.querySelector(`section[aria-label="${label}"]`);
		const replies = document.getElementById('replies-heading');
		const follows = (a: Element | null, b: Element | null) =>
			!!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
		return follows(first, section) && follows(section, replies);
	}, t('front.accepted_answer'));
	expect(order).toBe(true);
});

test("the reply's author is told live that the answer was accepted", async () => {
	await expect(bell(bob!)).toHaveAccessibleName(t('engage.bell_unread', { count: 1, n: 1 }));
});

test("after a reload the reply's author has the accepted notification", async () => {
	await bob!.reload();
	await expect(bell(bob!)).toHaveAccessibleName(t('engage.bell_unread', { count: 1, n: 1 }));
	await bob!.goto('/notifications');
	await expect(
		bob!.getByRole('listitem').filter({ hasText: t('engage.notif_accepted') })
	).toHaveCount(1);
});

test('the author sees no pin control', async () => {
	const page = alice!;
	await page.goto(threadUrl);
	await expect(firstPost(page)).toBeVisible();
	await expect(page.getByTestId('mod-menu')).toHaveCount(0);
	await expect(page.getByRole('button', { name: t('moderation.menu_thread') })).toHaveCount(0);
	await expect(page.getByText(t('moderation.pin'), { exact: true })).toHaveCount(0);
});

// B-I4: replies show in pages of 20; a new reply in a thread of 20 or more lands on a page that is
// not loaded yet. The composer then goes to the reply's anchor, which loads its page and shows it.
test('a reply posted to a thread of 20 replies shows at once', async () => {
	const page = bob!;
	const thread = await seedThread(await pageToken(page), {
		title: 'A long conversation',
		body: 'Twenty replies and counting.',
		replies: Array.from({ length: 20 }, (_, i) => `Seed reply ${i + 1}`)
	});

	await page.goto(thread.url);
	const heading = page.getByRole('heading', { level: 2 }).filter({ hasText: /replies/ });
	await expect(heading).toContainText('20');
	await expect(page.getByTestId('reply-card')).toHaveCount(20);

	const text = 'Reply number twenty-one, on the second page.';
	const composer = page.getByRole('region', { name: t('post.reply_composer') });
	await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
	await composer.getByRole('textbox', { name: t('post.reply_label'), exact: true }).fill(text);
	await composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(page.getByText(t('post.reply_posted'))).toBeVisible();

	const mine = page.getByTestId('reply-card').filter({ hasText: text });
	await expect(mine).toBeVisible();
	await expect(mine).toBeInViewport();
	await expect(page).toHaveURL((u) => u.hash.length > 1);
	const anchor = decodeURIComponent(new URL(page.url()).hash.slice(1));
	await expect(mine).toHaveAttribute('id', anchor);
	await expect(heading).toContainText('21');
});
