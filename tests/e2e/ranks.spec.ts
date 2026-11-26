// Earned ranks (round 2, feature 9), end to end: the forum admin switches ranks on from Admin ›
// Settings with the default ladder (its top rung moved up and a sixth added); a member of this
// spec's own (a thread and an answer someone else accepted: 2 posts + 10 = 12 points, "Member")
// then shows that rank as small text beside their name on their posts in Default, Saha and the
// other layouts, on their profile and on /members, and in Arabic as "عضو". A member who deleted
// their account (one of this run's own: a deleted name is never free again) shows no rank on their
// posts or profile. This project needs only the installed forum (setup); it puts ranks off and the
// Default layout back when it is done.
import type { Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	apiRequest,
	apiToken,
	captureOnFailure,
	DMART_URL,
	ensureMember,
	expect,
	freshPublicMinute,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	seedReplies,
	seedThread,
	setForumLayout,
	t,
	test,
	USERS,
	type SeededThread,
	type User
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
/** This spec's own member: other specs post as dave and carol, whose points drift in a full run. */
const RANKER: User = {
	username: 'e2e_ranker',
	email: 'e2e_ranker@e2e.test',
	displayname: 'Ranker E2E'
};

/** This run's member who deletes their account. */
const LEAVER: User = {
	username: `e2e_rank_leaver_${RUN}`,
	email: `e2e_rank_leaver_${RUN}@e2e.test`,
	displayname: `Rank leaver ${RUN}`
};

let own: SeededThread;
let question: SeededThread;
/** LEAVER's thread, with dave's reply (FAREWELL). */
let left: SeededThread;
const FAREWELL = `Sad to see you go, ${RUN}.`;

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};

/** A light update of the stored settings (dmart merges `body` in; a null takes a key out). */
async function patchSettings(body: Record<string, unknown>): Promise<void> {
	const r = await apiRequest(await globalAdminToken(), 'update', [
		{
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'forum',
			attributes: { payload: { content_type: 'json', body } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

test.beforeAll(async ({ browser }, testInfo) => {
	// its pages in every layout read a few hundred times from /public: on a minute of their own after
	// the feeds spec's generator (playwright.config.ts ROUND2_PROJECTS)
	if (!process.env.E2E_ROUND2_ALONE) await freshPublicMinute(testInfo);
	await ensureMember(browser, RANKER);
	await ensureMember(browser, USERS.dave);
	const ranker = await apiToken(RANKER);
	const dave = await apiToken(USERS.dave);
	// ranker: a thread of their own and an answer to dave's question, which dave accepts
	own = await seedThread(ranker, { title: `Ranked thread ${RUN}` });
	question = await seedThread(dave, {
		title: `Ranked question ${RUN}`,
		category: 'qa',
		postType: 'question'
	});
	const [answer] = await seedReplies(ranker, question, ['Here is how you do it.']);
	const r = await apiRequest(dave, 'update', [
		{
			resource_type: 'content',
			subpath: question.subpath,
			shortname: question.shortname,
			attributes: { payload: { content_type: 'json', body: { accepted_reply: answer } } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

	// LEAVER: a thread (1 point: "Newcomer"), dave's reply under it (RANKER's points stay 12);
	// then the account is deleted
	// as "Delete my account" does it (deleteAccount.ts): the profile wiped and marked inactive,
	// then dmart's own delete
	await ensureMember(browser, LEAVER);
	const leaver = await apiToken(LEAVER);
	left = await seedThread(leaver, { title: `Ranked leaver ${RUN}` });
	await seedReplies(dave, left, [FAREWELL]);
	const wiped = await apiRequest(leaver, 'update', [
		{
			resource_type: 'content',
			subpath: `profiles/${LEAVER.username}`,
			shortname: 'profile',
			attributes: {
				is_active: false,
				payload: {
					content_type: 'json',
					body: {
						displayname: t('yourdata.deleted_name'),
						bio: '',
						signature: '',
						locale: null,
						show_online: false
					}
				}
			}
		}
	]);
	expect(wiped.status, JSON.stringify(wiped.error ?? null)).toBe('success');
	const gone = await fetch(`${DMART_URL}/user/delete`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${leaver}` },
		body: '{}'
	});
	expect(gone.ok, await gone.text()).toBe(true);
});

test.afterAll(async () => {
	await setForumLayout(await globalAdminToken(), 'default');
	await patchSettings({ ranks: null });
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

/** Expects `page` to show `rank` beside `name` (the line that holds both). */
async function expectRank(page: Page, name: string, rank: string): Promise<void> {
	const line = page.locator(':has(> [data-testid="member-rank"])').filter({ hasText: name });
	await expect(line.first().getByTestId('member-rank')).toContainText(rank);
}

test('the admin switches ranks on with the default ladder', async ({ adminPage }) => {
	opened.admin = adminPage;
	await adminPage.goto('/admin/settings');
	const card = adminPage.getByTestId('ranks-card');
	await expect(card).toBeVisible();
	// never set up: the default ladder, off
	await expect(card.getByTestId('rank-row')).toHaveCount(5);
	await expect(card.getByTestId('rank-name-en').nth(1)).toHaveValue('Member');
	await expect(card.getByTestId('rank-name-ar').nth(1)).toHaveValue('عضو');
	await expect(card.getByTestId('rank-min').nth(1)).toHaveValue('10');
	const on = card.getByRole('switch', { name: t('ranks.on') });
	await expect(on).not.toBeChecked();
	await on.click();
	// the top rung moves up, and a sixth rung is added (above anything this spec's member reaches)
	await card.getByTestId('rank-min').nth(4).fill('2000');
	await card.getByRole('button', { name: t('ranks.add') }).click();
	await expect(card.getByTestId('rank-row')).toHaveCount(6);
	await card.getByTestId('rank-name-ar').nth(5).fill('أسطورة');
	await card.getByTestId('rank-name-en').nth(5).fill('Legend');
	await card.getByTestId('rank-min').nth(5).fill('5000');
	await card.getByRole('button', { name: t('ranks.save') }).click();
	await expect(toast(adminPage, t('ranks.saved'))).toBeVisible();
	await expect(on).toBeChecked();
	// it stays after a reload, fewest points first
	await adminPage.reload();
	const saved = adminPage.getByTestId('ranks-card');
	await expect(saved.getByRole('switch')).toBeChecked();
	await expect(saved.getByTestId('rank-row')).toHaveCount(6);
	await expect(saved.getByTestId('rank-min').nth(4)).toHaveValue('2000');
	await expect(saved.getByTestId('rank-name-en').nth(5)).toHaveValue('Legend');
	await expect(saved.getByTestId('rank-name-ar').nth(5)).toHaveValue('أسطورة');
	await expect(saved.getByTestId('rank-min').nth(5)).toHaveValue('5000');
});

test('a member’s rank shows beside their name in every layout, and on their profile', async ({
	browser
}) => {
	const page = await newAppPage(browser);
	opened.visitor = page;
	const member = t('ranks.points', { count: 12, n: '12' });

	// Default: the opening post's byline, and the accepted answer on someone else's question
	await page.goto(own.url);
	await expectRank(page, RANKER.displayname, 'Member');
	await expect(
		page.getByTestId('member-rank').filter({ hasText: 'Member' }).first()
	).toHaveAttribute('title', member);
	await page.goto(question.url);
	await expectRank(page, RANKER.displayname, 'Member');

	// Saha, then every other layout (each marked by a part of its own, so Default's view, drawn
	// while a layout loads, never answers for it): the opening post (own) and a reply (the answer)
	const admin = await globalAdminToken();
	const MARK: Record<string, string> = {
		saha: 'saha-thread-side',
		classic: 'author-card',
		jawab: 'jawab-title',
		halqa: 'halqa-chat'
	};
	try {
		for (const layout of ['saha', 'classic', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(admin, layout);
			await page.goto(own.url);
			await expect(page.getByTestId(MARK[layout]).first(), layout).toBeAttached();
			await expectRank(page, RANKER.displayname, 'Member');
			await page.goto(question.url);
			await expect(page.getByTestId(MARK[layout]).first(), layout).toBeAttached();
			await expectRank(page, RANKER.displayname, 'Member');
		}
	} finally {
		await setForumLayout(admin, 'default');
	}

	// the profile: beside the @handle under the name
	await page.goto(`/u/${RANKER.username}`);
	await expectRank(page, `@${RANKER.username}`, 'Member');
});

test('a deleted member’s posts and profile show no rank', async ({ browser }) => {
	const page = await newAppPage(browser);
	opened.leaver = page;
	await page.goto(left.url);
	// the page's ranks are in (both authors' points come in one batch): dave's beside his reply
	const farewell = page.getByTestId('reply-card').filter({ hasText: FAREWELL });
	await expect(farewell.getByTestId('member-rank')).toBeVisible();
	await expect(page.getByText(t('yourdata.deleted_name'), { exact: true }).first()).toBeVisible();
	// and only that one: none beside "Deleted member" on the opening post
	await expect(page.getByTestId('member-rank')).toHaveCount(1);
	// their profile, reached in the app (the points read above are still held): no rank either
	await page.locator(`a[href$="/u/${LEAVER.username}"]`).first().click();
	await expect(page.getByTestId('profile-deleted')).toBeVisible();
	await expect(page.getByTestId('member-rank')).toHaveCount(0);
});

test('a member sees the rank on /members', async ({ browser }) => {
	const page = await newAppPage(browser);
	opened.dave = page;
	await loginViaUi(page, USERS.dave);
	await page.goto(`/members?q=${encodeURIComponent('Ranker')}`);
	const row = page.getByTestId('member-row').filter({ hasText: RANKER.displayname });
	await expect(row.getByTestId('member-rank')).toContainText('Member');
});

test('in Arabic the rank is named in Arabic', async ({ browser }) => {
	const page = await newAppPage(browser, { locale: 'ar' });
	opened.ar = page;
	await page.goto(own.url);
	await expectRank(page, RANKER.displayname, 'عضو');
	await page.goto(`/u/${RANKER.username}`);
	await expectRank(page, `@${RANKER.username}`, 'عضو');
	await expect(page.getByTestId('member-rank').first()).toHaveAttribute(
		'title',
		t('ranks.points', { count: 12, n: '12' }, 'ar')
	);
});
