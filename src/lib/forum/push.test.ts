/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
	class DmartError extends Error {
		constructor(
			message: string,
			readonly code: number,
			readonly type = 'request',
			readonly status = 400
		) {
			super(message);
		}
	}
	return {
		DmartError,
		entries: new Map<string, any>(),
		getEntry: vi.fn(),
		create: vi.fn(),
		patch: vi.fn(),
		remove: vi.fn()
	};
});

vi.mock('$lib/dmart/client', () => ({
	DmartError: h.DmartError,
	getEntry: h.getEntry,
	create: h.create,
	patch: h.patch,
	remove: h.remove
}));
vi.mock('$lib/state/cache.svelte', () => ({ cached: vi.fn(), invalidateEveryTab: vi.fn() }));

import {
	PushRefused,
	deviceState,
	disablePush,
	enablePush,
	forgetPush,
	pushSignIn,
	pushSignOut
} from './push';

const KEY = 'BAEC_-8';
const KEY_BYTES = [4, 1, 2, 255, 239];
const path = (sp: string, sn: string) => `${sp}/${sn}`;

/** A browser's push side: one registration with at most one subscription. */
function browser() {
	const state = {
		registered: false,
		sub: null as any,
		permission: 'default' as NotificationPermission,
		registerCalls: [] as any[]
	};
	const newSub = (endpoint: string, key: number[]) => ({
		endpoint,
		options: { applicationServerKey: new Uint8Array(key).buffer },
		toJSON: () => ({ endpoint, keys: { p256dh: `p-${endpoint}`, auth: 'au' } }),
		unsubscribe: vi.fn(async () => {
			if (state.sub?.endpoint === endpoint) state.sub = null;
			return true;
		})
	});
	let n = 0;
	const pushManager = {
		getSubscription: vi.fn(async () => state.sub),
		subscribe: vi.fn(async (o: { applicationServerKey: Uint8Array }) => {
			state.sub = newSub(`https://fcm.googleapis.com/fcm/send/e${++n}`, [
				...o.applicationServerKey
			]);
			return state.sub;
		})
	};
	const registration = {
		pushManager,
		unregister: vi.fn(async () => {
			state.registered = false;
			return true;
		})
	};
	const serviceWorker = {
		register: vi.fn(async (url: string, o: unknown) => {
			state.registerCalls.push([url, o]);
			state.registered = true;
			return registration;
		}),
		getRegistration: vi.fn(async () => (state.registered ? registration : undefined)),
		get ready() {
			return Promise.resolve(registration);
		}
	};
	Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorker, configurable: true });
	vi.stubGlobal('Notification', {
		get permission() {
			return state.permission;
		}
	});
	return { state, newSub, registration, pushManager, serviceWorker };
}

beforeEach(() => {
	h.entries.clear();
	vi.clearAllMocks();
	h.getEntry.mockImplementation(async (_rt: string, sp: string, sn: string) => {
		return h.entries.get(path(sp, sn)) ?? null;
	});
	h.create.mockImplementation(async (_rt: string, sp: string, sn: string, attrs: any) => {
		if (h.entries.has(path(sp, sn))) throw new h.DmartError('entry exists', 400);
		h.entries.set(path(sp, sn), { shortname: sn, payload: attrs.payload });
	});
	h.patch.mockImplementation(async (_rt: string, sp: string, sn: string, attrs: any) => {
		const e = h.entries.get(path(sp, sn));
		if (!e) throw new h.DmartError('not found', 220, 'request', 404);
		e.payload = { ...e.payload, body: attrs.payload.body };
	});
	h.remove.mockImplementation(async (_rt: string, sp: string, sn: string) => {
		h.entries.delete(path(sp, sn));
	});
});
afterEach(() => {
	vi.unstubAllGlobals();
	Reflect.deleteProperty(navigator, 'serviceWorker');
});

const stored = (user = 'bob') =>
	(h.entries.get(`/prefs/${user}/push`)?.payload?.body?.devices ?? []) as any[];

describe('phone notifications on this device', () => {
	it('turn on: the worker registered at the root, a subscription with the key, the device stored', async () => {
		const b = browser();
		const device = await enablePush('bob', KEY, 'granted');
		expect(b.state.registerCalls).toEqual([['/service-worker.js', { scope: '/', type: 'module' }]]);
		expect(b.pushManager.subscribe).toHaveBeenCalledWith({
			userVisibleOnly: true,
			applicationServerKey: new Uint8Array(KEY_BYTES)
		});
		expect(h.create).toHaveBeenCalledWith(
			'content',
			'/prefs/bob',
			'push',
			expect.objectContaining({
				payload: expect.objectContaining({ schema_shortname: 'push_devices' })
			})
		);
		expect(stored()).toEqual([device]);
		expect(device.endpoint).toBe(b.state.sub.endpoint);
		b.state.permission = 'granted';
		expect(await deviceState('bob', KEY)).toBe('on');
		// another member on this browser: not theirs
		expect(await deviceState('carol', KEY)).toBe('off');
	});

	it('refuses without the permission, and says when the browser blocks the site', async () => {
		const b = browser();
		await expect(enablePush('bob', KEY, 'denied')).rejects.toBeInstanceOf(PushRefused);
		expect(b.serviceWorker.register).not.toHaveBeenCalled();
		b.state.permission = 'denied';
		expect(await deviceState('bob', KEY)).toBe('blocked');
	});

	it('replaces a subscription made with another key, and adds to the devices already there', async () => {
		const b = browser();
		h.entries.set('/prefs/bob/push', {
			payload: {
				body: {
					devices: [
						{
							endpoint: 'https://web.push.apple.com/phone',
							keys: { p256dh: 'p', auth: 'a' },
							label: 'Safari · iPhone',
							created: '2026-12-01T00:00:00.000Z'
						}
					]
				}
			}
		});
		b.state.registered = true;
		const old = b.newSub('https://fcm.googleapis.com/fcm/send/old', [9, 9]);
		b.state.sub = old;
		expect(await deviceState('bob', KEY)).toBe('off');
		await enablePush('bob', KEY, 'granted');
		expect(old.unsubscribe).toHaveBeenCalled();
		expect(stored().map((d) => d.endpoint)).toEqual([
			'https://web.push.apple.com/phone',
			b.state.sub.endpoint
		]);
		expect(h.patch).toHaveBeenCalled();
	});

	it('turn off: unsubscribed, unregistered, the device removed (the entry with the last one)', async () => {
		const b = browser();
		await enablePush('bob', KEY, 'granted');
		const sub = b.state.sub;
		await disablePush('bob');
		expect(sub.unsubscribe).toHaveBeenCalled();
		expect(b.registration.unregister).toHaveBeenCalled();
		expect(h.entries.has('/prefs/bob/push')).toBe(false);
		expect(await deviceState('bob', KEY)).toBe('off');
	});

	it('sign-out turns it off here; a sign-in drops a subscription that is not the member’s', async () => {
		const b = browser();
		await enablePush('bob', KEY, 'granted');
		await pushSignOut('bob');
		expect(b.state.sub).toBeNull();
		expect(stored()).toEqual([]);

		await enablePush('bob', KEY, 'granted');
		const bobs = b.state.sub;
		// bob's session expired; carol signs in on this browser
		await pushSignIn('carol');
		expect(bobs.unsubscribe).toHaveBeenCalled();
		expect(b.registration.unregister).toHaveBeenCalled();
		// bob's own sign-in keeps his
		await enablePush('bob', KEY, 'granted');
		const again = b.state.sub;
		await pushSignIn('bob');
		expect(again.unsubscribe).not.toHaveBeenCalled();
	});

	it('does nothing on a browser without a service worker', async () => {
		await expect(pushSignOut('bob')).resolves.toBeUndefined();
		await expect(pushSignIn('bob')).resolves.toBeUndefined();
		expect(h.getEntry).not.toHaveBeenCalled();
	});

	it('before the account is deleted: this device stops and the whole entry goes', async () => {
		const b = browser();
		await enablePush('bob', KEY, 'granted');
		h.entries.get('/prefs/bob/push').payload.body.devices.push({
			endpoint: 'https://web.push.apple.com/other',
			keys: { p256dh: 'p', auth: 'a' },
			created: '2026-12-01T00:00:00.000Z'
		});
		await forgetPush('bob');
		expect(b.state.sub).toBeNull();
		expect(h.entries.has('/prefs/bob/push')).toBe(false);
	});
});
