// Download my data, delete my account (round 2, feature 5), end to end. A member of its own (made
// for this run: a deleted name can never be used again, so no shared account) writes a thread and
// a reply; "Download my data" on their profile gives a JSON file named for them and the day that
// holds both, with their account. "Delete my account" asks for the username typed in, then signs
// them out and goes home, and their old thread shows its author as "Deleted member" (with no
// redirect to the sign-in page). The account can no longer sign in.
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import {
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	freshPublicMinute,
	loginViaUi,
	newAppPage,
	seedThread,
	signedInMark,
	t,
	test,
	type SeededThread,
	type User
} from './fixtures';

/** This run's own member (the e2e dmart outlives a single run). */
const RUN = Date.now().toString(36);
const LEAVER: User = {
	username: `e2e_leaver_${RUN}`,
	email: `e2e_leaver_${RUN}@e2e.test`,
	displayname: `Leaver ${RUN}`
};
const TITLE = `Leaving soon ${RUN}`;
const BODY = `My last words before I go, ${RUN}.`;
const REPLY = `One more thing, ${RUN}.`;

let seeded: SeededThread;
/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }, testInfo) => {
	// the ranks spec before it reads a few hundred times from /public in every layout: this spec and
	// the ones after it start on a minute of their own (playwright.config.ts ROUND2_PROJECTS)
	if (!process.env.E2E_ROUND2_ALONE) await freshPublicMinute(testInfo);
	await ensureMember(browser, LEAVER);
	seeded = await seedThread(await apiToken(LEAVER), { title: TITLE, body: BODY, replies: [REPLY] });
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

async function ownProfile(browser: Parameters<typeof newAppPage>[0]): Promise<Page> {
	const page = await newAppPage(browser);
	opened.leaver = page;
	await loginViaUi(page, LEAVER);
	await page.goto(`/u/${LEAVER.username}`);
	await expect(page.getByTestId('your-data')).toBeVisible();
	return page;
}

test('Download my data gives one JSON file with the member’s posts', async ({ browser }) => {
	const page = await ownProfile(browser);
	const button = page.getByRole('button', { name: t('yourdata.download'), exact: true });
	const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
	expect(download.suggestedFilename()).toMatch(
		new RegExp(`^montada-${LEAVER.username}-\\d{4}-\\d{2}-\\d{2}\\.json$`)
	);
	const file = JSON.parse(await readFile(await download.path(), 'utf8'));
	expect(file.format).toBe('montada-member-data');
	expect(file.account).toMatchObject({ username: LEAVER.username, email: LEAVER.email });
	expect(file.profile).toMatchObject({ display_name: LEAVER.displayname });
	expect(file.threads).toEqual([
		expect.objectContaining({
			title: TITLE,
			body: BODY,
			category: expect.objectContaining({ key: 'general' }),
			link: expect.stringContaining(seeded.url)
		})
	]);
	expect(file.replies).toEqual([
		expect.objectContaining({ body: REPLY, thread: expect.objectContaining({ title: TITLE }) })
	]);
	expect(file.incomplete).toEqual([]);
	await expect(toast(page, t('yourdata.downloaded'))).toBeVisible();
	// done: the button is free again, and the progress line empty
	await expect(button).toBeEnabled();
	await expect(page.getByTestId('your-data').getByRole('status')).toHaveText('');
});

test('Delete my account, with the username typed in, signs out; old posts show "Deleted member"', async ({
	browser
}) => {
	const page = await ownProfile(browser);
	await page.getByRole('button', { name: t('yourdata.delete'), exact: true }).click();
	const dialog = page.getByRole('dialog', { name: t('yourdata.dialog_title') });
	await expect(dialog).toBeVisible();
	await expect(dialog).toContainText(t('yourdata.point_final'));
	await expect(dialog).toContainText(t('yourdata.point_name', { user: LEAVER.username }));
	const submit = dialog.getByRole('button', { name: t('yourdata.submit'), exact: true });
	await expect(submit).toBeDisabled();
	const confirm = dialog.getByLabel(t('yourdata.confirm_label', { user: LEAVER.username }));
	await confirm.fill('someone_else');
	await expect(submit).toBeDisabled();
	await confirm.fill(LEAVER.username);
	await expect(submit).toBeEnabled();
	await submit.click();

	await expect(toast(page, t('yourdata.deleted'))).toBeVisible();
	await page.waitForURL((u) => u.pathname === '/');
	await expect(signedInMark(page)).toHaveCount(0);
	expect(await page.evaluate(() => localStorage.getItem('montada.token'))).toBeNull();

	// the old thread, read as a visitor in the same browser: its author is "Deleted member"
	await page.goto(seeded.url);
	await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
	await expect(page.getByText(t('yourdata.deleted_name'), { exact: true }).first()).toBeVisible();
	await expect(page.getByText(LEAVER.displayname)).toHaveCount(0);
	expect(new URL(page.url()).pathname).toBe(seeded.url);

	// the account can no longer sign in
	await expect(apiToken(LEAVER)).rejects.toThrow();
});
