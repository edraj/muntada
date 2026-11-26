// The moderation features of the 2026-12-03 round, end to end: the moderation log and moderator
// notes (feature 9), warnings and suspensions (feature 7), and the approval queue (feature 8). Its own pair of accounts (a moderator and a member), registered once; every
// test seeds its own threads (titles unique to the run).
import { type Browser, type Page } from '@playwright/test';
import { buildRoles } from '../../src/lib/model/permissions';
import {
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	DMART_URL,
	ensureMember,
	expect,
	freshPublicMinute,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	secrets,
	seedThread,
	setForumLayout,
	SPACE,
	t,
	test,
	USERS,
	type Json,
	type User
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

const MOD: User = { username: 'e2e_modr', email: 'e2e_modr@e2e.test', displayname: 'Mod Reem' };
const MEMBER: User = { username: 'e2e_mona', email: 'e2e_mona@e2e.test', displayname: 'Mona E2E' };

let opened: Record<string, Page> = {};

async function openAs(
	browser: Browser,
	name: string,
	user: User,
	viewport?: { width: number; height: number },
	locale: 'en' | 'ar' = 'en'
): Promise<Page> {
	const page = await newAppPage(browser, { ...(viewport ? { viewport } : {}), locale });
	opened[name] = page;
	await loginViaUi(page, user, locale);
	return page;
}

/** dmart's 401 and 403 answers to `page` from now on (a refused grant, as a page load meets it). */
function refusals(page: Page): string[] {
	const out: string[] = [];
	page.on('response', (r) => {
		if (r.url().startsWith(DMART_URL) && (r.status() === 401 || r.status() === 403))
			out.push(`${r.status()} ${r.request().method()} ${r.url()}`);
	});
	return out;
}

/** The page scrolls sideways (RTL phone layouts must not). */
const overflows = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

test.beforeAll(async ({ browser }, testInfo) => {
	await ensureMember(browser, MOD);
	await ensureMember(browser, MEMBER);
	// after the Halqa spec (not when run alone), start on a /public minute of our own: the specs
	// before it and this one's first tests shared one, and its sign-in pages met dmart's 429
	if (!process.env.E2E_MODERATION_ONLY) await freshPublicMinute(testInfo);
	// the moderator's ladder, as an admin's role change gives it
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

test.describe('moderation log and notes', () => {
	test('a pin is logged; the log filters by action', async ({ browser }) => {
		const thread = await seedThread(await apiToken(MEMBER), { title: `Log me ${RUN}` });
		const page = await openAs(browser, 'mod', MOD);
		await page.goto(thread.url);
		await page.getByTestId('mod-menu').first().click();
		await page.getByRole('menuitem', { name: t('moderation.pin') }).click();
		await expect(page.getByText(t('moderation.pinned_done'))).toBeVisible();

		await page.goto('/admin/moderation');
		await page.getByTestId('open-modlog').click();
		await expect(page.getByRole('heading', { name: t('modlog.title'), level: 1 })).toBeVisible();
		const entry = page.getByTestId('modlog-entry').filter({ hasText: thread.title });
		await expect(entry).toHaveAttribute('data-action', 'pin');
		await expect(entry.getByText(t('modlog.action_pin'))).toBeVisible();
		await expect(entry.getByRole('link', { name: thread.title })).toHaveAttribute(
			'href',
			thread.url
		);

		await page.getByTestId('modlog-filter-action').selectOption('lock');
		await expect(page.getByTestId('modlog-entry').filter({ hasText: thread.title })).toHaveCount(0);
		await page.getByTestId('modlog-filter-action').selectOption('pin');
		await page.getByTestId('modlog-filter-member').fill(MEMBER.username);
		await expect(page.getByTestId('modlog-entry').filter({ hasText: thread.title })).toBeVisible();
	});

	test('staff keep notes on a member; the member never sees the panel', async ({ browser }) => {
		const page = await openAs(browser, 'mod', MOD);
		await page.goto(`/u/${MEMBER.username}`);
		const panel = page.getByTestId('member-mod-panel');
		await expect(panel.getByText(t('modlog.panel_staff_only'))).toBeVisible();
		const note = `Asked twice to stop cross-posting ${RUN}`;
		await panel.getByTestId('mod-note-input').fill(note);
		await panel.getByRole('button', { name: t('modlog.note_add') }).click();
		await expect(page.getByText(t('modlog.note_added'))).toBeVisible();
		const item = panel.getByTestId('mod-note').filter({ hasText: note });
		await expect(item).toBeVisible();

		const member = await openAs(browser, 'member', MEMBER);
		await member.goto(`/u/${MEMBER.username}`);
		await expect(member.getByRole('heading', { name: MEMBER.displayname, level: 1 })).toBeVisible();
		await member.goto(`/u/${MOD.username}`);
		await expect(member.getByRole('heading', { name: MOD.displayname, level: 1 })).toBeVisible();
		await expect(member.getByTestId('member-mod-panel')).toHaveCount(0);

		// the author deletes their own note
		await item.getByTestId('mod-note-delete').click();
		await expect(page.getByText(t('modlog.note_deleted'))).toBeVisible();
		await expect(panel.getByTestId('mod-note').filter({ hasText: note })).toHaveCount(0);
	});
});

test.describe('warnings and suspensions', () => {
	test('a moderator warns a post’s author; the member is notified', async ({ browser }) => {
		const thread = await seedThread(await apiToken(MEMBER), { title: `Warn me ${RUN}` });
		const page = await openAs(browser, 'mod', MOD);
		await page.goto(thread.url);
		await page.getByTestId('mod-menu').first().click();
		await page.getByRole('menuitem', { name: t('suspensions.warn_author') }).click();
		const dialog = page.getByTestId('mod-action-dialog');
		await dialog.getByTestId('mod-action-submit').click();
		await expect(dialog.getByText(t('suspensions.reason_required'))).toBeVisible();
		await dialog.getByTestId('mod-action-reason').fill(`Stay on topic ${RUN}`);
		await dialog.getByTestId('mod-action-submit').click();
		await expect(
			page.getByText(t('suspensions.warn_done', { name: MEMBER.displayname }))
		).toBeVisible();
		// a moderator is told only admins suspend
		await page.goto(`/u/${MEMBER.username}`);
		const panel = page.getByTestId('member-mod-panel');
		await expect(panel.getByText(t('suspensions.suspend_admins_only'))).toBeVisible();
		await expect(
			panel.getByTestId('member-mod-history').getByText(`Stay on topic ${RUN}`)
		).toBeVisible();

		const member = await openAs(browser, 'member', MEMBER);
		await member.goto('/notifications');
		await expect(member.getByText(`Stay on topic ${RUN}`)).toBeVisible();
		await expect(member.getByText(t('suspensions.notif_warned'))).toBeVisible();
	});

	test('an admin suspends a member, who reads but cannot post, then lifts it', async ({
		adminPage,
		browser
	}) => {
		const thread = await seedThread(await apiToken(MEMBER), { title: `Suspended reader ${RUN}` });
		opened.admin = adminPage;
		await adminPage.goto(`/u/${MEMBER.username}`);
		const panel = adminPage.getByTestId('member-mod-panel');
		await panel.getByRole('button', { name: t('suspensions.suspend') }).click();
		const dialog = adminPage.getByTestId('mod-action-dialog');
		await dialog.getByRole('radio', { name: t('suspensions.days_3') }).check();
		await dialog.getByTestId('mod-action-reason').fill(`Cooling off ${RUN}`);
		await dialog.getByTestId('mod-action-submit').click();
		await expect(panel.getByTestId('suspension-status')).toContainText(`Cooling off ${RUN}`);

		const member = await openAs(browser, 'member', MEMBER);
		await member.goto(thread.url);
		const banner = member.getByTestId('suspended-banner');
		await expect(banner).toContainText(`Cooling off ${RUN}`);
		await expect(member.getByRole('heading', { name: thread.title, level: 1 })).toBeVisible();
		// no reply box and no "more actions" (edit, delete) on its own opening post
		await expect(member.getByRole('region', { name: t('post.reply_composer') })).toHaveCount(0);
		await expect(member.getByRole('button', { name: t('post.more_actions') })).toHaveCount(0);
		// the note under the thread agrees with the banner (not "only staff can reply")
		await expect(member.getByTestId('no-reply-note')).toHaveText(t('suspensions.reply_note'));

		await panel.getByRole('button', { name: t('suspensions.lift') }).click();
		await adminPage.getByTestId('mod-action-submit').click();
		await expect(
			adminPage.getByText(t('suspensions.lift_done', { name: MEMBER.displayname }))
		).toBeVisible();
		await expect(panel.getByTestId('suspension-status')).toHaveCount(0);
		await member.reload();
		await expect(member.getByRole('heading', { name: thread.title, level: 1 })).toBeVisible();
		await expect(member.getByTestId('suspended-banner')).toHaveCount(0);
		await expect(member.getByRole('region', { name: t('post.reply_composer') })).toBeVisible();
	});
});

test.describe('approval queue', () => {
	/** The server-admin prompt the queue card opens (dmart's own administrator signs in). */
	async function serverAdminRuns(page: Page, confirm: string): Promise<void> {
		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		const user = dialog.getByLabel(t('roles.prompt_username'), { exact: true });
		if (await user.isVisible()) {
			await user.fill('dmart');
			await dialog
				.getByLabel(t('roles.prompt_password'), { exact: true })
				.fill(secrets().adminPassword);
		}
		const submit = dialog.getByRole('button', { name: confirm, exact: true });
		await submit.click();
		const code = dialog.getByLabel(t('roles.prompt_code'), { exact: true });
		const outcome = await Promise.race([
			code.waitFor({ timeout: 60_000 }).then(() => 'code'),
			dialog.waitFor({ state: 'hidden', timeout: 60_000 }).then(() => 'closed')
		]);
		if (outcome === 'code') {
			await code.fill(secrets().mockOtp);
			await submit.click();
			await dialog.waitFor({ state: 'hidden', timeout: 60_000 });
		}
	}

	test('a newcomer’s thread waits for review; a moderator approves it; off again posts directly', async ({
		adminPage,
		browser
	}) => {
		opened.admin = adminPage;
		await adminPage.goto('/admin/settings');
		const card = adminPage.getByTestId('review-queue-card');
		await expect(card.getByTestId('review-queue-status')).toHaveText(t('queue.card_status_off'));
		await card.getByTestId('review-posts').fill('1');
		await card.getByTestId('review-queue-on').click();
		await serverAdminRuns(adminPage, t('queue.turn_on'));
		await expect(card.getByTestId('review-queue-status')).toHaveText(t('queue.card_status_on'));

		// a member who signs up now waits for review
		const NEW: User = {
			username: `e2e_nu_${RUN}`,
			email: `e2e_nu_${RUN}@e2e.test`,
			displayname: 'Nur E2E'
		};
		await ensureMember(browser, NEW);
		const nu = await openAs(browser, 'newcomer', NEW);
		const title = `Waiting thread ${RUN}`;
		await nu.goto('/new?category=general');
		await nu.getByLabel(t('post.title'), { exact: true }).fill(title);
		await nu.getByRole('textbox', { name: t('post.body'), exact: true }).fill('My first post.');
		await nu.getByRole('button', { name: t('post.create_submit'), exact: true }).click();
		await expect(nu.getByText(t('queue.thread_waiting'))).toBeVisible();
		await nu.waitForURL((u) => u.pathname === '/c/general');
		const box = nu.getByTestId('waiting-posts');
		await expect(box.getByTestId('waiting-post').filter({ hasText: title })).toBeVisible();
		await expect(
			box
				.getByTestId('waiting-post')
				.filter({ hasText: title })
				.getByText(t('queue.waiting_badge'), { exact: true })
		).toBeVisible();

		// nobody else sees it
		const member = await openAs(browser, 'member', MEMBER);
		await member.goto('/c/general');
		await expect(member.getByRole('heading', { level: 1 })).toBeVisible();
		await expect(member.getByText(title)).toHaveCount(0);
		await expect(member.getByTestId('waiting-posts')).toHaveCount(0);

		// a moderator approves it from the moderation page
		const mod = await openAs(browser, 'mod', MOD);
		await mod.goto('/admin/moderation');
		await mod.getByTestId('tab-waiting').click();
		const item = mod.getByTestId('waiting-item').filter({ hasText: title });
		await item.getByTestId('waiting-approve').click();
		await expect(mod.getByText(t('queue.approved_due', { name: NEW.displayname }))).toBeVisible();
		await expect(mod.getByTestId('waiting-item').filter({ hasText: title })).toHaveCount(0);

		// a record written outside the app (no schema): never offered for approval, shown to delete
		const junk = await apiRequest(await apiToken(NEW), 'create', [
			{
				resource_type: 'content',
				subpath: `pending/${NEW.username}/general`,
				shortname: 'auto',
				attributes: { payload: { content_type: 'json', body: { title: `Junk ${RUN}` } } }
			}
		]);
		expect(junk.status, JSON.stringify(junk.error)).toBe('success');
		await mod.reload();
		await mod.getByTestId('tab-waiting').click();
		const odd = mod
			.getByTestId('queue-malformed')
			.getByTestId('malformed-item')
			.filter({ hasText: NEW.displayname });
		await expect(odd).toContainText(t('queue.problem_schema'));
		await expect(mod.getByTestId('waiting-item').filter({ hasText: `Junk ${RUN}` })).toHaveCount(0);
		await odd.getByTestId('malformed-delete').click();
		await mod.getByTestId('malformed-submit').click();
		await expect(odd).toHaveCount(0);

		// now everyone reads it, by its author
		await member.reload();
		await expect(member.getByRole('link', { name: title })).toBeVisible();

		// off again: the member role posts directly
		await adminPage.reload();
		await card.getByTestId('review-queue-off').click();
		await serverAdminRuns(adminPage, t('queue.turn_off'));
		await expect(card.getByTestId('review-queue-status')).toHaveText(t('queue.card_status_off'));
	});
});

test.describe('in every layout', () => {
	/** Sets roles as dmart's own admin (as an admin's suspend, or the queue card, would). */
	async function rolesAs(user: string, roles: string[]): Promise<void> {
		const r = await apiRequest(
			await globalAdminToken(),
			'update',
			[{ resource_type: 'user', subpath: 'users', shortname: user, attributes: { roles } }],
			'management'
		);
		expect(r.status, JSON.stringify(r.error)).toBe('success');
	}
	/** The approval queue on or off, as the queue card leaves the server. */
	async function queue(on: boolean): Promise<void> {
		const g = await globalAdminToken();
		const member = buildRoles(SPACE, { queue: on }).find((x) => x.shortname === `${SPACE}_member`)!;
		const r = await apiRequest(
			g,
			'update',
			[
				{
					resource_type: 'role',
					subpath: 'roles',
					shortname: member.shortname,
					attributes: { permissions: member.permissions }
				}
			],
			'management'
		);
		expect(r.status, JSON.stringify(r.error)).toBe('success');
		const s = await apiRequest(g, 'update', [
			{
				resource_type: 'content',
				subpath: 'settings',
				shortname: 'forum',
				attributes: {
					payload: { content_type: 'json', body: { features: { review_new: on, review_posts: 3 } } }
				}
			}
		]);
		expect(s.status, JSON.stringify(s.error)).toBe('success');
	}

	test('the banner, the author’s waiting posts and the Warn item in Classic, Saha and Jawab', async ({
		browser
	}) => {
		test.setTimeout(300_000);
		const admin = await apiToken(USERS.admin);
		const SUS: User = {
			username: `e2e_sus_${RUN}`,
			email: `e2e_sus_${RUN}@e2e.test`,
			displayname: 'Sami E2E'
		};
		const NEW: User = {
			username: `e2e_new_${RUN}`,
			email: `e2e_new_${RUN}@e2e.test`,
			displayname: 'Nada E2E'
		};
		await ensureMember(browser, SUS);
		await ensureMember(browser, NEW);
		const host = await seedThread(await apiToken(MEMBER), { title: `Layouts host ${RUN}` });
		// a suspended member (its record and its role, as Suspend writes them)
		const g = await globalAdminToken();
		const rec = await apiRequest(g, 'create', [
			content(`standing/${SUS.username}`, 'suspension', 'suspension', {
				until: Date.now() + 86_400_000,
				reason: `Layout check ${RUN}`,
				roles: [`${SPACE}_member`],
				since: Date.now()
			})
		]);
		expect(rec.status, JSON.stringify(rec.error)).toBe('success');
		await rolesAs(SUS.username, [`${SPACE}_suspended`]);
		await queue(true);
		try {
			const sus = await openAs(browser, 'suspended', SUS);
			const nu = await openAs(browser, 'newcomer', NEW);
			const mod = await openAs(browser, 'mod', MOD);
			for (const layout of ['classic', 'saha', 'jawab'] as const) {
				await setForumLayout(admin, layout);
				// the suspended member's banner, on a category page and a thread
				await sus.goto('/c/general');
				await expect(sus.getByTestId('suspended-banner')).toContainText(`Layout check ${RUN}`);
				await sus.goto(host.url);
				await expect(sus.getByTestId('suspended-banner')).toBeVisible();
				await expect(sus.getByRole('region', { name: t('post.reply_composer') })).toHaveCount(0);

				// a newcomer's reply through the composer waits under the thread
				const text = `Waiting reply in ${layout} ${RUN}`;
				await nu.goto(host.url);
				const composer = nu.getByRole('region', { name: t('post.reply_composer') });
				await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
				await composer
					.getByRole('textbox', { name: t('post.reply_label'), exact: true })
					.fill(text);
				await composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
				await expect(nu.getByText(t('queue.reply_waiting'))).toBeVisible();
				await expect(nu.getByTestId('waiting-post').filter({ hasText: text })).toBeVisible();

				// a waiting thread is listed on its category's page for its author
				const title = `Waiting thread in ${layout} ${RUN}`;
				const made = await apiRequest(await apiToken(NEW), 'create', [
					content(`pending/${NEW.username}/general`, 'auto', 'thread_discussion', {
						title,
						body: 'x',
						tags: [],
						deleted: false,
						accepted_reply: null,
						poll: null,
						fields: {}
					})
				]);
				expect(made.status, JSON.stringify(made.error)).toBe('success');
				await nu.goto('/c/general');
				await expect(nu.getByTestId('waiting-post').filter({ hasText: title })).toBeVisible();

				// the moderator's menu on the post offers Warn the author
				await mod.goto(host.url);
				await mod.getByTestId('mod-menu').first().click();
				await expect(
					mod.getByRole('menuitem', { name: t('suspensions.warn_author') })
				).toBeVisible();
				await mod.keyboard.press('Escape');
			}
			// on a phone, in every layout: the banner and the author's waiting thread
			const phone = { width: 390, height: 844 };
			const susPhone = await openAs(browser, 'suspended-phone', SUS, phone);
			const nuPhone = await openAs(browser, 'newcomer-phone', NEW, phone);
			for (const layout of ['default', 'classic', 'saha', 'jawab'] as const) {
				await setForumLayout(admin, layout);
				await susPhone.goto('/c/general');
				await expect(susPhone.getByTestId('suspended-banner')).toBeVisible();
				await nuPhone.goto('/c/general');
				await expect(
					nuPhone.getByTestId('waiting-post').filter({ hasText: `Waiting thread in jawab ${RUN}` })
				).toBeVisible();
			}
		} finally {
			await setForumLayout(admin, 'default');
			await queue(false);
			await rolesAs(SUS.username, [`${SPACE}_member`]);
			await apiRequest(g, 'delete', [
				{
					resource_type: 'content',
					subpath: `standing/${SUS.username}`,
					shortname: 'suspension',
					attributes: {}
				}
			]);
		}
	});

	test('in Halqa: the banner over the list and the chat, no way to write, the waiting reply in the chat, Warn in a message', async ({
		browser
	}) => {
		test.setTimeout(300_000);
		const admin = await apiToken(USERS.admin);
		const SUS: User = {
			username: `e2e_hsus_${RUN}`,
			email: `e2e_hsus_${RUN}@e2e.test`,
			displayname: 'Hala E2E'
		};
		const NEW: User = {
			username: `e2e_hnew_${RUN}`,
			email: `e2e_hnew_${RUN}@e2e.test`,
			displayname: 'Hadi E2E'
		};
		await ensureMember(browser, SUS);
		await ensureMember(browser, NEW);
		const host = await seedThread(await apiToken(MEMBER), {
			title: `Halqa host ${RUN}`,
			replies: [`A message to warn about ${RUN}.`]
		});
		const g = await globalAdminToken();
		const rec = await apiRequest(g, 'create', [
			content(`standing/${SUS.username}`, 'suspension', 'suspension', {
				until: Date.now() + 86_400_000,
				reason: `Halqa check ${RUN}`,
				roles: [`${SPACE}_member`],
				since: Date.now()
			})
		]);
		expect(rec.status, JSON.stringify(rec.error)).toBe('success');
		await rolesAs(SUS.username, [`${SPACE}_suspended`]);
		await queue(true);
		await setForumLayout(admin, 'halqa');
		try {
			for (const [width, height] of [
				[1280, 800],
				[390, 844]
			]) {
				const at = `${width}px`;
				const sus = await openAs(browser, `suspended-${at}`, SUS, { width, height });
				// the list: the banner in the list column, under its header; no New thread
				await sus.goto('/');
				const column = sus.getByTestId('halqa-list-column');
				const banner = column.getByTestId('suspended-banner');
				await expect(banner, at).toContainText(`Halqa check ${RUN}`);
				const head = (await sus.getByTestId('halqa-column-header').boundingBox())!;
				const box = (await banner.boundingBox())!;
				expect(box.y, `${at}: the banner is under the list's header`).toBeGreaterThanOrEqual(
					head.y + head.height - 1
				);
				await expect(sus.getByTestId('halqa-compose'), at).toHaveCount(0);
				// the chat: the banner above its header, in the chat; no reply box, no reaction buttons
				await sus.goto(host.url);
				const chat = sus.getByTestId('halqa-chat');
				await expect(chat.getByRole('heading', { level: 1 }), at).toHaveText(host.title);
				const inChat = sus.locator('main').getByTestId('suspended-banner');
				await expect(inChat, at).toBeVisible();
				const header = (await chat.locator('header').first().boundingBox())!;
				const above = (await inChat.boundingBox())!;
				expect(above.y, at).toBeGreaterThanOrEqual(0);
				expect(
					above.y + above.height,
					`${at}: the banner is above the chat's header`
				).toBeLessThanOrEqual(header.y + 1);
				await expect(sus.getByRole('region', { name: t('post.reply_composer') }), at).toHaveCount(
					0
				);
				await expect(sus.getByRole('group', { name: t('engage.reactions') }), at).toHaveCount(0);
				await expect(sus.getByRole('button', { name: t('post.more_actions') }), at).toHaveCount(0);
			}

			// a newcomer's reply from the docked composer waits in the chat, above the composer, and
			// is not a message
			const nu = await openAs(browser, 'newcomer', NEW, { width: 1280, height: 800 });
			await nu.goto(host.url);
			const messages = nu.getByTestId('reply-card');
			await expect(messages).toHaveCount(1);
			const text = `Waiting reply in halqa ${RUN}`;
			const composer = nu.getByRole('region', { name: t('post.reply_composer') });
			await composer.getByRole('button', { name: t('post.reply_placeholder') }).click();
			await composer.getByRole('textbox', { name: t('post.reply_label'), exact: true }).fill(text);
			await composer.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
			await expect(nu.getByText(t('queue.reply_waiting'))).toBeVisible();
			const waiting = nu
				.getByTestId('halqa-chat')
				.getByTestId('waiting-post')
				.filter({ hasText: text });
			await expect(waiting).toBeVisible();
			await expect(nu.getByTestId('waiting-posts')).toHaveCount(1);
			await expect(messages).toHaveCount(1);
			const box = (await nu.getByTestId('waiting-posts').boundingBox())!;
			const dock = (await nu.getByTestId('halqa-composer').boundingBox())!;
			expect(box.y + box.height, 'the waiting box is above the reply box').toBeLessThanOrEqual(
				dock.y + 1
			);
			// on a phone too
			await nu.setViewportSize({ width: 390, height: 844 });
			await nu.reload();
			await expect(
				nu.getByTestId('halqa-chat').getByTestId('waiting-post').filter({ hasText: text })
			).toBeVisible();

			// a waiting thread shows in the list column of its category, for its author
			const title = `Waiting thread in halqa ${RUN}`;
			const made = await apiRequest(await apiToken(NEW), 'create', [
				content(`pending/${NEW.username}/general`, 'auto', 'thread_discussion', {
					title,
					body: 'x',
					tags: [],
					deleted: false,
					accepted_reply: null,
					poll: null,
					fields: {}
				})
			]);
			expect(made.status, JSON.stringify(made.error)).toBe('success');
			await nu.setViewportSize({ width: 1280, height: 800 });
			await nu.goto('/c/general');
			await expect(
				nu.getByTestId('halqa-list-column').getByTestId('waiting-post').filter({ hasText: title })
			).toBeVisible();

			// the moderator's menu on a message (its tools) offers Warn the author
			const mod = await openAs(browser, 'mod', MOD, { width: 1280, height: 800 });
			await mod.goto(host.url);
			const message = mod.getByTestId('reply-card').first();
			await message.getByTestId('halqa-bubble').hover();
			await message.getByTestId('halqa-tools').getByTestId('mod-menu').click();
			await expect(mod.getByRole('menuitem', { name: t('suspensions.warn_author') })).toBeVisible();
			await mod.keyboard.press('Escape');
		} finally {
			await setForumLayout(admin, 'default');
			await queue(false);
			await rolesAs(SUS.username, [`${SPACE}_member`]);
			await apiRequest(g, 'delete', [
				{
					resource_type: 'content',
					subpath: `standing/${SUS.username}`,
					shortname: 'suspension',
					attributes: {}
				}
			]);
		}
	});
});

test.describe('with the merged features', () => {
	async function asGlobal(
		rt: string,
		subpath: string,
		shortname: string,
		attributes: Json,
		space?: string
	) {
		const r = await apiRequest(
			await globalAdminToken(),
			'update',
			[{ resource_type: rt, subpath, shortname, attributes }],
			space
		);
		expect(r.status, JSON.stringify(r.error)).toBe('success');
	}

	test('a suspended member walks the forum without one refused read, and can RSVP or edit nothing', async ({
		browser
	}) => {
		test.setTimeout(240_000);
		const SUS: User = {
			username: `e2e_walk_${RUN}`,
			email: `e2e_walk_${RUN}@e2e.test`,
			displayname: 'Walk E2E'
		};
		await ensureMember(browser, SUS);
		// its own thread with an event, answered by another member, before the suspension
		const start = Date.now() + 2 * 86_400_000;
		const host = await seedThread(await apiToken(SUS), { title: `Walk event ${RUN}` });
		await asGlobal('content', host.subpath, host.shortname, {
			payload: {
				content_type: 'json',
				body: {
					event: {
						start,
						end: null,
						tz: 'UTC',
						location: 'Hall',
						link: null,
						until: start + 3_600_000
					}
				}
			}
		});
		const rsvp = await apiRequest(await apiToken(MEMBER), 'create', [
			{
				resource_type: 'json',
				subpath: `${host.subpath}/${host.shortname}`,
				shortname: `rsvp_walk${RUN}`,
				attributes: { is_active: true, payload: { content_type: 'json', body: { rsvp: 'going' } } }
			}
		]);
		expect(rsvp.status, JSON.stringify(rsvp.error)).toBe('success');
		// the announcement bar on, for everyone
		await asGlobal('content', 'settings', 'forum', {
			payload: {
				content_type: 'json',
				body: {
					announcement: {
						on: true,
						text: `Walk notice ${RUN}`,
						tone: 'info',
						audience: 'everyone',
						ends_at: null
					}
				}
			}
		});
		// suspended, as Suspend leaves it
		const g = await globalAdminToken();
		const rec = await apiRequest(g, 'create', [
			content(`standing/${SUS.username}`, 'suspension', 'suspension', {
				until: Date.now() + 86_400_000,
				reason: `Walk ${RUN}`,
				roles: [`${SPACE}_member`],
				since: Date.now()
			})
		]);
		expect(rec.status, JSON.stringify(rec.error)).toBe('success');
		await asGlobal('user', 'users', SUS.username, { roles: [`${SPACE}_suspended`] }, 'management');
		try {
			const page = await openAs(browser, 'suspended', SUS);
			const refused = refusals(page);
			for (const path of [
				'/',
				'/events',
				'/members',
				'/c/general',
				'/notifications',
				'/saved',
				'/following',
				`/u/${SUS.username}`,
				'/new',
				host.url
			]) {
				await page.goto(path);
				await expect(page.getByTestId('suspended-banner')).toBeVisible();
				await expect(page.getByTestId('announcement-bar')).toContainText(`Walk notice ${RUN}`);
			}
			// the thread: the event shows with its answers, but no RSVP button and no Edit
			const card = page.getByTestId('event-card');
			await expect(card).toBeVisible();
			await expect(card.getByTestId('rsvp-going')).toContainText('1');
			await expect(card.getByRole('button', { name: /going/i })).toHaveCount(0);
			await expect(card.getByTestId('event-edit')).toHaveCount(0);
			await page.goto('/events');
			await expect(page.getByText(`Walk event ${RUN}`)).toBeVisible();
			await page.waitForLoadState('networkidle');
			expect(refused, 'no read refused on any page').toEqual([]);
			// and dmart refuses its RSVP all the same
			const tried = await apiRequest(await apiToken(SUS), 'create', [
				{
					resource_type: 'json',
					subpath: `${host.subpath}/${host.shortname}`,
					shortname: `rsvp_walk2${RUN}`,
					attributes: {
						is_active: true,
						payload: { content_type: 'json', body: { rsvp: 'going' } }
					}
				}
			]);
			expect(tried.status).toBe('failed');
		} finally {
			await asGlobal('user', 'users', SUS.username, { roles: [`${SPACE}_member`] }, 'management');
			await apiRequest(g, 'delete', [
				{
					resource_type: 'content',
					subpath: `standing/${SUS.username}`,
					shortname: 'suspension',
					attributes: {}
				}
			]);
			await asGlobal('content', 'settings', 'forum', {
				payload: {
					content_type: 'json',
					body: {
						announcement: { on: false, text: '', tone: 'info', audience: 'everyone', ends_at: null }
					}
				}
			});
		}
	});

	test('in Arabic on a phone: the banner, the suspend dialog and the waiting box fit, right to left', async ({
		browser
	}) => {
		test.setTimeout(240_000);
		const phone = { width: 390, height: 844 };
		const SUS: User = {
			username: `e2e_rtl_${RUN}`,
			email: `e2e_rtl_${RUN}@e2e.test`,
			displayname: 'سامي'
		};
		await ensureMember(browser, SUS);
		const g = await globalAdminToken();
		const rec = await apiRequest(g, 'create', [
			content(`standing/${SUS.username}`, 'suspension', 'suspension', {
				until: Date.now() + 86_400_000,
				reason: 'سبب الإيقاف للاختبار',
				roles: [`${SPACE}_member`],
				since: Date.now()
			})
		]);
		expect(rec.status, JSON.stringify(rec.error)).toBe('success');
		await asGlobal('user', 'users', SUS.username, { roles: [`${SPACE}_suspended`] }, 'management');
		try {
			const sus = await openAs(browser, 'suspended-ar', SUS, phone, 'ar');
			await sus.goto('/c/general');
			const banner = sus.getByTestId('suspended-banner');
			await expect(banner).toContainText('سبب الإيقاف للاختبار');
			expect(await sus.evaluate(() => document.documentElement.dir)).toBe('rtl');
			expect(await overflows(sus), 'the banner page scrolls sideways').toBe(false);

			// an admin's suspend dialog on a phone, in Arabic
			const adminPhone = await newAppPage(browser, { viewport: phone, locale: 'ar' });
			opened.admin = adminPhone;
			await loginViaUi(adminPhone, USERS.admin, 'ar');
			await adminPhone.goto(`/u/${MEMBER.username}`);
			await adminPhone
				.getByTestId('member-mod-panel')
				.getByRole('button', { name: t('suspensions.suspend', {}, 'ar') })
				.click();
			const dialog = adminPhone.getByTestId('mod-action-dialog');
			await expect(dialog).toBeVisible();
			await expect(
				dialog.getByRole('radio', { name: t('suspensions.days_7', {}, 'ar') })
			).toBeVisible();
			const box = await dialog.boundingBox();
			expect(box!.x).toBeGreaterThanOrEqual(0);
			expect(box!.x + box!.width).toBeLessThanOrEqual(phone.width + 1);
			expect(await overflows(adminPhone), 'the dialog page scrolls sideways').toBe(false);
			await adminPhone.keyboard.press('Escape');

			// a newcomer's waiting box, in Arabic on a phone (the queue on, as its card leaves it)
			const NEW: User = {
				username: `e2e_rtlnu_${RUN}`,
				email: `e2e_rtlnu_${RUN}@e2e.test`,
				displayname: 'نادية'
			};
			await ensureMember(browser, NEW);
			await asGlobal('content', 'settings', 'forum', {
				payload: { content_type: 'json', body: { features: { review_new: true, review_posts: 3 } } }
			});
			try {
				const made = await apiRequest(await apiToken(NEW), 'create', [
					content(`pending/${NEW.username}/general`, 'auto', 'thread_discussion', {
						title: `موضوع ينتظر ${RUN}`,
						body: 'نص',
						tags: [],
						deleted: false,
						accepted_reply: null,
						poll: null,
						fields: {}
					})
				]);
				expect(made.status, JSON.stringify(made.error)).toBe('success');
				const nu = await openAs(browser, 'newcomer-ar', NEW, phone, 'ar');
				await nu.goto('/c/general');
				await expect(
					nu.getByTestId('waiting-post').filter({ hasText: `موضوع ينتظر ${RUN}` })
				).toBeVisible();
				expect(await overflows(nu), 'the waiting box page scrolls sideways').toBe(false);
			} finally {
				await asGlobal('content', 'settings', 'forum', {
					payload: { content_type: 'json', body: { features: { review_new: false } } }
				});
			}
		} finally {
			await asGlobal('user', 'users', SUS.username, { roles: [`${SPACE}_member`] }, 'management');
			await apiRequest(g, 'delete', [
				{
					resource_type: 'content',
					subpath: `standing/${SUS.username}`,
					shortname: 'suspension',
					attributes: {}
				}
			]);
		}
	});
});
