// Following a category or a tag (round 2), without the follow plugin: Bob follows a category of
// this spec's own from its page and a tag from the tag's page; the threads started there since
// join his Following list, under a "Followed categories and tags" panel that unfollows them;
// muting a followed category unfollows it (and following a muted one unmutes it); and every
// layout's category header has Follow beside Mute. The forum's layout is put back to Default.
import type { Browser, Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	apiRequest,
	apiToken,
	captureOnFailure,
	clearMutes,
	content,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	mutedCategories,
	newAppPage,
	seedThread,
	setForumLayout,
	t,
	test,
	USERS,
	type User
} from './fixtures';

/** Makes this run's names unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
const CAT = `follow_${RUN}`;
const CAT_NAME = `Followed ${RUN}`;
const TAG = `trips${RUN}`;

let opened: Record<string, Page> = {};
/** Threads seeded in the spec's category (removed with it). */
const seeded: string[] = [];

const ok = (r: Record<string, unknown>) =>
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

async function signedIn(browser: Browser, user: User): Promise<Page> {
	const page = await newAppPage(browser);
	opened[user.username] = page;
	await loginViaUi(page, user);
	return page;
}

const followButton = (page: Page) => page.getByTestId('follow-topic');
const panel = (page: Page) => page.getByTestId('followed-topics');

test.beforeAll(async ({ browser }) => {
	for (const u of [USERS.bob, USERS.dave]) await ensureMember(browser, u);
	const root = await globalAdminToken();
	ok(
		await apiRequest(root, 'create', [
			{
				resource_type: 'folder',
				subpath: 'c/pub',
				shortname: CAT,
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
			},
			content('categories', CAT, 'category', {
				key: CAT,
				name: { en: CAT_NAME },
				description: {},
				icon: 'folder',
				color: '#0369a1',
				order: 9500,
				parent: null,
				post_types: ['discussion'],
				tier: 'pub'
			})
		])
	);
	// earlier specs may have left Bob muting categories
	await clearMutes(await apiToken(USERS.bob), USERS.bob);
});

test.afterAll(async () => {
	const root = await globalAdminToken();
	await setForumLayout(root, 'default');
	for (const shortname of seeded)
		ok(
			await apiRequest(root, 'delete', [
				{ resource_type: 'content', subpath: `c/pub/${CAT}`, shortname, attributes: {} }
			])
		);
	ok(
		await apiRequest(root, 'delete', [
			{ resource_type: 'folder', subpath: 'c/pub', shortname: CAT, attributes: {} },
			{ resource_type: 'content', subpath: 'categories', shortname: CAT, attributes: {} }
		])
	);
	await clearMutes(await apiToken(USERS.bob), USERS.bob);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test('Bob follows a category; its new threads join Following, and the panel unfollows it', async ({
	browser
}) => {
	const dave = await apiToken(USERS.dave);
	const before = await seedThread(dave, { title: `Before the follow ${RUN}`, category: CAT });
	seeded.push(before.shortname);

	const bob = await signedIn(browser, USERS.bob);
	await bob.goto(`/c/${CAT}`);
	const follow = followButton(bob);
	await expect(follow).toHaveText(t('followtopics.follow'));
	await expect(follow).toBeEnabled(); // saved
	// without the follow plugin it promises the list, not notifications
	await expect(follow).toHaveAttribute('title', t('followtopics.follow_category_hint'));
	await follow.click();
	await expect(follow).toHaveText(t('followtopics.following'));
	await expect(follow).toBeEnabled(); // saved
	await expect(bob.getByText(t('followtopics.followed_hint'))).toBeVisible();

	await bob.waitForTimeout(1200); // the next thread starts clearly after the follow
	const after = await seedThread(dave, { title: `After the follow ${RUN}`, category: CAT });
	seeded.push(after.shortname);
	// enough for a second page (30 rows a page)
	const more: string[] = [];
	for (let i = 0; i < 31; i++) {
		const x = await seedThread(dave, {
			title: `Page ${RUN} ${String(i).padStart(2, '0')}`,
			category: CAT
		});
		seeded.push(x.shortname);
		more.push(x.title);
	}

	await bob.goto('/following');
	const box = panel(bob);
	await expect(box).toContainText(t('followtopics.panel_title'));
	await expect(box.getByTestId('followed-topic')).toHaveCount(1);
	await expect(box).toContainText(CAT_NAME);
	// paged: at most 30 rows, then Load more brings the rest, each thread once
	const rows = bob.getByTestId('thread-row');
	await expect(rows.first()).toBeVisible();
	expect(await rows.count()).toBeLessThanOrEqual(30);
	await bob.getByRole('button', { name: t('front.load_more') }).click();
	for (const title of [after.title, ...more])
		await expect(bob.getByRole('link', { name: title, exact: true })).toHaveCount(1);
	await expect(bob.getByRole('link', { name: before.title })).toHaveCount(0);

	await box
		.getByRole('button', { name: t('followtopics.unfollow_named', { name: CAT_NAME }) })
		.click();
	await expect(box).toContainText(t('followtopics.panel_empty'));
	await expect(bob.getByRole('link', { name: after.title })).toHaveCount(0);
});

test('Bob follows a tag from its page; a thread with it joins Following', async ({ browser }) => {
	const bob = await signedIn(browser, USERS.bob);
	await bob.goto(`/tag/${TAG}`);
	const follow = followButton(bob);
	await follow.click();
	await expect(follow).toHaveText(t('followtopics.following'));
	await expect(follow).toBeEnabled(); // saved
	await bob.waitForTimeout(1200);
	const tagged = await seedThread(await apiToken(USERS.dave), {
		title: `Tagged ${RUN}`,
		category: CAT,
		tags: [TAG]
	});
	seeded.push(tagged.shortname);

	await bob.goto('/following');
	await expect(panel(bob).getByRole('link', { name: TAG })).toBeVisible();
	await expect(bob.getByRole('link', { name: tagged.title })).toBeVisible();

	// unfollowed from the tag's page
	await bob.goto(`/tag/${TAG}`);
	await follow.click();
	await expect(follow).toHaveText(t('followtopics.follow'));
	await expect(follow).toBeEnabled(); // saved
	await bob.goto('/following');
	await expect(panel(bob)).toContainText(t('followtopics.panel_empty'));
	await expect(bob.getByRole('link', { name: tagged.title })).toHaveCount(0);
});

test('muting a followed category unfollows it; following a muted one unmutes it', async ({
	browser
}) => {
	const bob = await signedIn(browser, USERS.bob);
	await bob.goto(`/c/${CAT}`);
	const follow = followButton(bob);
	const mute = bob.getByTestId('mute-category');
	await follow.click();
	await expect(follow).toHaveText(t('followtopics.following'));
	await expect(follow).toBeEnabled(); // saved
	await mute.click();
	await expect(mute).toHaveText(t('mutes.unmute_category'));
	await expect(follow).toHaveText(t('followtopics.follow'));
	await expect(follow).toBeEnabled(); // saved
	await bob.reload();
	await expect(followButton(bob)).toHaveText(t('followtopics.follow'));
	await expect(followButton(bob)).toBeEnabled(); // saved

	await followButton(bob).click();
	await expect(followButton(bob)).toHaveText(t('followtopics.following'));
	await expect(followButton(bob)).toBeEnabled(); // saved
	await expect(bob.getByTestId('mute-category')).toHaveText(t('mutes.mute_category'));
	await expect.poll(async () => mutedCategories(await apiToken(USERS.bob), USERS.bob)).toEqual([]);
	// leave it unfollowed
	await followButton(bob).click();
	await expect(followButton(bob)).toHaveText(t('followtopics.follow'));
	await expect(followButton(bob)).toBeEnabled(); // saved
});

test("every layout's category header has Follow beside Mute", async ({ browser }) => {
	const admin = await apiToken(USERS.admin);
	const bob = await signedIn(browser, USERS.bob);
	try {
		for (const layout of ['classic', 'saha', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(admin, layout);
			await bob.goto(`/c/${CAT}`);
			await expect(followButton(bob), layout).toHaveText(t('followtopics.follow'));
			await expect(bob.getByTestId('mute-category'), layout).toBeVisible();
		}
		// it works there too (Halqa's narrow column), and its Following has the panel
		await followButton(bob).click();
		await expect(followButton(bob)).toHaveText(t('followtopics.following'));
		await expect(followButton(bob)).toBeEnabled(); // saved
		await bob.goto('/following');
		await expect(panel(bob)).toContainText(CAT_NAME);
		await bob.goto(`/c/${CAT}`);
		await followButton(bob).click();
		await expect(followButton(bob)).toHaveText(t('followtopics.follow'));
		await expect(followButton(bob)).toBeEnabled(); // saved
	} finally {
		await setForumLayout(admin, 'default');
	}
});
