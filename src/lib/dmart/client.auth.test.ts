import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
	setBaseURL: vi.fn(),
	setAxiosInstance: vi.fn(),
	setToken: vi.fn(),
	clearToken: vi.fn(),
	login: vi.fn(),
	loginBy: vi.fn(),
	otpRequest: vi.fn(),
	createUser: vi.fn(),
	checkExisting: vi.fn(),
	passwordResetConfirm: vi.fn()
}));

vi.mock('@edraj/tsdmart', () => ({
	Dmart: h,
	DmartScope: { managed: 'managed', public: 'public' }
}));

import {
	initDmart,
	setToken,
	hasToken,
	login,
	loginInMemory,
	loginBy,
	otpRequest,
	createUser,
	createUserDetached,
	checkExisting,
	passwordResetConfirm,
	DmartError,
	activePlugins,
	montadaPushKey,
	montadaStatus,
	montadaStatusOf,
	pluginNames,
	pushKeyOf
} from './client';

const onUnauthorized = vi.fn();

const ok = (token: string) => ({
	status: 'success',
	records: [
		{ resource_type: 'user', shortname: 'x', subpath: '', attributes: { access_token: token } }
	]
});
const failed = (type: string, code: number, message: string) => ({
	status: 'failed',
	error: { type, code, message }
});
function axiosErr(status: number, data: unknown) {
	return Object.assign(new Error('Request failed'), {
		isAxiosError: true,
		response: { status, data }
	});
}

beforeEach(() => {
	Object.values(h).forEach((f) => f.mockReset());
	onUnauthorized.mockReset();
	initDmart({ dmartUrl: 'http://d:8383', space: 'montada' }, onUnauthorized);
	setToken(null);
	h.clearToken.mockClear();
	h.setToken.mockClear();
});

describe('login (shortname)', () => {
	it('returns the access token without switching the session', async () => {
		h.login.mockResolvedValue(ok('tok1'));
		expect(await login('alice', 'pw')).toBe('tok1');
		expect(h.login).toHaveBeenCalledWith('alice', 'pw', undefined);
		// tsdmart sets its own bearer on success: login() puts the client back as it was
		expect(h.clearToken).toHaveBeenCalled();
		expect(hasToken()).toBe(false);
	});

	it('passes the second-step code', async () => {
		h.login.mockResolvedValue(ok('tok1'));
		await login('dmart', 'pw', '123456');
		expect(h.login).toHaveBeenCalledWith('dmart', 'pw', { otp: '123456' });
	});

	it('keeps an existing session when used while signed in', async () => {
		setToken('current');
		h.setToken.mockClear();
		h.login.mockResolvedValue(ok('other'));
		expect(await login('bob', 'pw')).toBe('other');
		expect(h.setToken).toHaveBeenLastCalledWith('current');
		expect(hasToken()).toBe(true);
	});

	it('a wrong password is a DmartError and never fires onUnauthorized', async () => {
		setToken('current');
		h.login.mockRejectedValue(axiosErr(401, failed('auth', 10, 'Invalid username or password')));
		const err = await login('alice', 'nope').catch((e) => e);
		expect(err).toBeInstanceOf(DmartError);
		expect(err.code).toBe(10);
		expect(err.type).toBe('auth');
		expect(onUnauthorized).not.toHaveBeenCalled();
		expect(hasToken()).toBe(true);
	});

	it('a success without a token is an error', async () => {
		h.login.mockResolvedValue({ status: 'success', records: [] });
		await expect(login('alice', 'pw')).rejects.toBeInstanceOf(DmartError);
	});
});

describe('loginInMemory (setup wizard admin)', () => {
	const fetchMock = vi.fn();
	beforeEach(() => {
		fetchMock.mockReset();
		vi.stubGlobal('fetch', fetchMock);
	});
	const reply = (status: number, body: unknown) =>
		({ ok: status < 400, status, json: async () => body }) as Response;

	it('posts without credentials, so the browser keeps no dmart auth cookie', async () => {
		fetchMock.mockResolvedValue(reply(200, ok('admin-tok')));
		expect(await loginInMemory('dmart', 'pw')).toBe('admin-tok');
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('http://d:8383/user/login');
		expect(init.method).toBe('POST');
		expect(init.credentials).toBe('omit');
		expect(JSON.parse(init.body as string)).toEqual({ shortname: 'dmart', password: 'pw' });
		expect(h.login).not.toHaveBeenCalled();
		expect(hasToken()).toBe(false);
	});

	it('sends the second-step code', async () => {
		fetchMock.mockResolvedValue(reply(200, ok('admin-tok')));
		await loginInMemory('dmart', 'pw', '123456');
		const init = fetchMock.mock.calls[0][1] as RequestInit;
		expect(JSON.parse(init.body as string)).toEqual({
			shortname: 'dmart',
			password: 'pw',
			otp: '123456'
		});
	});

	it('a refusal is a DmartError with the code (e.g. OTP_NEEDED)', async () => {
		fetchMock.mockResolvedValue(reply(401, failed('auth', 115, 'OTP needed')));
		const err = await loginInMemory('dmart', 'pw').catch((e) => e);
		expect(err).toBeInstanceOf(DmartError);
		expect(err.code).toBe(115);
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('a non-JSON failure is an http DmartError', async () => {
		fetchMock.mockResolvedValue({
			ok: false,
			status: 502,
			json: async () => {
				throw new SyntaxError('not json');
			}
		} as unknown as Response);
		await expect(loginInMemory('dmart', 'pw')).rejects.toMatchObject({ status: 502 });
	});

	it('a network failure is a network DmartError', async () => {
		fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
		await expect(loginInMemory('dmart', 'pw')).rejects.toMatchObject({ type: 'network' });
	});
});

describe('createUserDetached (setup wizard: a new forum admin)', () => {
	const fetchMock = vi.fn();
	beforeEach(() => {
		fetchMock.mockReset();
		vi.stubGlobal('fetch', fetchMock);
	});
	const reply = (status: number, body: unknown) =>
		({ ok: status < 400, status, json: async () => body }) as Response;
	const attrs = { email: 'sara@example.com', email_otp: '123456', password: 'Secret123' };

	it('signs up without credentials or bearer, then ends the new session with its own token', async () => {
		setToken('admin-tok');
		h.clearToken.mockClear();
		fetchMock
			.mockResolvedValueOnce(reply(200, ok('sara-tok')))
			.mockResolvedValueOnce(reply(200, { status: 'success' }));
		await createUserDetached('sara', attrs);
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('http://d:8383/user/create');
		expect(init.credentials).toBe('omit');
		expect(init.headers).not.toHaveProperty('Authorization');
		expect(JSON.parse(init.body as string)).toEqual({ shortname: 'sara', attributes: attrs });
		const [out, outInit] = fetchMock.mock.calls[1] as [string, RequestInit];
		expect(out).toBe('http://d:8383/user/logout');
		expect(outInit.credentials).toBe('omit');
		expect(outInit.headers).toMatchObject({ Authorization: 'Bearer sara-tok' });
		// the client's own session is the global admin's still
		expect(h.createUser).not.toHaveBeenCalled();
		expect(hasToken()).toBe(true);
		expect(h.clearToken).not.toHaveBeenCalled();
	});

	it('a refusal is a DmartError with the code, and nothing is signed out', async () => {
		fetchMock.mockResolvedValueOnce(reply(400, failed('create', 50, 'Register API is disabled')));
		const err = await createUserDetached('sara', attrs).catch((e) => e);
		expect(err).toBeInstanceOf(DmartError);
		expect(err.code).toBe(50);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('a failed sign-out of the new session is not an error', async () => {
		fetchMock
			.mockResolvedValueOnce(reply(200, ok('sara-tok')))
			.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await expect(createUserDetached('sara', attrs)).resolves.toBeUndefined();
	});
});

describe('loginBy (email)', () => {
	it('email + password', async () => {
		h.loginBy.mockResolvedValue(ok('tok2'));
		expect(await loginBy({ email: 'a@b.co' }, 'pw')).toBe('tok2');
		expect(h.loginBy).toHaveBeenCalledWith({ email: 'a@b.co' }, 'pw');
		expect(hasToken()).toBe(false);
	});

	it('email + code sends no password', async () => {
		h.loginBy.mockResolvedValue(ok('tok3'));
		expect(await loginBy({ email: 'a@b.co', otp: '111222' })).toBe('tok3');
		expect(h.loginBy).toHaveBeenCalledWith({ email: 'a@b.co', otp: '111222' }, undefined);
	});

	it('a failed envelope rejects', async () => {
		h.loginBy.mockResolvedValue(failed('auth', 307, 'code mismatch or expired'));
		const err = await loginBy({ email: 'a@b.co', otp: '0' }).catch((e) => e);
		expect(err).toBeInstanceOf(DmartError);
		expect(err.code).toBe(307);
	});
});

describe('otpRequest', () => {
	it('sends the purpose, the email and the language', async () => {
		h.otpRequest.mockResolvedValue({ status: 'success' });
		await otpRequest('register', 'a@b.co', 'ar');
		expect(h.otpRequest).toHaveBeenCalledWith({ purpose: 'register', email: 'a@b.co' }, 'ar');
		await otpRequest('reset', 'a@b.co');
		expect(h.otpRequest).toHaveBeenLastCalledWith({ purpose: 'reset', email: 'a@b.co' }, null);
	});

	it('surfaces a refusal (e.g. resend too soon)', async () => {
		h.otpRequest.mockResolvedValue(failed('request', 103, 'wait'));
		await expect(otpRequest('login', 'a@b.co')).rejects.toMatchObject({ code: 103 });
	});
});

describe('createUser', () => {
	it('sends the chosen username and the attributes', async () => {
		h.createUser.mockResolvedValue({ status: 'success', records: [] });
		const attributes = { email: 'a@b.co', email_otp: '1', password: 'P', displayname: { ar: 'س' } };
		await createUser('سعيد_1', attributes);
		expect(h.createUser).toHaveBeenCalledWith({ shortname: 'سعيد_1', attributes });
	});

	it('rejects with the server reason', async () => {
		h.createUser.mockResolvedValue(failed('request', 415, 'Entry properties should be unique'));
		await expect(createUser('x', {})).rejects.toMatchObject({ code: 415 });
	});
});

describe('checkExisting', () => {
	it('encodes the value and reports uniqueness', async () => {
		h.checkExisting.mockResolvedValue({ status: 'success', attributes: { unique: true } });
		expect(await checkExisting('shortname', 'سعيد_1')).toEqual({ unique: true, message: null });
		expect(h.checkExisting).toHaveBeenCalledWith('shortname', encodeURIComponent('سعيد_1'));
	});

	it('taken or invalid is not unique, with the server message', async () => {
		h.checkExisting.mockResolvedValue({
			status: 'success',
			attributes: { unique: false, field: 'shortname', message: 'bad' }
		});
		expect(await checkExisting('shortname', 'a b')).toEqual({ unique: false, message: 'bad' });
		h.checkExisting.mockResolvedValue({ status: 'success', attributes: { unique: false } });
		expect((await checkExisting('shortname', 'alice')).unique).toBe(false);
	});
});

describe('passwordResetConfirm', () => {
	it('sends email, code and the new password', async () => {
		h.passwordResetConfirm.mockResolvedValue({ status: 'success' });
		await passwordResetConfirm({ email: 'a@b.co', otp: '123456', password: 'Secret123' });
		expect(h.passwordResetConfirm).toHaveBeenCalledWith({
			email: 'a@b.co',
			otp: '123456',
			password: 'Secret123'
		});
	});

	it('rejects a bad code', async () => {
		h.passwordResetConfirm.mockRejectedValue(
			axiosErr(401, failed('auth', 307, 'code mismatch or expired'))
		);
		await expect(
			passwordResetConfirm({ email: 'a@b.co', otp: '0', password: 'x' })
		).rejects.toMatchObject({ code: 307 });
		expect(onUnauthorized).not.toHaveBeenCalled();
	});
});

describe('manifest plugins', () => {
	const manifest = (plugins: string[]) => ({
		status: 'success',
		attributes: { name: 'dmart', version: 'v1.7.12-0-ga3fff3a4', api: 'v1', plugins }
	});
	const base = ['pmo_access_stamp', 'audit', 'db_size_info'];

	it('reads attributes.plugins', () => {
		expect(pluginNames(manifest(base))).toEqual(base);
		expect(pluginNames(manifest([...base, 'montada_follow']))).toContain('montada_follow');
		expect(pluginNames(manifest(base))).not.toContain('montada_follow');
		expect(pluginNames({ status: 'success' })).toEqual([]);
	});

	it('montadaStatus reads /montada_api/status with the session, quietly', async () => {
		initDmart({ dmartUrl: 'http://d:8383', space: 'montada' } as never, onUnauthorized);
		setToken(null);
		expect(await montadaStatus()).toBeNull();
		setToken('tok');
		const body = {
			status: 'success',
			attributes: {
				space: 'montada',
				plugins: {
					montada_follow: { active: true, version: '1.0.0' },
					montada_guard: { active: false },
					junk: 'x'
				}
			}
		};
		const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => body }));
		vi.stubGlobal('fetch', fetchMock);
		expect(await montadaStatus()).toEqual({
			space: 'montada',
			plugins: {
				montada_follow: { active: true, version: '1.0.0' },
				montada_guard: { active: false, version: null }
			}
		});
		expect(fetchMock).toHaveBeenCalledWith(
			'http://d:8383/montada_api/status',
			expect.objectContaining({ headers: { Authorization: 'Bearer tok' } })
		);
		// not installed (dmart's 404) or refused: null, and the session stays
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => ({
				ok: false,
				status: 401,
				json: async () => ({ status: 'failed', error: { type: 'jwtauth', code: 49, message: 'x' } })
			}))
		);
		expect(await montadaStatus()).toBeNull();
		expect(onUnauthorized).not.toHaveBeenCalled();
		expect(montadaStatusOf({ status: 'success' })).toBeNull();
		vi.unstubAllGlobals();
		setToken(null);
	});

	it('montadaPushKey reads /montada_api/push-key with the session; nothing when it does not answer', async () => {
		initDmart({ dmartUrl: 'http://d:8383', space: 'montada' } as never, onUnauthorized);
		setToken(null);
		expect(await montadaPushKey()).toBeNull();
		setToken('tok');
		const key = `B${'A'.repeat(86)}`;
		const fetchMock = vi.fn(async () => ({
			ok: true,
			status: 200,
			json: async () => ({ status: 'success', attributes: { public_key: key } })
		}));
		vi.stubGlobal('fetch', fetchMock);
		expect(await montadaPushKey()).toBe(key);
		expect(fetchMock).toHaveBeenCalledWith(
			'http://d:8383/montada_api/push-key',
			expect.objectContaining({ headers: { Authorization: 'Bearer tok' } })
		);
		// montada_push not running: the route's 404
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => ({
				ok: false,
				status: 404,
				json: async () => ({
					status: 'failed',
					error: { type: 'request', code: 404, message: 'x' }
				})
			}))
		);
		expect(await montadaPushKey()).toBeNull();
		expect(onUnauthorized).not.toHaveBeenCalled();
		expect(pushKeyOf({ status: 'success', attributes: { public_key: 'short' } })).toBeNull();
		expect(pushKeyOf({ attributes: { public_key: `${key}!` } })).toBeNull();
		vi.unstubAllGlobals();
		setToken(null);
	});

	it('activePlugins sends the bearer and a success body does not throw', async () => {
		initDmart({ dmartUrl: 'http://d:8383', space: 'montada' } as never, onUnauthorized);
		setToken('tok');
		const fetchMock = vi.fn(async () => ({
			ok: true,
			status: 200,
			json: async () => manifest(['x'])
		}));
		vi.stubGlobal('fetch', fetchMock);
		expect(await activePlugins()).toEqual(['x']);
		expect(fetchMock).toHaveBeenCalledWith(
			'http://d:8383/info/manifest',
			expect.objectContaining({ headers: { Authorization: 'Bearer tok' } })
		);
		vi.unstubAllGlobals();
		setToken(null);
	});
});
