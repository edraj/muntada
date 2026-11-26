// Phone notifications (round 2, feature 12). In the plugin-on run (E2E_PLUGINS=1: global-setup
// installed Montada's plugins next to the e2e dmart, with 127.0.0.1 allowed as a push service)
// Bob turns them on from the notifications page: Chromium grants the permission, the service
// worker is registered, and the browser's subscription is stored among his devices. Headless
// Chromium can't reach a real push service, so PushManager's subscribe and getSubscription are
// stubbed with a subscription on a stand-in push service this spec runs: an alert in Bob's inbox
// then reaches it from montada_push, encrypted for that subscription, and the same message given
// to the service worker (DevTools' push delivery) shows the notification. Off removes it all.
// Without the plugins (the usual run) the page offers nothing of it.
import { createECDH } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser, type CDPSession, type Page } from '@playwright/test';
import { decrypt } from '../../plugins/montada/lib/webpush.mjs';
import {
	APP_URL,
	DMART_URL,
	SPACE,
	apiCreate,
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	loginViaUi,
	newAppContext,
	seedThread,
	t,
	test,
	USERS
} from './fixtures';

const PLUGINS = !!process.env.E2E_PLUGINS;
const b64u = (x: Uint8Array) => Buffer.from(x).toString('base64url');

let opened: Record<string, Page> = {};
let borrowed: Record<string, Page> = {};

test.beforeAll(async ({ browser }) => {
	for (const u of [USERS.bob, USERS.carol]) await ensureMember(browser, u);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, { ...opened, ...borrowed });
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
	borrowed = {};
});

const pushSwitch = (page: Page) => page.getByRole('switch', { name: t('push.switch_label') });
const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

test.describe('without Montada’s push plugin', () => {
	test.skip(PLUGINS, 'the plugin-on run has the plugin');

	test('the notifications page offers no phone notifications', async ({ browser }) => {
		const context = await newAppContext(browser);
		await context.grantPermissions(['notifications'], { origin: APP_URL });
		const page = await context.newPage();
		opened.bob = page;
		await loginViaUi(page, USERS.bob);
		const key = page.waitForResponse((r) => r.url().endsWith('/montada_api/push-key'));
		await page.goto('/notifications');
		expect((await key).ok()).toBe(false);
		await expect(
			page.getByRole('heading', { name: t('engage.notifications'), exact: true })
		).toBeVisible();
		await expect(pushSwitch(page)).toHaveCount(0);
		await expect(page.getByTestId('push-device')).toHaveCount(0);
		await expect(page.getByTestId('push-ios-hint')).toHaveCount(0);
		// and no service worker for anyone
		expect(
			await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()))
		).toBe(false);
	});
});

test.describe('with Montada’s push plugin', () => {
	test.skip(!PLUGINS, 'needs the plugin-on run (E2E_PLUGINS=1)');

	/** The stand-in push service: what it received, by path. */
	let server: Server;
	let origin = '';
	const got: { path: string; headers: Record<string, unknown>; body: Buffer }[] = [];
	/**
	 * Chromium's new headless mode: the old headless shell answers `Notification.permission`
	 * "denied" even with the permission granted (its Permissions API says "granted").
	 */
	let headless: Browser;

	test.beforeAll(async () => {
		headless = await chromium.launch({ channel: 'chromium', headless: true });
		server = createServer((q, s) => {
			const chunks: Buffer[] = [];
			q.on('data', (c) => chunks.push(c));
			q.on('end', () => {
				got.push({ path: q.url ?? '', headers: q.headers, body: Buffer.concat(chunks) });
				s.statusCode = 201;
				s.end();
			});
		});
		await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
		origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});
	test.afterAll(async () => {
		await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
		await headless?.close();
	});

	/** A browser subscription on the stand-in push service, and how its browser reads a message. */
	function subscription(name: string) {
		const ua = createECDH('prime256v1');
		ua.generateKeys();
		const auth = Buffer.from(`e2e-${name}`.padEnd(16, '#').slice(0, 16));
		return {
			path: `/push/${name}`,
			endpoint: `${origin}/push/${name}`,
			p256dh: b64u(ua.getPublicKey()),
			auth: b64u(auth),
			read: (body: Buffer) =>
				JSON.parse(decrypt(body, { uaPrivate: ua.getPrivateKey(), auth }).toString('utf8'))
		};
	}

	/**
	 * A context whose PushManager hands out `sub` (subscribe) and keeps it across reloads
	 * (getSubscription), as a browser does; unsubscribe forgets it.
	 */
	async function pushContext(sub: ReturnType<typeof subscription>) {
		const context = await newAppContext(headless);
		await context.grantPermissions(['notifications'], { origin: APP_URL });
		await context.addInitScript(
			(s) => {
				if (!('PushManager' in self)) return;
				const KEY = 'montada.e2e.push';
				const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
				const make = (serverKey: string) => ({
					endpoint: s.endpoint,
					expirationTime: null,
					options: { userVisibleOnly: true, applicationServerKey: bytes(serverKey).buffer },
					toJSON: () => ({
						endpoint: s.endpoint,
						expirationTime: null,
						keys: { p256dh: s.p256dh, auth: s.auth }
					}),
					unsubscribe: async () => {
						localStorage.removeItem(KEY);
						return true;
					}
				});
				PushManager.prototype.subscribe = async function (o?: PushSubscriptionOptionsInit) {
					const k = new Uint8Array(o?.applicationServerKey as ArrayBuffer);
					const serverKey = btoa(String.fromCharCode(...k));
					localStorage.setItem(KEY, serverKey);
					return make(serverKey) as unknown as PushSubscription;
				};
				PushManager.prototype.getSubscription = async function () {
					const serverKey = localStorage.getItem(KEY);
					return (serverKey ? make(serverKey) : null) as unknown as PushSubscription;
				};
			},
			{ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }
		);
		return context;
	}

	/** Bob's stored devices, read with his own session (null when he has none). */
	async function bobsDevices(): Promise<{ endpoint: string; label: string }[] | null> {
		const token = await apiToken(USERS.bob);
		const r = await fetch(
			`${DMART_URL}/managed/entry/content/${SPACE}/prefs/${USERS.bob.username}/push?retrieve_json_payload=true`,
			{ headers: { authorization: `Bearer ${token}` } }
		);
		if (!r.ok) return null;
		const j = (await r.json()) as { payload?: { body?: { devices?: [] } } };
		return j.payload?.body?.devices ?? null;
	}

	/** An alert in Bob's inbox from Carol, as the app's client makes one. */
	async function alertBob(target: { subpath: string; shortname: string }) {
		await apiCreate(await apiToken(USERS.carol), [
			{
				resource_type: 'content',
				subpath: `notifications/${USERS.bob.username}`,
				shortname: 'auto',
				attributes: {
					is_active: true,
					payload: {
						content_type: 'json',
						schema_shortname: 'notification',
						body: {
							kind: 'mention',
							actor: USERS.carol.username,
							target,
							excerpt: 'Bob, have a look at this',
							read: false
						}
					}
				}
			}
		]);
	}

	/** The service worker's registration id, from DevTools. */
	async function registrationId(cdp: CDPSession): Promise<string> {
		const regs: { registrationId: string; scopeURL: string; isDeleted: boolean }[] = [];
		cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => regs.push(...e.registrations));
		await cdp.send('ServiceWorker.enable');
		await expect
			.poll(() => regs.find((r) => r.scopeURL === `${APP_URL}/` && !r.isDeleted)?.registrationId)
			.toBeTruthy();
		return regs.find((r) => r.scopeURL === `${APP_URL}/` && !r.isDeleted)!.registrationId;
	}

	test('Bob turns them on, an alert reaches his device, and he turns them off', async () => {
		const sub = subscription(`bob-${Date.now().toString(36)}`);
		const context = await pushContext(sub);
		const page = await context.newPage();
		opened.bob = page;
		await loginViaUi(page, USERS.bob);
		await page.goto('/notifications');

		const sw = pushSwitch(page);
		await expect(sw).toBeVisible();
		await expect(page.getByTestId('push-device')).toContainText(t('push.description'));
		await expect(sw).not.toBeChecked();
		await expect(sw).toBeEnabled();
		await sw.click();
		await expect(toast(page, t('push.turned_on'))).toBeVisible();
		await expect(sw).toBeChecked();

		// the worker is registered now (only now), and the device is among Bob's
		expect(
			await page.evaluate(async () => {
				const reg = await navigator.serviceWorker.getRegistration();
				return reg?.active?.scriptURL ?? reg?.installing?.scriptURL ?? null;
			})
		).toBe(`${APP_URL}/service-worker.js`);
		const devices = await bobsDevices();
		expect(devices?.map((d) => d.endpoint)).toEqual([sub.endpoint]);
		expect(devices?.[0].label).toContain('Chrome');

		// an alert in his inbox reaches the device, encrypted for it
		const thread = await seedThread(await apiToken(USERS.bob), { title: `Push ${Date.now()}` });
		await alertBob({ subpath: `/${thread.subpath}`, shortname: thread.shortname });
		await expect.poll(() => got.filter((g) => g.path === sub.path).length).toBe(1);
		const message = sub.read(got.find((g) => g.path === sub.path)!.body);
		expect(message).toMatchObject({
			title: `⁨${USERS.carol.displayname}⁩ ${t('engage.notif_mention')}`,
			body: 'Bob, have a look at this',
			url: thread.url
		});

		// the worker shows that message as a notification
		const cdp = await context.newCDPSession(page);
		await cdp.send('ServiceWorker.deliverPushMessage', {
			origin: APP_URL,
			registrationId: await registrationId(cdp),
			data: JSON.stringify(message)
		});
		await expect
			.poll(() =>
				page.evaluate(async () => {
					const reg = await navigator.serviceWorker.getRegistration();
					return (await reg?.getNotifications())?.map((n) => n.title) ?? [];
				})
			)
			.toContain(message.title);

		// still on after a reload
		await page.reload();
		await expect(pushSwitch(page)).toBeChecked();

		// off: the device leaves Bob's entry and the worker is gone
		await pushSwitch(page).click();
		await expect(toast(page, t('push.turned_off'))).toBeVisible();
		await expect(pushSwitch(page)).not.toBeChecked();
		await expect.poll(bobsDevices).toBeNull();
		expect(
			await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()))
		).toBe(false);
	});

	test('an iPhone outside its home screen gets the hint instead of the switch', async ({
		browser
	}) => {
		const context = await newAppContext(browser);
		await context.addInitScript(() => {
			// Safari outside an installed web app offers no Push API, and says it is an iPhone
			Reflect.deleteProperty(window, 'PushManager');
			Object.defineProperty(navigator, 'userAgent', {
				get: () =>
					'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
			});
		});
		const page = await context.newPage();
		opened.iphone = page;
		await loginViaUi(page, USERS.bob);
		await page.goto('/notifications');
		await expect(page.getByTestId('push-ios-hint')).toContainText(t('push.ios_hint'));
		await expect(pushSwitch(page)).toHaveCount(0);
	});

	test('the dashboard lists montada_push among the plugins that run', async ({ adminPage }) => {
		borrowed.admin = adminPage;
		await adminPage.goto('/admin');
		const card = adminPage.getByTestId('server-plugins');
		await expect(card.getByText('montada_push', { exact: true })).toBeVisible();
		await expect(card).toContainText(t('followstatus.plugin_montada_push'));
	});
});
