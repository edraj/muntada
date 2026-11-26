import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	query: vi.fn(),
	request: vi.fn(),
	retrieveEntry: vi.fn(),
	setBaseURL: vi.fn(),
	setAxiosInstance: vi.fn(),
	setToken: vi.fn(),
	clearToken: vi.fn(),
	logout: vi.fn()
}));

vi.mock('@edraj/tsdmart', () => ({
	Dmart: h,
	DmartScope: { managed: 'managed', public: 'public' }
}));

import {
	ELEVATED_MAX_AGE_MS,
	hasToken,
	initDmart,
	isGlobalAdmin,
	openElevatedSession,
	selfOps,
	setToken
} from './client';

const onUnauthorized = vi.fn();
const json = (body: unknown, status = 200) =>
	({ ok: status < 400, status, json: async () => body }) as Response;
const failed = (type: string, code: number, message: string) => ({
	status: 'failed',
	error: { type, code, message }
});
const okLogin = () =>
	json({ status: 'success', records: [{ attributes: { access_token: 'ADM' } }] });
const okManifest = () => json({ status: 'success', attributes: { plugins: [] } });
const creds = { shortname: 'admin', password: 'pw' };

beforeEach(() => {
	Object.values(h).forEach((f) => f.mockReset());
	onUnauthorized.mockReset();
	initDmart({ dmartUrl: 'http://d:8383', space: 'montada' }, onUnauthorized);
	setToken(null);
	h.setToken.mockClear();
	h.clearToken.mockClear();
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('openElevatedSession', () => {
	it('signs in with credentials omitted, checks the manifest, and runs ops with its own bearer', async () => {
		const f = vi
			.fn()
			.mockResolvedValueOnce(okLogin())
			.mockResolvedValueOnce(okManifest())
			.mockResolvedValueOnce(json({ status: 'success', records: [] }))
			.mockResolvedValueOnce(json({ status: 'success' }));
		vi.stubGlobal('fetch', f);
		const s = await openElevatedSession({ ...creds, otp: ' 123456 ' });
		expect(s.open).toBe(true);
		expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({
			shortname: 'admin',
			password: 'pw',
			otp: '123456'
		});
		expect(f.mock.calls[1][0]).toBe('http://d:8383/info/manifest');
		expect(f.mock.calls[1][1].headers.Authorization).toBe('Bearer ADM');
		await s.ops.update(
			'role',
			'/roles',
			'montada_public',
			{ is_active: true },
			{ space: 'management' }
		);
		expect(f.mock.calls[2][0]).toBe('http://d:8383/managed/request');
		expect(f.mock.calls[2][1].headers.Authorization).toBe('Bearer ADM');
		expect(JSON.parse(f.mock.calls[2][1].body)).toEqual({
			space_name: 'management',
			request_type: 'update',
			records: [
				{
					resource_type: 'role',
					subpath: '/roles',
					shortname: 'montada_public',
					attributes: { is_active: true }
				}
			]
		});
		for (const c of f.mock.calls) expect(c[1].credentials).toBe('omit');
		await s.close();
		expect(f.mock.calls[3][0]).toBe('http://d:8383/user/logout');
		expect(f.mock.calls[3][1].headers.Authorization).toBe('Bearer ADM');
	});

	it("never touches the client session, tsdmart's token or localStorage", async () => {
		setToken('session');
		h.setToken.mockClear();
		const setItem = vi.spyOn(Storage.prototype, 'setItem');
		const f = vi
			.fn()
			.mockResolvedValueOnce(okLogin())
			.mockResolvedValueOnce(okManifest())
			.mockResolvedValue(json({ status: 'success', records: [] }));
		vi.stubGlobal('fetch', f);
		const s = await openElevatedSession(creds);
		await s.ops.create('content', '/c', 'x', {});
		await s.close();
		expect(hasToken()).toBe(true);
		expect(h.setToken).not.toHaveBeenCalled();
		expect(h.clearToken).not.toHaveBeenCalled();
		expect(h.request).not.toHaveBeenCalled();
		expect(setItem).not.toHaveBeenCalled();
		expect(onUnauthorized).not.toHaveBeenCalled();
		setItem.mockRestore();
	});

	it('an account that is not a global admin is signed out and refused (type not_global_admin)', async () => {
		const f = vi
			.fn()
			.mockResolvedValueOnce(okLogin())
			.mockResolvedValueOnce(json(failed('auth', 401, 'not allowed'), 401))
			.mockResolvedValueOnce(json({ status: 'success' }));
		vi.stubGlobal('fetch', f);
		await expect(openElevatedSession(creds)).rejects.toMatchObject({ type: 'not_global_admin' });
		expect(f.mock.calls.map((c) => c[0])).toEqual([
			'http://d:8383/user/login',
			'http://d:8383/info/manifest',
			'http://d:8383/user/logout'
		]);
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('a refused sign-in throws dmart code and makes no further calls', async () => {
		const f = vi.fn().mockResolvedValueOnce(json(failed('auth', 115, 'OTP_NEEDED'), 401));
		vi.stubGlobal('fetch', f);
		await expect(openElevatedSession(creds)).rejects.toMatchObject({ code: 115 });
		expect(f).toHaveBeenCalledTimes(1);
	});

	it('close() signs out once; ops afterwards reject with type session_closed', async () => {
		const f = vi
			.fn()
			.mockResolvedValueOnce(okLogin())
			.mockResolvedValueOnce(okManifest())
			.mockResolvedValue(json({ status: 'success' }));
		vi.stubGlobal('fetch', f);
		const s = await openElevatedSession(creds);
		await s.close();
		await s.close();
		expect(s.open).toBe(false);
		expect(f.mock.calls.filter((c) => c[0] === 'http://d:8383/user/logout')).toHaveLength(1);
		const n = f.mock.calls.length;
		await expect(s.ops.query({ subpath: '/c' })).rejects.toMatchObject({ type: 'session_closed' });
		await expect(s.ops.remove('content', '/c', 'x')).rejects.toMatchObject({
			type: 'session_closed'
		});
		expect(f.mock.calls.length).toBe(n);
	});

	it('closes itself after maxAgeMs', async () => {
		vi.useFakeTimers();
		const f = vi
			.fn()
			.mockResolvedValueOnce(okLogin())
			.mockResolvedValueOnce(okManifest())
			.mockResolvedValue(json({ status: 'success' }));
		vi.stubGlobal('fetch', f);
		const s = await openElevatedSession(creds, { maxAgeMs: 5000 });
		await vi.advanceTimersByTimeAsync(4999);
		expect(s.open).toBe(true);
		await vi.advanceTimersByTimeAsync(2);
		expect(s.open).toBe(false);
		expect(f.mock.calls.filter((c) => c[0] === 'http://d:8383/user/logout')).toHaveLength(1);
		await expect(s.ops.getEntry('content', '/c', 'x')).rejects.toMatchObject({
			type: 'session_closed'
		});
		expect(ELEVATED_MAX_AGE_MS).toBe(600_000);
	});
});

describe('serverSettings', () => {
	// csdmart's /info/settings answers { status, attributes: { <setting>: … } }
	const settings = () =>
		json({ status: 'success', attributes: { enforce_folder_content_policy: false, x: 1 } });

	it('is the settings themselves (the attributes), in an elevated session', async () => {
		const f = vi
			.fn()
			.mockResolvedValueOnce(okLogin())
			.mockResolvedValueOnce(okManifest())
			.mockResolvedValueOnce(settings());
		vi.stubGlobal('fetch', f);
		const s = await openElevatedSession(creds);
		expect(await s.ops.serverSettings()).toEqual({ enforce_folder_content_policy: false, x: 1 });
		expect(f.mock.calls[2][0]).toBe('http://d:8383/info/settings');
		expect(f.mock.calls[2][1].headers.Authorization).toBe('Bearer ADM');
	});

	it("is the settings themselves in the client's own session too, and {} without them", async () => {
		setToken('SELF');
		const f = vi
			.fn()
			.mockResolvedValueOnce(settings())
			.mockResolvedValueOnce(json({ status: 'success' }));
		vi.stubGlobal('fetch', f);
		expect(await selfOps.serverSettings()).toEqual({ enforce_folder_content_policy: false, x: 1 });
		expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer SELF');
		expect(await selfOps.serverSettings()).toEqual({});
	});
});

describe('isGlobalAdmin', () => {
	it('is true on a 200 manifest', async () => {
		setToken('t');
		const f = vi.fn().mockResolvedValue(okManifest());
		vi.stubGlobal('fetch', f);
		expect(await isGlobalAdmin()).toBe(true);
		expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer t');
		expect(f.mock.calls[0][1].credentials).toBe('omit');
	});

	it('is false on a 401 without calling onUnauthorized, and on any failure', async () => {
		setToken('t');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(failed('jwtauth', 47, 'expired'), 401)));
		expect(await isGlobalAdmin()).toBe(false);
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
		expect(await isGlobalAdmin()).toBe(false);
		expect(onUnauthorized).not.toHaveBeenCalled();
		expect(hasToken()).toBe(true);
	});
});
