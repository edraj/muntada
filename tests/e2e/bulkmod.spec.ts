// Bulk moderation (round 3, feature 4), end to end on the installed forum: on a category page of
// this spec's own, a plain member gets no Select; the forum admin selects threads (a click, a
// shift-click range, a click on a row), locks, pins, unpins and unlocks them (a thread already as
// asked is skipped), moves them to another category and deletes them after a confirm with the
// count, each through the moderation menu's own action (its log entries are there). A failure
// stops the run and says what was done, leaving the rest selected. Every layout's thread list
// draws the checkboxes, and every layout's thread page offers "Select replies", whose Delete
// selected removes the ticked replies. Its own members, categories and threads; the forum's
// layout is put back to Default.
import type { Browser, Page, Route } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	apiQuery,
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	seedThread,
	setForumLayout,
	t,
	test,
	USERS,
	type Json,
	type SeededThread,
	type User
} from './fixtures';

test.describe.configure({ mode: 'serial' });

const RUN = Date.now().toString(36);
const CAT = `bulk_${RUN}`;
const CAT_NAME = `Bulk ${RUN}`;
const OTHER = `bulkto_${RUN}`;
const OTHER_NAME = `Bulk target ${RUN}`;
const AUTHOR: User = {
	username: 'e2e_bulkauthor',
	email: 'e2e_bulkauthor@e2e.test',
	displayname: 'Bulk Author'
};
const MEMBER: User = {
	username: 'e2e_bulkmember',
	email: 'e2e_bulkmember@e2e.test',
	displayname: 'Bulk Member'
};
const LAYOUTS: LayoutKey[] = ['default', 'classic', 'saha', 'jawab', 'halqa'];

let opened: Record<string, Page> = {};

const ok = (r: Json) => expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

/** One session of dmart's global admin for the whole spec (a new sign-in ends the last one). */
let rootSession: Promise<string> | null = null;
const rootToken = () => (rootSession ??= globalAdminToken());

async function signedIn(browser: Browser, user: User, name = user.username): Promise<Page> {
	const page = await newAppPage(browser);
	opened[name] = page;
	await loginViaUi(page, user);
	return page;
}

/** A public category of this spec's own (its folder and its entry). */
async function makeCategory(root: string, key: string, name: string, order: number) {
	ok(
		await apiRequest(root, 'create', [
			{
				resource_type: 'folder',
				subpath: 'c/pub',
				shortname: key,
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
			content('categories', key, 'category', {
				key,
				name: { en: name },
				description: {},
				icon: 'folder',
				color: '#0369a1',
				order,
				parent: null,
				post_types: ['discussion'],
				tier: 'pub'
			})
		])
	);
}

/** The threads in category `key`, by title: their shortname and stored body. */
async function threadsIn(key: string): Promise<Map<string, { shortname: string; body: Json }>> {
	const j = await apiQuery(await rootToken(), {
		subpath: `c/pub/${key}`,
		exact_subpath: true,
		filter_types: ['content'],
		retrieve_json_payload: true,
		limit: 100
	});
	const out = new Map<string, { shortname: string; body: Json }>();
	for (const r of (j.records as Json[] | undefined) ?? []) {
		const body = ((r.attributes as Json).payload as Json).body as Json;
		out.set(String(body.title), { shortname: String(r.shortname), body });
	}
	return out;
}

/** The replies of `thread` (their bodies' text). */
async function repliesOf(thread: SeededThread): Promise<string[]> {
	const j = await apiQuery(await rootToken(), {
		subpath: `${thread.subpath}/${thread.shortname}`,
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['reply'],
		retrieve_json_payload: true,
		limit: 100
	});
	return ((j.records as Json[] | undefined) ?? []).map((r) =>
		String((((r.attributes as Json).payload as Json).body as Json).body)
	);
}

/** The moderation log's entries of `action` about this run's posts (their titles). */
async function logged(action: string): Promise<string[]> {
	const j = await apiQuery(await rootToken(), {
		subpath: 'modlog',
		exact_subpath: true,
		filter_types: ['content'],
		retrieve_json_payload: true,
		sort_by: 'created_at',
		sort_type: 'descending',
		limit: 500
	});
	return ((j.records as Json[] | undefined) ?? [])
		.map((r) => ((r.attributes as Json).payload as Json).body as Json)
		.filter((b) => b.action === action && String(b.title).includes(RUN))
		.map((b) => String(b.title));
}

const rows = (page: Page) => page.getByTestId('thread-row');
const pickBox = (page: Page, title: string) =>
	page.getByRole('checkbox', { name: t('bulkmod.pick_thread', { title }), exact: true });
const bar = (page: Page) => page.getByTestId('bulk-bar');
const count = (page: Page, n: number) =>
	expect(page.getByTestId('bulk-count')).toHaveText(t('bulkmod.selected', { count: n, n }));
/** What the toolbar says the last run did. */
const notice = (page: Page, text: string) =>
	expect(bar(page).getByTestId('bulk-notice')).toHaveText(text);
const action = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true });

async function openCategory(page: Page, key: string, titles: string[]): Promise<void> {
	await page.goto(`/c/${key}`);
	for (const title of titles) await expect(rows(page).filter({ hasText: title })).toBeVisible();
}

async function startSelecting(page: Page): Promise<void> {
	await page.getByTestId('bulk-select').click();
	await expect(bar(page)).toBeVisible();
	await count(page, 0);
}

const seeded: string[] = [];
async function seed(title: string, replies: string[] = [], category = CAT) {
	const th = await seedThread(await apiToken(AUTHOR), { title, category, replies });
	seeded.push(th.shortname);
	return th;
}

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, AUTHOR);
	await ensureMember(browser, MEMBER);
	const root = await rootToken();
	await makeCategory(root, CAT, CAT_NAME, 9600);
	await makeCategory(root, OTHER, OTHER_NAME, 9601);
});

test.afterAll(async () => {
	const root = await rootToken();
	await setForumLayout(root, 'default');
	for (const key of [CAT, OTHER]) {
		for (const { shortname } of (await threadsIn(key)).values())
			await apiRequest(root, 'delete', [
				{ resource_type: 'content', subpath: `c/pub/${key}`, shortname, attributes: {} }
			]);
		await apiRequest(root, 'delete', [
			{ resource_type: 'folder', subpath: 'c/pub', shortname: key, attributes: {} },
			{ resource_type: 'content', subpath: 'categories', shortname: key, attributes: {} }
		]);
	}
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test('a member gets no Select; the admin ticks a range and locks, pins, unpins and unlocks', async ({
	browser
}) => {
	const titles = [1, 2, 3, 4].map((i) => `Bulk lock ${i} ${RUN}`);
	// oldest first: the list shows the newest on top
	for (const title of [...titles].reverse()) await seed(title);

	const member = await signedIn(browser, MEMBER);
	await openCategory(member, CAT, titles);
	await expect(member.getByTestId('bulk-select')).toHaveCount(0);
	await expect(member.getByRole('checkbox')).toHaveCount(0);

	const page = await signedIn(browser, USERS.admin);
	await openCategory(page, CAT, titles);
	await startSelecting(page);
	await expect(pickBox(page, titles[0])).toBeVisible();
	// a click, then a shift-click: the first three
	await pickBox(page, titles[0]).click();
	await pickBox(page, titles[2]).click({ modifiers: ['Shift'] });
	await count(page, 3);
	await expect(pickBox(page, titles[1])).toBeChecked();
	await expect(pickBox(page, titles[3])).not.toBeChecked();

	await action(page, t('moderation.lock')).click();
	await notice(page, t('bulkmod.done_lock', { count: 3, n: 3 }));
	let stored = await threadsIn(CAT);
	expect(titles.map((x) => stored.get(x)?.body.locked === true)).toEqual([true, true, true, false]);
	expect((await logged('lock')).filter((x) => titles.includes(x)).sort()).toEqual(
		titles.slice(0, 3).sort()
	);

	// locked threads stay selected; the fourth joins, and Lock leaves the three alone
	await count(page, 3);
	await pickBox(page, titles[3]).click();
	await count(page, 4);
	await action(page, t('moderation.lock')).click();
	await notice(
		page,
		`${t('bulkmod.done_lock', { count: 1, n: 1 })} ${t('bulkmod.skipped', { count: 3, n: 3 })}`
	);
	expect((await logged('lock')).filter((x) => titles.includes(x))).toHaveLength(4);

	await action(page, t('moderation.pin')).click();
	await notice(page, t('bulkmod.done_pin', { count: 4, n: 4 }));
	stored = await threadsIn(CAT);
	expect(titles.every((x) => stored.get(x)?.body.pinned === true)).toBe(true);
	await action(page, t('moderation.unpin')).click();
	await notice(page, t('bulkmod.done_unpin', { count: 4, n: 4 }));
	await action(page, t('moderation.unlock')).click();
	await notice(page, t('bulkmod.done_unlock', { count: 4, n: 4 }));
	stored = await threadsIn(CAT);
	expect(titles.some((x) => stored.get(x)?.body.pinned || stored.get(x)?.body.locked)).toBe(false);

	// Done stops selecting
	await page.getByTestId('bulk-close').click();
	await expect(bar(page)).toHaveCount(0);
	await expect(page.getByRole('checkbox')).toHaveCount(0);
});

test('Move to… moves the selected threads; Delete removes them after a confirm with the count', async ({
	browser
}) => {
	const titles = [1, 2, 3].map((i) => `Bulk move ${i} ${RUN}`);
	for (const title of [...titles].reverse()) await seed(title, [`A reply to ${title}`]);
	const page = await signedIn(browser, USERS.admin);
	await openCategory(page, CAT, titles);
	await startSelecting(page);
	await pickBox(page, titles[0]).click();
	await pickBox(page, titles[1]).click();
	await action(page, t('bulkmod.move')).click();
	const move = page.getByRole('dialog', { name: t('bulkmod.move_title', { count: 2, n: 2 }) });
	await move.getByTestId('bulk-move-to').selectOption(OTHER);
	await move.getByRole('button', { name: t('moderation.move_submit'), exact: true }).click();
	await notice(page, t('bulkmod.done_move', { count: 2, n: 2 }));
	const moved = await threadsIn(OTHER);
	expect(titles.map((x) => moved.has(x))).toEqual([true, true, false]);
	// the moved threads left the list and the selection
	await expect(rows(page).filter({ hasText: titles[0] })).toHaveCount(0);
	await count(page, 0);

	await openCategory(page, OTHER, titles.slice(0, 2));
	await startSelecting(page);
	await bar(page).getByTestId('bulk-select-all').click();
	await count(page, 2);
	await action(page, t('bulkmod.delete')).click();
	const confirm = page.getByRole('dialog', {
		name: t('bulkmod.delete_threads_title', { count: 2, n: 2 })
	});
	await confirm
		.getByRole('button', { name: t('bulkmod.delete_confirm', { count: 2, n: 2 }), exact: true })
		.click();
	await notice(page, t('bulkmod.done_delete', { count: 2, n: 2 }));
	expect((await threadsIn(OTHER)).size).toBe(0);
	expect((await logged('delete')).filter((x) => titles.includes(x)).sort()).toEqual(
		titles.slice(0, 2).sort()
	);
	await expect(page.getByTestId('bulk-bar')).toBeVisible();
});

test('a failure stops the run: what was done stays done, the rest stays selected', async ({
	browser
}) => {
	const titles = [1, 2, 3].map((i) => `Bulk stop ${i} ${RUN}`);
	const made = [];
	for (const title of [...titles].reverse()) made.push(await seed(title));
	const second = made.find((x) => x.title === titles[1])!;
	const page = await signedIn(browser, USERS.admin);
	// dmart refuses the second thread's write
	await page.route('**/managed/request', async (route) => {
		const body = route.request().postData() ?? '';
		if (body.includes('"update"') && body.includes(second.shortname))
			return route.fulfill({
				status: 401,
				json: {
					status: 'failed',
					error: { type: 'auth', code: 401, message: 'Refused for this test' }
				}
			});
		return route.continue();
	});
	await openCategory(page, CAT, titles);
	await startSelecting(page);
	await pickBox(page, titles[0]).click();
	await pickBox(page, titles[2]).click({ modifiers: ['Shift'] });
	await count(page, 3);
	await action(page, t('moderation.lock')).click();
	const report = page.getByTestId('bulk-report');
	await expect(report).toContainText(t('bulkmod.failed_at', { name: titles[1] }));
	await expect(report).toContainText(
		t('bulkmod.report_counts', { done: 1, total: 3, left: 2, n: 2 })
	);
	const stored = await threadsIn(CAT);
	expect(titles.map((x) => stored.get(x)?.body.locked === true)).toEqual([true, false, false]);
	// nothing was undone, and nothing unticked: a second Lock skips the first
	await count(page, 3);
	await report.getByRole('button', { name: t('bulkmod.dismiss') }).click();
	await expect(report).toHaveCount(0);
});

test('a move that fails stops the run there; the thread keeps its Resume in its menu', async ({
	browser
}) => {
	const titles = [1, 2].map((i) => `Bulk resume ${i} ${RUN}`);
	const made = [];
	for (const title of [...titles].reverse()) made.push(await seed(title));
	const second = made.find((x) => x.title === titles[1])!;
	const page = await signedIn(browser, USERS.admin);
	// dmart refuses the second thread's move
	const refuse = async (route: Route) => {
		const body = route.request().postData() ?? '';
		if (body.includes('"move"') && body.includes(second.shortname))
			return route.fulfill({
				status: 401,
				json: {
					status: 'failed',
					error: { type: 'request', code: 401, message: 'Refused for this test' }
				}
			});
		return route.continue();
	};
	await page.route('**/managed/request', refuse);
	await openCategory(page, CAT, titles);
	await startSelecting(page);
	await pickBox(page, titles[0]).click();
	await pickBox(page, titles[1]).click();
	await action(page, t('bulkmod.move')).click();
	const move = page.getByRole('dialog', { name: t('bulkmod.move_title', { count: 2, n: 2 }) });
	await move.getByTestId('bulk-move-to').selectOption(OTHER);
	await move.getByRole('button', { name: t('moderation.move_submit'), exact: true }).click();
	const report = page.getByTestId('bulk-report');
	await expect(report).toContainText(t('bulkmod.failed_at', { name: titles[1] }));
	await expect(report).toContainText(t('bulkmod.err_move_failed'));
	await expect(report).toContainText(
		t('bulkmod.report_counts', { done: 1, total: 2, left: 1, n: 1 })
	);
	// the bar alone says so (a quiet move raises no toast over it)
	await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
	await count(page, 1);
	expect((await threadsIn(OTHER)).has(titles[0])).toBe(true);
	expect((await threadsIn(CAT)).has(titles[1])).toBe(true);

	// the thread's own menu resumes its move
	await page.unroute('**/managed/request', refuse);
	await page.goto(second.url);
	await page.getByTestId('mod-resume-move').click();
	await expect.poll(async () => (await threadsIn(OTHER)).has(titles[1])).toBe(true);
});

test('every layout draws the checkboxes; a click on a row ticks it', async ({ browser }) => {
	const titles = [1, 2].map((i) => `Bulk layouts ${i} ${RUN}`);
	for (const title of [...titles].reverse()) await seed(title);
	const root = await rootToken();
	const page = await signedIn(browser, USERS.admin);
	try {
		for (const layout of LAYOUTS) {
			await setForumLayout(root, layout);
			await openCategory(page, CAT, titles);
			await startSelecting(page);
			await pickBox(page, titles[0]).click();
			await count(page, 1);
			// a click on the row's title ticks it instead of opening the thread
			await rows(page).filter({ hasText: titles[1] }).getByText(titles[1], { exact: true }).click();
			await count(page, 2);
			await expect(page).toHaveURL(new RegExp(`/c/${CAT}$`));
			await action(page, t('moderation.pin')).click();
			await notice(page, t('bulkmod.done_pin', { count: 2, n: 2 }));
			await action(page, t('moderation.unpin')).click();
			await notice(page, t('bulkmod.done_unpin', { count: 2, n: 2 }));
			const stored = await threadsIn(CAT);
			expect(
				titles.some((x) => stored.get(x)?.body.pinned),
				layout
			).toBe(false);
			expect((await logged('pin')).filter((x) => titles.includes(x)).length, layout).toBe(
				2 * (LAYOUTS.indexOf(layout) + 1)
			);
		}
	} finally {
		await setForumLayout(root, 'default');
	}
});

test('every layout offers Select replies; Delete selected removes the ticked replies', async ({
	browser
}) => {
	const root = await rootToken();
	const page = await signedIn(browser, USERS.admin);
	try {
		for (const layout of LAYOUTS) {
			const replies = [1, 2, 3].map((i) => `Reply ${i} in ${layout} ${RUN}`);
			const thread = await seed(`Bulk replies ${layout} ${RUN}`, replies);
			await setForumLayout(root, layout);
			await page.goto(thread.url);
			// (Halqa's list beside the thread shows the newest reply too)
			await expect(page.locator('#main').getByText(replies[2])).toBeVisible();
			await page
				.getByRole('button', { name: t('moderation.menu_thread'), exact: true })
				.first()
				.click();
			await page.getByTestId('mod-select-replies').click();
			await expect(bar(page)).toBeVisible();
			// Halqa's docked reply box steps aside for the bar meanwhile
			if (layout === 'halqa') await expect(page.getByTestId('halqa-composer')).toBeHidden();
			const box = (text: string) =>
				page.getByRole('checkbox', {
					name: t('bulkmod.pick_reply', { name: AUTHOR.username, text }),
					exact: true
				});
			await box(replies[0]).click();
			await box(replies[1]).click({ modifiers: ['Shift'] });
			await count(page, 2);
			await action(page, t('bulkmod.delete_selected')).click();
			await page
				.getByRole('dialog', { name: t('bulkmod.delete_replies_title', { count: 2, n: 2 }) })
				.getByRole('button', {
					name: t('bulkmod.delete_confirm', { count: 2, n: 2 }),
					exact: true
				})
				.click();
			await notice(page, t('bulkmod.done_delete_replies', { count: 2, n: 2 }));
			expect(await repliesOf(thread), layout).toEqual([replies[2]]);
			await page.getByTestId('bulk-close').click();
			await expect(bar(page)).toHaveCount(0);
			if (layout === 'halqa') await expect(page.getByTestId('halqa-composer')).toBeVisible();
		}
	} finally {
		await setForumLayout(root, 'default');
	}
});
