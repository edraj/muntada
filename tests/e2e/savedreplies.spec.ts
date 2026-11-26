// Saved replies for staff (round 3, feature 10), end to end: a moderator adds a saved reply from
// the reply box's Saved replies button (Manage › Add), finds it by searching and inserts it at the
// caret with {author} and {thread} filled in, then edits and deletes it; a member's reply box has
// no such button. The warning dialog's reason takes one too, cut to the reason's limit, and the
// picker's Escape closes only the picker. Every layout's reply box has the button (Classic, Saha,
// Jawab and Halqa, the forum put back to Default after), and it reads in Arabic, right to left,
// in the dark. Its own pair of accounts (a moderator and a member), registered once; threads and
// saved replies carry this run's name.
import type { Browser, Page } from '@playwright/test';
import {
	apiCreate,
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	ensureMember,
	expect,
	globalAdminToken,
	loginViaUi,
	markdownOf,
	newAppPage,
	seedThread,
	setForumLayout,
	SPACE,
	t,
	test,
	type User
} from './fixtures';

/** Makes this run's names unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

const MOD: User = { username: 'e2e_srmod', email: 'e2e_srmod@e2e.test', displayname: 'Mod Sami' };
const MEMBER: User = {
	username: 'e2e_srmem',
	email: 'e2e_srmem@e2e.test',
	displayname: 'Rana E2E'
};

let opened: Record<string, Page> = {};

async function openAs(
	browser: Browser,
	name: string,
	user: User,
	o: { locale?: 'en' | 'ar'; colorScheme?: 'light' | 'dark' } = {}
): Promise<Page> {
	const page = await newAppPage(browser, o);
	opened[name] = page;
	await loginViaUi(page, user, o.locale ?? 'en');
	return page;
}

/** Opens the thread's reply box; returns it and its editor. */
async function openComposer(page: Page, l: 'en' | 'ar' = 'en') {
	const box = page.getByRole('region', { name: t('post.reply_composer', {}, l) });
	await box.getByRole('button', { name: t('post.reply_placeholder', {}, l) }).click();
	const editor = box.getByRole('textbox', { name: t('post.reply_label', {}, l), exact: true });
	await expect(editor).toBeVisible();
	return { box, editor };
}

/** A saved reply written straight to dmart, as the picker's Add stores it; its shortname. */
async function seedSavedReply(token: string, title: string, body: string): Promise<string> {
	const [rec] = await apiCreate(token, [
		content('staff_replies', 'auto', 'staff_reply', { title, body })
	]);
	return rec.shortname;
}

async function dropSavedReply(token: string, shortname: string): Promise<void> {
	await apiRequest(token, 'delete', [
		{ resource_type: 'content', subpath: 'staff_replies', shortname, attributes: {} }
	]);
}

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, MOD);
	await ensureMember(browser, MEMBER);
	const r = await apiRequest(
		await globalAdminToken(),
		'update',
		[
			{
				resource_type: 'user',
				subpath: 'users',
				shortname: MOD.username,
				attributes: { roles: [`${SPACE}_member`, `${SPACE}_moderator`] }
			}
		],
		'management'
	);
	expect(r.status, JSON.stringify(r.error)).toBe('success');
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const p of Object.values(opened)) await p.context().close();
	opened = {};
});

test('a moderator adds, finds, inserts, edits and deletes a saved reply; a member has none', async ({
	browser
}) => {
	const thread = await seedThread(await apiToken(MEMBER), { title: `Saved here ${RUN}` });
	const page = await openAs(browser, 'mod', MOD);
	await page.goto(thread.url);
	const { box, editor } = await openComposer(page);
	await editor.click();
	await page.keyboard.type('Dear all. ');

	await box.getByTestId('saved-replies-button').click();
	const picker = page.getByTestId('saved-replies');
	await expect(picker.getByRole('heading', { name: t('savedreplies.title') })).toBeVisible();
	await picker.getByTestId('saved-replies-manage').click();
	await picker.getByTestId('saved-reply-add').click();
	const title = `Welcome ${RUN}`;
	// an empty text is refused before anything is sent
	await picker.getByTestId('saved-reply-title').fill(title);
	await picker.getByTestId('saved-reply-save').click();
	await expect(picker.getByText(t('savedreplies.err_body_empty'))).toBeVisible();
	await picker.getByTestId('saved-reply-body').fill('Hi {author}, thanks for “{thread}”.');
	await picker.getByTestId('saved-reply-save').click();
	await expect(page.getByText(t('savedreplies.added'))).toBeVisible();
	await expect(picker.getByTestId('saved-reply').filter({ hasText: title })).toBeVisible();

	// back to the list: the search finds it, a click inserts it at the caret
	await picker.getByRole('button', { name: t('savedreplies.back') }).click();
	await picker.getByTestId('saved-replies-search').fill(`nothing like it ${RUN}`);
	await expect(
		picker.getByText(t('savedreplies.no_match', { query: `nothing like it ${RUN}` }))
	).toBeVisible();
	await picker.getByTestId('saved-replies-search').fill(`welcome ${RUN}`);
	await picker.getByRole('button', { name: t('savedreplies.insert', { title }) }).click();
	await expect(picker).toHaveCount(0);
	await expect(editor).toBeFocused();
	await page.keyboard.type(' Thanks.');
	await expect
		.poll(() => markdownOf(editor))
		.toBe(`Dear all. Hi ${MEMBER.displayname}, thanks for “${thread.title}”. Thanks.`);

	// Enter in the search inserts the first match
	await box.getByTestId('saved-replies-button').click();
	await picker.getByTestId('saved-replies-search').fill(title);
	await picker.getByTestId('saved-replies-search').press('Enter');
	await expect(picker).toHaveCount(0);
	await expect
		.poll(() => markdownOf(editor))
		.toContain(`Thanks.Hi ${MEMBER.displayname}, thanks for “${thread.title}”.`);

	// any staff member edits and deletes it
	await box.getByTestId('saved-replies-button').click();
	await picker.getByTestId('saved-replies-manage').click();
	const row = picker.getByTestId('saved-reply').filter({ hasText: title });
	await row.getByTestId('saved-reply-edit').click();
	await picker.getByTestId('saved-reply-body').fill('Edited: welcome, {author}.');
	await picker.getByTestId('saved-reply-save').click();
	await expect(page.getByText(t('savedreplies.edited'))).toBeVisible();
	await expect(row).toContainText('Edited: welcome, {author}.');
	await row.getByTestId('saved-reply-delete').click();
	await expect(row.getByText(t('savedreplies.delete_confirm', { title }))).toBeVisible();
	await row.getByTestId('saved-reply-delete-confirm').click();
	await expect(page.getByText(t('savedreplies.deleted'))).toBeVisible();
	await expect(picker.getByTestId('saved-reply').filter({ hasText: title })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(picker).toHaveCount(0);

	// a member's reply box: the toolbar, and no Saved replies
	const member = await openAs(browser, 'member', MEMBER);
	await member.goto(thread.url);
	const mine = await openComposer(member);
	await expect(mine.box.getByRole('button', { name: /^Bold/ })).toBeVisible();
	await expect(mine.box.getByTestId('saved-replies-button')).toHaveCount(0);
});

test('the warning’s reason takes a saved reply, cut to its limit; Escape closes only the picker', async ({
	browser
}) => {
	const token = await apiToken(MOD);
	const thread = await seedThread(await apiToken(MEMBER), { title: `Warned here ${RUN}` });
	const short = await seedSavedReply(token, `Rule 3 ${RUN}`, 'Rule 3, {author}: “{thread}”.');
	const long = await seedSavedReply(token, `Long ${RUN}`, 'L'.repeat(4990) + ' {author}');
	try {
		const page = await openAs(browser, 'mod', MOD);
		await page.goto(thread.url);
		await page.getByTestId('mod-menu').first().click();
		await page.getByRole('menuitem', { name: t('suspensions.warn_author') }).click();
		const dialog = page.getByTestId('mod-action-dialog');
		const reason = dialog.getByTestId('mod-action-reason');
		await dialog.getByTestId('saved-replies-button').click();
		const picker = page.getByTestId('saved-replies');
		await expect(picker).toBeVisible();
		// Escape closes the picker, and the warning stays open
		await page.keyboard.press('Escape');
		await expect(picker).toHaveCount(0);
		await expect(dialog).toBeVisible();

		await dialog.getByTestId('saved-replies-button').click();
		await picker
			.getByRole('button', { name: t('savedreplies.insert', { title: `Rule 3 ${RUN}` }) })
			.click();
		await expect(picker).toHaveCount(0);
		await expect(reason).toHaveValue(`Rule 3, ${MEMBER.displayname}: “${thread.title}”.`);
		await expect(reason).toBeFocused();

		await dialog.getByTestId('saved-replies-button').click();
		await picker
			.getByRole('button', { name: t('savedreplies.insert', { title: `Long ${RUN}` }) })
			.click();
		await expect(page.getByText(t('savedreplies.clipped', { max: 1000 }))).toBeVisible();
		await expect.poll(async () => (await reason.inputValue()).length).toBe(1000);
		await dialog.getByRole('button', { name: t('common.cancel') }).click();
		await expect(dialog).toHaveCount(0);
	} finally {
		await dropSavedReply(token, short);
		await dropSavedReply(token, long);
	}
});

test('every layout’s reply box has it; it reads in Arabic, right to left, in the dark', async ({
	browser
}) => {
	const root = await globalAdminToken();
	const token = await apiToken(MOD);
	const thread = await seedThread(await apiToken(MEMBER), { title: `Layouts ${RUN}` });
	const sn = await seedSavedReply(token, `تحية ${RUN}`, 'أهلًا {author}، شكرًا على «{thread}».');
	try {
		const page = await openAs(browser, 'mod', MOD);
		for (const layout of ['classic', 'saha', 'jawab', 'halqa'] as const) {
			await setForumLayout(root, layout);
			await page.goto(thread.url);
			const { box } = await openComposer(page);
			await box.getByTestId('saved-replies-button').click();
			const picker = page.getByTestId('saved-replies');
			await expect(picker.getByTestId('saved-reply').first(), layout).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(picker, layout).toHaveCount(0);
		}
		await setForumLayout(root, 'default');

		const ar = await openAs(browser, 'ar', MOD, { locale: 'ar', colorScheme: 'dark' });
		await ar.goto(thread.url);
		const { box, editor } = await openComposer(ar, 'ar');
		await expect(ar.locator('html')).toHaveAttribute('dir', 'rtl');
		const button = box.getByTestId('saved-replies-button');
		await expect(button).toHaveText(t('savedreplies.button', {}, 'ar'));
		await button.click();
		const picker = ar.getByTestId('saved-replies');
		await expect(
			picker.getByRole('heading', { name: t('savedreplies.title', {}, 'ar') })
		).toBeVisible();
		await expect(picker.getByTestId('saved-replies-manage')).toHaveText(
			t('savedreplies.manage', {}, 'ar')
		);
		// the dialog draws on the dark theme's popover, not a light box (a canvas turns any CSS
		// color, oklch included, into RGB)
		await expect(ar.locator('html')).toHaveClass(/\bdark\b/);
		const sum = await picker.evaluate((el) => {
			const c = document.createElement('canvas').getContext('2d')!;
			c.fillStyle = getComputedStyle(el).backgroundColor;
			c.fillRect(0, 0, 1, 1);
			const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
			return r + g + b;
		});
		expect(sum).toBeLessThan(3 * 128);
		await picker
			.getByRole('button', { name: t('savedreplies.insert', { title: `تحية ${RUN}` }, 'ar') })
			.click();
		await expect
			.poll(() => markdownOf(editor))
			.toBe(`أهلًا ${MEMBER.displayname}، شكرًا على «${thread.title}».`);
	} finally {
		await setForumLayout(root, 'default');
		await dropSavedReply(token, sn);
	}
});
