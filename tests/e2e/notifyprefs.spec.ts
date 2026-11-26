// Notification settings (round 3, feature 6). A member of this spec's own opens Settings on the
// notifications page and switches alert groups off: their alerts leave the bell's count, the
// inbox and the pop-ups (moderation notices always stay), and switching a group back on brings
// them back, since they were only hidden. Every layout shows the same settings (Arabic, dark).
// With Montada's plugins (E2E_PLUGINS=1) quiet hours appear too: saved with the browser's time
// zone, and montada_push sends nothing during them while the alert waits in the inbox.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createECDH } from 'node:crypto';
import type { Browser, Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	APP_URL,
	DMART_URL,
	SPACE,
	apiCreate,
	apiRequest,
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	freshPublicMinute,
	globalAdminToken,
	loginViaUi,
	newAppContext,
	pointAtE2eDmart,
	seedThread,
	setForumLayout,
	t,
	test,
	USERS,
	type SeededThread,
	type User
} from './fixtures';

const PLUGINS = !!process.env.E2E_PLUGINS;
/** Makes this run's names unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
const NADIA: User = {
	username: `e2e_nadia_${RUN}`,
	email: `e2e_nadia_${RUN}@e2e.test`,
	displayname: 'Nadia E2E'
};

let opened: Record<string, Page> = {};
let thread: SeededThread;

test.beforeAll(async ({ browser }, testInfo) => {
	// the sign-up below reads as a visitor
	if (!process.env.E2E_ROUND3_ALONE) await freshPublicMinute(testInfo);
	for (const u of [USERS.carol, NADIA]) await ensureMember(browser, u);
	thread = await seedThread(await apiToken(NADIA), { title: `Settings ${RUN}` });
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

async function signedIn(browser: Browser, o: { locale?: 'en' | 'ar'; dark?: boolean } = {}) {
	const context = await newAppContext(browser, {
		locale: o.locale,
		...(o.dark ? { colorScheme: 'dark' as const } : {})
	});
	const page = await context.newPage();
	opened[`nadia-${Object.keys(opened).length}`] = page;
	await loginViaUi(page, NADIA, o.locale);
	return page;
}

const settingsButton = (page: Page, l: 'en' | 'ar' = 'en') =>
	page.getByRole('button', { name: t('notifyprefs.open', {}, l), exact: true });
const groupSwitch = (page: Page, group: string, l: 'en' | 'ar' = 'en') =>
	page
		.getByTestId('notify-settings')
		.getByRole('switch', { name: t(`notifyprefs.group_${group}`, {}, l), exact: true });
const bell = (page: Page) => page.getByTestId('notification-bell').first();
const unreadLabel = (n: number) => t('engage.bell_unread', { count: n, n });
const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text });
/** The inbox's rows with the phrase of `phraseKey` (never a pop-up's). */
const rowsOf = (page: Page, phraseKey: string, l: 'en' | 'ar' = 'en') =>
	page
		.getByTestId('inbox-list')
		.getByRole('listitem')
		.filter({ hasText: t(phraseKey, {}, l) });

/** Nadia's stored settings body, read with her own session (null when there are none). */
async function storedPrefs(): Promise<{ off?: string[]; quiet: Record<string, unknown> } | null> {
	const token = await apiToken(NADIA);
	const r = await fetch(
		`${DMART_URL}/managed/entry/content/${SPACE}/prefs/${NADIA.username}/notify?retrieve_json_payload=true`,
		{ headers: { authorization: `Bearer ${token}` } }
	);
	if (!r.ok) return null;
	const j = (await r.json()) as { payload?: { body?: never } };
	return j.payload?.body ?? null;
}

/** An alert in Nadia's inbox from Carol, as the app's client makes one. */
async function alertNadia(body: Record<string, unknown>) {
	await apiCreate(await apiToken(USERS.carol), [
		{
			resource_type: 'content',
			subpath: `notifications/${NADIA.username}`,
			shortname: 'auto',
			attributes: {
				is_active: true,
				payload: {
					content_type: 'json',
					schema_shortname: 'notification',
					body: {
						kind: 'reply',
						actor: USERS.carol.username,
						target: { subpath: `/${thread.subpath}`, shortname: thread.shortname },
						excerpt: `For Nadia ${RUN}`,
						read: false,
						...body
					}
				}
			}
		}
	]);
}

/** Marks every alert of Nadia's read and takes her settings and devices away (a clean start). */
async function clean() {
	const token = await apiToken(NADIA);
	for (const shortname of ['notify', 'push'])
		await apiRequest(token, 'delete', [
			{ resource_type: 'content', subpath: `prefs/${NADIA.username}`, shortname, attributes: {} }
		]);
	const q = await fetch(`${DMART_URL}/managed/query`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
		body: JSON.stringify({
			type: 'search',
			space_name: SPACE,
			subpath: `notifications/${NADIA.username}`,
			exact_subpath: true,
			filter_types: ['content'],
			search: '@payload.body.read:false',
			limit: 100
		})
	});
	const records = ((await q.json()) as { records?: { shortname: string }[] }).records ?? [];
	if (records.length)
		await apiRequest(
			token,
			'patch',
			records.map((r) => ({
				resource_type: 'content',
				subpath: `notifications/${NADIA.username}`,
				shortname: r.shortname,
				attributes: { payload: { content_type: 'json', body: { read: true } } }
			}))
		);
}

test.describe('without the plugins', () => {
	test.skip(PLUGINS, 'the plugin-on run tests quiet hours');

	test('a group switched off leaves the bell, the inbox and the pop-ups, and comes back on', async ({
		browser
	}) => {
		await clean();
		const page = await signedIn(browser);
		await page.goto('/notifications');
		await settingsButton(page).click();
		const panel = page.getByTestId('notify-settings');
		await expect(panel).toContainText(t('notifyprefs.always_on'));
		// one switch per group an alert is in, and Other; no badges (they send none)
		await expect(panel.getByRole('switch')).toHaveCount(5);
		for (const g of ['replies', 'mentions', 'reactions', 'follows', 'other'])
			await expect(groupSwitch(page, g), g).toBeChecked();
		await expect(panel).not.toContainText(t('notifyprefs.group_badges'));
		// no quiet hours without the push plugin
		await expect(page.getByTestId('quiet-hours')).toHaveCount(0);

		await groupSwitch(page, 'mentions').click();
		await expect(groupSwitch(page, 'mentions')).not.toBeChecked();
		await expect(page.getByTestId('notify-status')).toHaveText(t('notifyprefs.saved'));
		await expect.poll(async () => (await storedPrefs())?.off).toEqual(['mentions']);

		// live: the reply pops up, the mention doesn't; the bell counts the reply only
		await alertNadia({ kind: 'mention' });
		await alertNadia({ kind: 'reply' });
		await expect(toast(page, t('engage.notif_reply'))).toBeVisible();
		await expect(bell(page)).toHaveAccessibleName(unreadLabel(1));
		await expect(rowsOf(page, 'engage.notif_reply')).toHaveCount(1);
		await expect(rowsOf(page, 'engage.notif_mention')).toHaveCount(0);
		expect(await toast(page, t('engage.notif_mention')).count()).toBe(0);

		// on again: the mention was only hidden
		await groupSwitch(page, 'mentions').click();
		await expect(groupSwitch(page, 'mentions')).toBeChecked();
		await expect(rowsOf(page, 'engage.notif_mention')).toHaveCount(1);
		await expect(bell(page)).toHaveAccessibleName(unreadLabel(2));
		// dmart stores no empty list: nothing switched off is no `off`
		await expect.poll(async () => (await storedPrefs())?.off ?? 'none').toBe('none');

		// a fresh page reads the same: nothing hidden
		await page.reload();
		await expect(bell(page)).toHaveAccessibleName(unreadLabel(2));
	});

	test('with every group off, moderation notices still show', async ({ browser }) => {
		await clean();
		const page = await signedIn(browser);
		await page.goto('/notifications');
		await settingsButton(page).click();
		for (const g of ['replies', 'mentions', 'reactions', 'follows', 'other']) {
			await groupSwitch(page, g).click();
			await expect(groupSwitch(page, g)).not.toBeChecked();
		}
		await expect
			.poll(async () => (await storedPrefs())?.off?.sort())
			.toEqual(['follows', 'mentions', 'other', 'reactions', 'replies']);
		await alertNadia({ kind: 'reply' });
		await alertNadia({ kind: 'quote' });
		await alertNadia({ kind: 'accepted' });
		await alertNadia({ kind: 'moderation', action: 'locked' });
		await expect(toast(page, t('engage.notif_moderation_locked'))).toBeVisible();
		await expect(bell(page)).toHaveAccessibleName(unreadLabel(1));
		await expect(rowsOf(page, 'engage.notif_moderation_locked')).toHaveCount(1);
		for (const k of ['engage.notif_reply', 'engage.notif_quote', 'engage.notif_accepted'])
			await expect(rowsOf(page, k), k).toHaveCount(0);
		await clean();
	});

	test('every layout offers the settings, in Arabic and dark too', async ({ browser }) => {
		await clean();
		const admin = await apiToken(USERS.admin);
		const page = await signedIn(browser, { locale: 'ar', dark: true });
		try {
			for (const layout of ['classic', 'saha', 'jawab', 'halqa'] as LayoutKey[]) {
				await setForumLayout(admin, layout);
				await page.goto('/notifications');
				await settingsButton(page, 'ar').click();
				await expect(groupSwitch(page, 'replies', 'ar'), layout).toBeChecked();
				await expect(page.getByTestId('notify-settings'), layout).toContainText(
					t('notifyprefs.always_on', {}, 'ar')
				);
			}
			// it works there too (Halqa): replies off hides a reply
			await groupSwitch(page, 'replies', 'ar').click();
			await expect(groupSwitch(page, 'replies', 'ar')).not.toBeChecked();
			await expect.poll(async () => (await storedPrefs())?.off).toEqual(['replies']);
			await alertNadia({ kind: 'reply' });
			await alertNadia({ kind: 'mention' });
			await expect(rowsOf(page, 'engage.notif_mention', 'ar')).toHaveCount(1);
			await expect(rowsOf(page, 'engage.notif_reply', 'ar')).toHaveCount(0);
		} finally {
			await setForumLayout(admin, 'default');
			await clean();
		}
	});

	test('before Update forum the page offers no settings; an admin sees the hint', async ({
		browser,
		adminPage
	}) => {
		opened.admin = adminPage;
		const root = await globalAdminToken();
		const marker = {
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'notify_prefs_ready'
		};
		const r = await apiRequest(root, 'delete', [{ ...marker, attributes: {} }]);
		expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
		try {
			const page = await signedIn(browser);
			await page.goto('/notifications');
			await expect(
				page.getByRole('heading', { name: t('engage.notifications'), exact: true })
			).toBeVisible();
			await expect(settingsButton(page)).toHaveCount(0);
			await expect(page.getByTestId('notify-needs-update')).toHaveCount(0);
			await adminPage.goto('/notifications');
			await expect(adminPage.getByTestId('notify-needs-update')).toContainText(
				t('notifyprefs.needs_update')
			);
			await expect(settingsButton(adminPage)).toHaveCount(0);
		} finally {
			const back = await apiRequest(root, 'create', [
				{
					...marker,
					attributes: {
						is_active: true,
						payload: { content_type: 'json', body: { prefs: 'notify' } }
					}
				}
			]);
			expect(back.status, JSON.stringify(back.error ?? null)).toBe('success');
		}
	});
});

test.describe('with Montada’s push plugin', () => {
	test.skip(!PLUGINS, 'needs the plugin-on run (E2E_PLUGINS=1)');

	let server: Server;
	let origin = '';
	const got: string[] = [];

	test.beforeAll(async () => {
		server = createServer((q, s) => {
			q.resume();
			q.on('end', () => {
				got.push(q.url ?? '');
				s.statusCode = 201;
				s.end();
			});
		});
		await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
		origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});
	test.afterAll(async () => {
		await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
	});

	test('quiet hours keep the phone silent, in the browser’s time zone; the inbox still gets the alert', async ({
		browser
	}) => {
		test.setTimeout(180_000);
		await clean();
		// a zone far from the host's: what is saved comes from the browser
		const zone = 'Pacific/Kiritimati';
		const context = await browser.newContext({
			baseURL: APP_URL,
			timezoneId: zone,
			locale: 'en-US'
		});
		await pointAtE2eDmart(context);
		const page = await context.newPage();
		opened.nadia = page;
		await loginViaUi(page, NADIA);

		// a device on the stand-in push service, as the device switch stores one
		const ua = createECDH('prime256v1');
		ua.generateKeys();
		const path = `/push/nadia-${RUN}`;
		const token = await apiToken(NADIA);
		const device = {
			endpoint: `${origin}${path}`,
			keys: {
				p256dh: Buffer.from(ua.getPublicKey()).toString('base64url'),
				auth: Buffer.from('nadia-auth-16byt').toString('base64url')
			},
			label: 'Test',
			created: new Date().toISOString()
		};
		const stored = await apiRequest(token, 'create', [
			{
				resource_type: 'content',
				subpath: `prefs/${NADIA.username}`,
				shortname: 'push',
				attributes: {
					is_active: true,
					payload: {
						content_type: 'json',
						schema_shortname: 'push_devices',
						body: { devices: [device] }
					}
				}
			}
		]);
		expect(stored.status, JSON.stringify(stored.error ?? null)).toBe('success');

		await page.goto('/notifications');
		await settingsButton(page).click();
		const quiet = page.getByTestId('quiet-hours');
		await expect(quiet).toContainText(t('notifyprefs.quiet_description'));
		await quiet.getByRole('switch', { name: t('notifyprefs.quiet_title') }).click();
		await expect
			.poll(async () => (await storedPrefs())?.quiet)
			.toEqual({
				on: true,
				from: '22:00',
				to: '07:00',
				tz: zone
			});
		await expect(page.getByTestId('quiet-zone')).toContainText(zone);

		// from an hour ago to an hour from now, on the browser's clock
		const wall = (ms: number) =>
			new Intl.DateTimeFormat('en', {
				timeZone: zone,
				hour: '2-digit',
				minute: '2-digit',
				hourCycle: 'h23'
			}).format(new Date(ms));
		const from = wall(Date.now() - 3_600_000);
		const to = wall(Date.now() + 3_600_000);
		await page.getByLabel(t('notifyprefs.quiet_from'), { exact: true }).fill(from);
		await page.getByLabel(t('notifyprefs.quiet_to'), { exact: true }).fill(to);
		await expect
			.poll(async () => (await storedPrefs())?.quiet)
			.toEqual({ on: true, from, to, tz: zone });

		// an alert now: in the inbox, never on the phone
		await alertNadia({ kind: 'reply' });
		await expect(rowsOf(page, 'engage.notif_reply')).toHaveCount(1);
		await page.waitForTimeout(3_000);
		expect(got.filter((p) => p === path)).toEqual([]);

		// quiet hours off: the next alert reaches the phone (once montada_push's 15 s are over)
		await quiet.getByRole('switch', { name: t('notifyprefs.quiet_title') }).click();
		await expect.poll(async () => (await storedPrefs())?.quiet.on).toBe(false);
		await page.waitForTimeout(16_000);
		await alertNadia({ kind: 'mention' });
		await expect.poll(() => got.filter((p) => p === path).length, { timeout: 20_000 }).toBe(1);
		await clean();
	});
});
