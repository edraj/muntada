import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AxiosHeaders, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';

const h = vi.hoisted(() => ({
	query: vi.fn(),
	request: vi.fn(),
	retrieveEntry: vi.fn(),
	uploadWithPayload: vi.fn(),
	setBaseURL: vi.fn(),
	setAxiosInstance: vi.fn(),
	setToken: vi.fn(),
	clearToken: vi.fn(),
	getProfile: vi.fn(),
	logout: vi.fn()
}));

vi.mock('@edraj/tsdmart', () => ({
	Dmart: h,
	DmartScope: { managed: 'managed', public: 'public' }
}));

import {
	openElevatedSession,
	initDmart,
	setToken,
	hasToken,
	query,
	getEntry,
	create,
	patch,
	patchMany,
	update,
	remove,
	removeOnUnload,
	move,
	upload,
	payloadUrl,
	getProfile,
	logout,
	unlockEntry,
	cleanRequestHeaders,
	deleteOwnAccount,
	DmartError
} from './client';

const onUnauthorized = vi.fn();

function axiosErr(status: number, data: unknown) {
	return Object.assign(new Error('Request failed'), {
		isAxiosError: true,
		response: { status, data }
	});
}
const failed = (type: string, code: number, message: string, info?: unknown) => ({
	status: 'failed',
	error: { type, code, message, info }
});

beforeEach(() => {
	Object.values(h).forEach((f) => f.mockReset());
	onUnauthorized.mockReset();
	initDmart({ dmartUrl: 'http://d:8383', space: 'montada' }, onUnauthorized);
	setToken(null);
	h.clearToken.mockClear();
	h.setToken.mockClear();
});

describe('scope selection', () => {
	it('uses public without a token and managed with one', async () => {
		h.query.mockResolvedValue({ status: 'success', records: [], attributes: { total: 0 } });
		await query({ subpath: '/c/pub' });
		expect(h.query.mock.calls[0][1]).toBe('public');
		expect(h.query.mock.calls[0][0]).toMatchObject({ space_name: 'montada', subpath: '/c/pub' });
		setToken('t');
		expect(hasToken()).toBe(true);
		expect(h.setToken).toHaveBeenCalledWith('t');
		await query({ subpath: '/c/pub' });
		expect(h.query.mock.calls[1][1]).toBe('managed');
	});

	it('returns records and total', async () => {
		h.query.mockResolvedValue({
			status: 'success',
			records: [{ shortname: 'a' }],
			attributes: { total: 7, returned: 1 }
		});
		const r = await query({ subpath: '/c', retrieve_total: true });
		expect(r.total).toBe(7);
		expect(r.records).toHaveLength(1);
	});

	it('normalizes a null response', async () => {
		h.query.mockResolvedValue(null);
		await expect(query({ subpath: '/c' })).rejects.toBeInstanceOf(DmartError);
	});
});

describe('expired session', () => {
	it('jwtauth error calls onUnauthorized once, clears the token, rejects', async () => {
		setToken('t');
		h.query.mockRejectedValue(axiosErr(401, failed('jwtauth', 49, 'Not authenticated')));
		await expect(query({ subpath: '/c' })).rejects.toBeInstanceOf(DmartError);
		await expect(query({ subpath: '/c' })).rejects.toBeInstanceOf(DmartError);
		expect(onUnauthorized).toHaveBeenCalledTimes(1);
		expect(hasToken()).toBe(false);
		expect(h.clearToken).toHaveBeenCalled();
	});

	it('concurrent jwtauth failures fire once', async () => {
		setToken('t');
		h.query.mockRejectedValue(axiosErr(401, failed('jwtauth', 49, 'Not authenticated')));
		const results = await Promise.allSettled([query({ subpath: '/a' }), query({ subpath: '/b' })]);
		expect(results.every((r) => r.status === 'rejected')).toBe(true);
		expect(onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it.each([
		['request', 'Not allowed'],
		['auth', 'not allowed']
	])('401 permission-denied (type %s) does not log out', async (type, msg) => {
		setToken('t');
		h.query.mockRejectedValue(axiosErr(401, failed(type, 401, msg)));
		await expect(query({ subpath: '/c' })).rejects.toBeInstanceOf(DmartError);
		h.query.mockRejectedValue(axiosErr(401, undefined));
		await expect(query({ subpath: '/c' })).rejects.toBeInstanceOf(DmartError);
		expect(onUnauthorized).not.toHaveBeenCalled();
		expect(hasToken()).toBe(true);
	});

	it('a stale in-flight failure from an old session does not clear the new one', async () => {
		setToken('old');
		let rejectOld!: (e: unknown) => void;
		h.query.mockReturnValueOnce(new Promise((_, rej) => (rejectOld = rej)));
		const pending = query({ subpath: '/c' });
		setToken('new');
		rejectOld(axiosErr(401, failed('jwtauth', 48, 'Expired Token')));
		await expect(pending).rejects.toBeInstanceOf(DmartError);
		expect(onUnauthorized).not.toHaveBeenCalled();
		expect(hasToken()).toBe(true);
	});

	it('a failed-status body (HTTP 200) with jwtauth also triggers it', async () => {
		setToken('t');
		h.query.mockResolvedValue(failed('jwtauth', 48, 'Expired Token'));
		await expect(query({ subpath: '/c' })).rejects.toMatchObject({ code: 48, type: 'jwtauth' });
		expect(onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it('fires again after a fresh login', async () => {
		setToken('t');
		h.query.mockRejectedValue(axiosErr(401, failed('jwtauth', 47, 'Invalid Token')));
		await expect(query({ subpath: '/c' })).rejects.toThrow();
		setToken('t2');
		await expect(query({ subpath: '/c' })).rejects.toThrow();
		expect(onUnauthorized).toHaveBeenCalledTimes(2);
	});

	it('does not fire without a session', async () => {
		h.query.mockRejectedValue(axiosErr(401, failed('jwtauth', 49, 'Not authenticated')));
		await expect(query({ subpath: '/c' })).rejects.toBeInstanceOf(DmartError);
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('wrong-password style 401 on login is not our concern: other errors do not fire', async () => {
		setToken('t');
		h.query.mockRejectedValue(axiosErr(500, failed('db', 430, 'boom')));
		await expect(query({ subpath: '/c' })).rejects.toBeInstanceOf(DmartError);
		expect(onUnauthorized).not.toHaveBeenCalled();
		expect(hasToken()).toBe(true);
	});
});

describe('writes', () => {
	it('430 partial failure surfaces the inner error', async () => {
		setToken('t');
		h.request.mockResolvedValue(
			failed('request', 430, 'Something went wrong', [
				{ successfull: [], failed: [{ error: { type: 'db', code: 51, message: 'Not saved' } }] }
			])
		);
		await expect(create('content', '/c/pub/general', 'auto', {})).rejects.toMatchObject({
			message: 'Not saved',
			code: 51,
			type: 'db'
		});
	});

	it('430 via HTTP error body too', async () => {
		setToken('t');
		h.request.mockRejectedValue(
			axiosErr(
				500,
				failed('request', 430, 'x', [
					{ failed: [{ error: { type: 'req', code: 12, message: 'inner' } }] }
				])
			)
		);
		await expect(update('content', '/c', 'a', {})).rejects.toMatchObject({
			message: 'inner',
			code: 12
		});
	});

	it('patch sends request_type patch', async () => {
		setToken('t');
		h.request.mockResolvedValue({ status: 'success', records: [] });
		await patch('content', '/c/pub/general', 'ab', { tags: ['x'] });
		expect(h.request).toHaveBeenCalledWith({
			space_name: 'montada',
			request_type: 'patch',
			records: [
				{
					resource_type: 'content',
					subpath: '/c/pub/general',
					shortname: 'ab',
					attributes: { tags: ['x'] }
				}
			]
		});
	});

	it('patchMany sends every record in one patch request', async () => {
		setToken('t');
		// csdmart answers a patch without records
		h.request.mockResolvedValue({ status: 'success' });
		await patchMany('content', '/notifications/alice', [
			{ shortname: 'n1', attributes: { payload: { body: { read: true } } } },
			{ shortname: 'n2', attributes: { tags: ['x'] } }
		]);
		expect(h.request).toHaveBeenCalledTimes(1);
		expect(h.request).toHaveBeenCalledWith({
			space_name: 'montada',
			request_type: 'patch',
			records: [
				{
					resource_type: 'content',
					subpath: '/notifications/alice',
					shortname: 'n1',
					attributes: { payload: { body: { read: true } } }
				},
				{
					resource_type: 'content',
					subpath: '/notifications/alice',
					shortname: 'n2',
					attributes: { tags: ['x'] }
				}
			]
		});
		await patchMany('content', '/c', [{ shortname: 'a', attributes: {} }], { space: 'other' });
		expect(h.request.mock.calls[1][0].space_name).toBe('other');
	});

	it('patchMany sends nothing for no records, and rejects when dmart refuses any', async () => {
		setToken('t');
		await patchMany('content', '/c', []);
		expect(h.request).not.toHaveBeenCalled();
		// csdmart patches the others and answers HTTP 400 with the failed ones
		h.request.mockRejectedValue(
			axiosErr(
				400,
				failed('request', 430, 'Something went wrong', [
					{
						successfull: [],
						failed: [{ record: 'b', error: 'Not allowed', error_code: 401 }]
					}
				])
			)
		);
		await expect(
			patchMany('content', '/c', [
				{ shortname: 'a', attributes: {} },
				{ shortname: 'b', attributes: {} }
			])
		).rejects.toBeInstanceOf(DmartError);
	});

	it('update, remove and move build the right requests', async () => {
		setToken('t');
		h.request.mockResolvedValue({ status: 'success', records: [] });
		await update('content', '/c', 'a', { x: 1 });
		expect(h.request.mock.calls[0][0].request_type).toBe('update');
		await remove('content', '/c', 'a');
		expect(h.request.mock.calls[1][0].request_type).toBe('delete');
		await move(
			'content',
			{ subpath: '/c/pub/a', shortname: 't' },
			{ subpath: '/c/pub/b', shortname: 't' }
		);
		const m = h.request.mock.calls[2][0];
		expect(m.request_type).toBe('move');
		expect(m.records[0]).toMatchObject({
			subpath: '/c/pub/a',
			shortname: 't',
			attributes: {
				src_subpath: '/c/pub/a',
				src_shortname: 't',
				dest_subpath: '/c/pub/b',
				dest_shortname: 't'
			}
		});
	});

	it('create returns the first record', async () => {
		setToken('t');
		h.request.mockResolvedValue({ status: 'success', records: [{ shortname: 'new1' }] });
		const r = await create('content', '/c', 'auto', { a: 1 }, { space: 'other' });
		expect(r.shortname).toBe('new1');
		expect(h.request.mock.calls[0][0].space_name).toBe('other');
	});

	it('upload uses managed scope and returns the record', async () => {
		setToken('t');
		h.uploadWithPayload.mockResolvedValue({ status: 'success', records: [{ shortname: 'f' }] });
		const file = new File(['x'], 'f.png', { type: 'image/png' });
		const r = await upload('media', '/c/pub/g/t', 'f', file, { is_active: true });
		expect(r.shortname).toBe('f');
		expect(h.uploadWithPayload.mock.calls[0][1]).toBe('managed');
	});
});

describe('getEntry', () => {
	it('returns the entry', async () => {
		h.retrieveEntry.mockResolvedValue({ shortname: 'a' });
		const e = await getEntry('content', '/c/pub/g', 'a', { attachments: true });
		expect(e).toEqual({ shortname: 'a' });
		expect(h.retrieveEntry.mock.calls[0][0]).toMatchObject({
			retrieve_attachments: true,
			retrieve_json_payload: true,
			space_name: 'montada'
		});
		expect(h.retrieveEntry.mock.calls[0][1]).toBe('public');
	});

	it.each([
		['HTTP 404', axiosErr(404, failed('db', 404, 'x'))],
		['code 220', axiosErr(400, failed('request', 220, 'Object not found'))],
		['db not found', axiosErr(500, failed('db', 1, 'Entry not found'))]
	])('returns null on not-found (%s)', async (_n, err) => {
		h.retrieveEntry.mockRejectedValue(err);
		expect(await getEntry('content', '/c', 'a')).toBeNull();
	});

	it('returns null when tsdmart returns null', async () => {
		h.retrieveEntry.mockResolvedValue(null);
		expect(await getEntry('content', '/c', 'a')).toBeNull();
	});

	it('still throws other errors', async () => {
		h.retrieveEntry.mockRejectedValue(axiosErr(500, failed('exception', 430, 'bad')));
		await expect(getEntry('content', '/c', 'a')).rejects.toBeInstanceOf(DmartError);
	});

	it('network errors become DmartError', async () => {
		h.retrieveEntry.mockRejectedValue(new Error('Network Error'));
		await expect(getEntry('content', '/c', 'a')).rejects.toMatchObject({ status: null });
	});
});

describe('payloadUrl', () => {
	it('builds scope-aware URLs', () => {
		expect(payloadUrl('media', '/c/pub/g/t', 'pic', 'png')).toBe(
			'http://d:8383/public/payload/media/montada/c/pub/g/t/pic.png'
		);
		setToken('t');
		expect(payloadUrl('media', 'c/pub', 'سعيد_1', 'png')).toBe(
			'http://d:8383/managed/payload/media/montada/c/pub/سعيد_1.png'
		);
	});
});

describe('a dmartUrl with a base path and trailing slashes', () => {
	it.each(['https://f.test/api', 'https://f.test/api/', 'https://f.test/api//'])(
		'%s: payload URLs and plain-fetch calls never get a double slash',
		async (dmartUrl) => {
			initDmart({ dmartUrl, space: 'montada' }, onUnauthorized);
			expect(payloadUrl('media', '/c/pub/g/t', 'pic', 'png')).toBe(
				'https://f.test/api/public/payload/media/montada/c/pub/g/t/pic.png'
			);
			setToken('t');
			expect(payloadUrl('media', 'c/pub/', 'a', 'png')).toBe(
				'https://f.test/api/managed/payload/media/montada/c/pub/a.png'
			);
			const instance = h.setAxiosInstance.mock.calls.at(-1)![0];
			expect(instance.defaults.baseURL).toBe('https://f.test/api');
			const f = vi
				.fn()
				.mockResolvedValue({ ok: false, status: 401, json: async () => failed('auth', 10, 'x') });
			vi.stubGlobal('fetch', f);
			await expect(openElevatedSession({ shortname: 'a', password: 'b' })).rejects.toBeInstanceOf(
				DmartError
			);
			expect(f.mock.calls[0][0]).toBe('https://f.test/api/user/login');
			vi.unstubAllGlobals();
		}
	);
});

describe('force: a write blocked by someone else’s entry lock', () => {
	// dmart answers a write on an entry another user locked with LOCKED_ENTRY (31),
	// "This entry is locked by <holder>" (EntryService.LockBlockAsync), inside the 430 envelope.
	const locked = (holder = 'troll') =>
		failed('request', 430, 'Something went wrong', [
			{ successfull: [], failed: [{ error: `This entry is locked by ${holder}`, error_code: 31 }] }
		]);
	const ok = { status: 'success', records: [] };
	let del: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		setToken('staff');
		const instance = h.setAxiosInstance.mock.calls.at(-1)![0];
		del = vi.fn().mockResolvedValue({ data: { status: 'success' } });
		instance.delete = del;
	});

	const unlockedAt = () => del.mock.calls.map((c) => c[0]);

	it('patch: unlocks the entry as the caller, then retries the same request once', async () => {
		h.request.mockResolvedValueOnce(locked()).mockResolvedValueOnce(ok);
		await patch('content', '/c/pub/general', 'ab', { pinned: true }, { force: true });
		expect(h.request).toHaveBeenCalledTimes(2);
		expect(h.request.mock.calls[1][0]).toEqual(h.request.mock.calls[0][0]);
		expect(h.request.mock.calls[0][0].records[0].attributes).toEqual({ pinned: true });
		expect(unlockedAt()).toEqual(['managed/lock/montada/c/pub/general/ab']);
		expect(del.mock.calls[0][1].headers.Authorization).toBe('Bearer staff');
		expect(h.request.mock.invocationCallOrder[0]).toBeLessThan(del.mock.invocationCallOrder[0]);
		expect(del.mock.invocationCallOrder[0]).toBeLessThan(h.request.mock.invocationCallOrder[1]);
	});

	it('update and remove do the same; the lock may come back as an HTTP error body too', async () => {
		h.request.mockRejectedValueOnce(axiosErr(423, locked())).mockResolvedValueOnce(ok);
		await update('content', 'c/mem/x', 't1', { a: 1 }, { force: true });
		h.request.mockResolvedValueOnce(locked()).mockResolvedValueOnce(ok);
		await remove('content', '/c/mem/x/t1', 'r1', { force: true, space: 'other' });
		expect(h.request).toHaveBeenCalledTimes(4);
		expect(h.request.mock.calls[3][0]).toMatchObject({
			request_type: 'delete',
			space_name: 'other'
		});
		expect(unlockedAt()).toEqual([
			'managed/lock/montada/c/mem/x/t1',
			'managed/lock/other/c/mem/x/t1/r1'
		]);
	});

	it('move unlocks the source (the lock that blocks a move) and retries', async () => {
		h.request.mockResolvedValueOnce(locked()).mockResolvedValueOnce(ok);
		await move(
			'content',
			{ subpath: '/c/pub/a', shortname: 't' },
			{ subpath: '/c/staff/b', shortname: 't' },
			{ force: true }
		);
		expect(unlockedAt()).toEqual(['managed/lock/montada/c/pub/a/t']);
		expect(h.request).toHaveBeenCalledTimes(2);
		expect(h.request.mock.calls[1][0].request_type).toBe('move');
	});

	it('without force a lock is just an error: no unlock, no retry', async () => {
		h.request.mockResolvedValue(locked('m1'));
		await expect(patch('content', '/c/pub/g', 'ab', { pinned: true })).rejects.toMatchObject({
			code: 31,
			message: 'This entry is locked by m1'
		});
		await expect(remove('content', '/c/pub/g', 'ab', { force: false })).rejects.toMatchObject({
			code: 31
		});
		expect(h.request).toHaveBeenCalledTimes(2);
		expect(del).not.toHaveBeenCalled();
	});

	it.each([
		['no update access', 401],
		['entry missing', 220],
		['Not saved', 51]
	])('never forces past another error (%s)', async (message, code) => {
		h.request.mockResolvedValue(
			failed('request', 430, 'x', [{ failed: [{ error: message, error_code: code }] }])
		);
		await expect(
			patch('content', '/c/pub/g', 'ab', { pinned: true }, { force: true })
		).rejects.toMatchObject({ message, code });
		expect(h.request).toHaveBeenCalledTimes(1);
		expect(del).not.toHaveBeenCalled();
	});

	it('retries only once: a lock re-taken in between is the error', async () => {
		h.request.mockResolvedValueOnce(locked()).mockResolvedValueOnce(locked('troll'));
		await expect(
			patch('content', '/c/pub/g', 'ab', { locked: true }, { force: true })
		).rejects.toMatchObject({ code: 31, message: 'This entry is locked by troll' });
		expect(h.request).toHaveBeenCalledTimes(2);
		expect(del).toHaveBeenCalledTimes(1);
	});

	it('a refused unlock (no unlock grant) is the error, and nothing is retried', async () => {
		h.request.mockResolvedValue(locked());
		del.mockRejectedValue(axiosErr(401, failed('auth', 47, 'no unlock access')));
		await expect(
			patch('content', '/c/pub/g', 'ab', { pinned: true }, { force: true })
		).rejects.toMatchObject({ message: 'no unlock access', type: 'auth' });
		expect(h.request).toHaveBeenCalledTimes(1);
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('the force flag itself never reaches dmart', async () => {
		h.request.mockResolvedValue(ok);
		await patch('content', '/c/pub/g', 'ab', { title: 'x' }, { force: true });
		await remove('content', '/c/pub/g', 'ab', { force: true });
		for (const [body] of h.request.mock.calls) {
			expect(JSON.stringify(body)).not.toContain('force');
		}
		expect(del).not.toHaveBeenCalled();
	});

	it('unlockEntry: DELETE /managed/lock/<space>/<subpath>/<shortname>', async () => {
		await unlockEntry('/c/pub/general/', 'سعيد_1', { space: 's2' });
		expect(unlockedAt()).toEqual(['managed/lock/s2/c/pub/general/سعيد_1']);
		del.mockResolvedValueOnce({ data: failed('auth', 47, 'no unlock access') });
		await expect(unlockEntry('/c/pub/general', 'x')).rejects.toBeInstanceOf(DmartError);
	});
});

describe('deleteOwnAccount', () => {
	let post: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		const instance = h.setAxiosInstance.mock.calls.at(-1)![0];
		post = vi.fn().mockResolvedValue({ data: { status: 'success' } });
		instance.post = post;
	});

	it('posts /user/delete as the member, drops the dead token, then clears the cookie', async () => {
		setToken('mine');
		await deleteOwnAccount();
		expect(post.mock.calls.map((c) => c[0])).toEqual(['user/delete', 'user/logout']);
		expect(post.mock.calls[0][2].headers.Authorization).toBe('Bearer mine');
		// the logout goes without the dead token (dmart clears the cookie for anyone)
		expect(post.mock.calls[1][2]).toBeUndefined();
		expect(hasToken()).toBe(false);
		expect(h.clearToken).toHaveBeenCalled();
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('a refusal is the error, and the session stays', async () => {
		setToken('mine');
		post.mockResolvedValueOnce({ data: failed('request', 400, 'nope') });
		await expect(deleteOwnAccount()).rejects.toMatchObject({ message: 'nope' });
		expect(post).toHaveBeenCalledTimes(1);
		expect(hasToken()).toBe(true);
	});

	it('a failed cookie clear is no failure', async () => {
		setToken('mine');
		post
			.mockResolvedValueOnce({ data: { status: 'success' } })
			.mockRejectedValueOnce(new Error('offline'));
		await expect(deleteOwnAccount()).resolves.toBeUndefined();
		expect(hasToken()).toBe(false);
	});

	it('needs a session', async () => {
		await expect(deleteOwnAccount()).rejects.toBeInstanceOf(DmartError);
		expect(post).not.toHaveBeenCalled();
	});
});

describe('getProfile (session probe)', () => {
	const profile = (attrs: Record<string, unknown>) => ({
		status: 'success',
		records: [{ resource_type: 'user', shortname: 'alice', subpath: 'users', attributes: attrs }]
	});

	it('returns null without a token and makes no call', async () => {
		expect(await getProfile()).toBeNull();
		expect(h.getProfile).not.toHaveBeenCalled();
	});

	it('maps shortname, roles, email and displayname', async () => {
		setToken('t');
		h.getProfile.mockResolvedValue(
			profile({
				email: 'a@x.co',
				roles: ['montada_member', 'world'],
				displayname: { en: '', ar: 'أليس' }
			})
		);
		expect(await getProfile()).toEqual({
			shortname: 'alice',
			roles: ['montada_member', 'world'],
			email: 'a@x.co',
			displayname: 'أليس'
		});
	});

	it('defaults missing fields', async () => {
		setToken('t');
		h.getProfile.mockResolvedValue(profile({}));
		expect(await getProfile()).toEqual({
			shortname: 'alice',
			roles: [],
			email: null,
			displayname: null
		});
	});

	it('removes the roles/permissions copies tsdmart leaves in localStorage', async () => {
		setToken('t');
		h.getProfile.mockImplementation(async () => {
			localStorage.setItem('roles', '[]');
			localStorage.setItem('permissions', '{}');
			return profile({ roles: [] });
		});
		await getProfile();
		expect(localStorage.getItem('roles')).toBeNull();
		expect(localStorage.getItem('permissions')).toBeNull();
	});

	it('a rejected token gives null and clears it quietly, without onUnauthorized', async () => {
		setToken('t');
		h.getProfile.mockRejectedValue(axiosErr(401, failed('jwtauth', 48, 'Expired Token')));
		expect(await getProfile()).toBeNull();
		expect(hasToken()).toBe(false);
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('a dead token on /user/profile (csdmart: auth/49 "login required") also gives null, quietly', async () => {
		setToken('t');
		h.getProfile.mockRejectedValue(axiosErr(401, failed('auth', 49, 'login required')));
		expect(await getProfile()).toBeNull();
		expect(hasToken()).toBe(false);
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('other failures throw a DmartError', async () => {
		setToken('t');
		h.getProfile.mockRejectedValue(new Error('Network Error'));
		await expect(getProfile()).rejects.toBeInstanceOf(DmartError);
		expect(hasToken()).toBe(true);
	});
});

describe('logout', () => {
	it('calls dmart logout and clears the token', async () => {
		setToken('t');
		h.logout.mockResolvedValue({ status: 'success' });
		await logout();
		expect(h.logout).toHaveBeenCalledTimes(1);
		expect(hasToken()).toBe(false);
	});

	it('still clears the token when the server call fails, and never fires onUnauthorized', async () => {
		setToken('t');
		h.logout.mockRejectedValue(axiosErr(401, failed('jwtauth', 48, 'Expired Token')));
		await logout();
		expect(hasToken()).toBe(false);
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('makes no server call without a session', async () => {
		await logout();
		expect(h.logout).not.toHaveBeenCalled();
	});
});

describe('removeOnUnload (a delete sent as the tab closes)', () => {
	const f = vi.fn();
	beforeEach(() => {
		f.mockReset().mockResolvedValue({ ok: true, status: 200 });
		vi.stubGlobal('fetch', f);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('sends one keepalive delete with the bearer token, cookies left out', () => {
		setToken('t');
		removeOnUnload('content', '/profiles/alice', 'presence');
		expect(f).toHaveBeenCalledTimes(1);
		const [url, init] = f.mock.calls[0];
		expect(url).toBe('http://d:8383/managed/request');
		expect(init).toMatchObject({
			method: 'POST',
			keepalive: true,
			credentials: 'omit',
			headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' }
		});
		expect(JSON.parse(init.body)).toEqual({
			space_name: 'montada',
			request_type: 'delete',
			records: [
				{
					resource_type: 'content',
					subpath: '/profiles/alice',
					shortname: 'presence',
					attributes: {}
				}
			]
		});
	});

	it('sends nothing without a token', () => {
		removeOnUnload('content', '/profiles/alice', 'presence');
		expect(f).not.toHaveBeenCalled();
	});

	it('swallows a rejected or throwing fetch', async () => {
		setToken('t');
		f.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		expect(() => removeOnUnload('content', '/profiles/alice', 'presence')).not.toThrow();
		await Promise.resolve(); // an unhandled rejection would fail the run
		f.mockImplementationOnce(() => {
			throw new TypeError('keepalive quota');
		});
		expect(() => removeOnUnload('content', '/profiles/alice', 'presence')).not.toThrow();
		expect(f).toHaveBeenCalledTimes(2);
	});
});

describe('initDmart', () => {
	it('cleans the headers of every request its axios instance sends', async () => {
		const instance = h.setAxiosInstance.mock.calls[0][0] as AxiosInstance;
		const sent: InternalAxiosRequestConfig[] = [];
		instance.defaults.adapter = async (config) => {
			sent.push(config);
			return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
		};
		// tsdmart passes its one shared headers object: each request's copy is cleaned, not it
		const shared = { ...TSDMART };
		await instance.get('public/entry/content/montada/c/pub/t1', { headers: shared });
		expect(shared).toEqual(TSDMART);
		await instance.post('managed/request', { a: 1 }, { headers: { ...TSDMART } });
		await instance.get('managed/entry/content/montada/c/pub/t1', {
			headers: { ...TSDMART, Authorization: 'Bearer t' }
		});
		// (axios's own Accept stays: it is a CORS-safelisted header)
		const sentHeaders = sent.map((c) => ({
			type: c.headers.get('Content-Type') ?? null,
			auth: c.headers.get('Authorization') ?? null
		}));
		expect(sentHeaders).toEqual([
			{ type: null, auth: null },
			{ type: 'application/json', auth: null },
			{ type: null, auth: 'Bearer t' }
		]);
	});

	it('gives tsdmart an axios instance (with credentials) before setting the base URL', () => {
		expect(h.setAxiosInstance).toHaveBeenCalledTimes(1);
		const instance = h.setAxiosInstance.mock.calls[0][0];
		expect(instance.defaults.baseURL).toBe('http://d:8383');
		expect(instance.defaults.withCredentials).toBe(true);
		expect(h.setAxiosInstance.mock.invocationCallOrder[0]).toBeLessThan(
			h.setBaseURL.mock.invocationCallOrder[0]
		);
	});
});

// tsdmart sends these on every request, GETs included (dmart.model.js `headers`)
const TSDMART = { 'Content-type': 'application/json', Authorization: '' };

describe('cleanRequestHeaders (no CORS preflight for a GET to dmart on another origin)', () => {
	const clean = (method: string, headers: Record<string, string>) =>
		cleanRequestHeaders(method, new AxiosHeaders(headers)).toJSON();

	it('a GET or HEAD carries neither a Content-Type nor an empty Authorization', () => {
		expect(clean('get', TSDMART)).toEqual({});
		expect(clean('head', TSDMART)).toEqual({});
		expect(clean('GET', { 'Content-Type': 'application/json' })).toEqual({});
	});

	it('drops an Authorization that carries no token, whatever the method', () => {
		for (const auth of ['', 'Bearer ', 'Bearer', 'Bearer null', 'Bearer undefined', ' bearer  ']) {
			expect(clean('get', { Authorization: auth }), JSON.stringify(auth)).toEqual({});
			expect(clean('post', { ...TSDMART, Authorization: auth }), JSON.stringify(auth)).toEqual({
				'Content-type': 'application/json'
			});
		}
	});

	it('keeps a real bearer token, on reads and writes', () => {
		expect(clean('get', { ...TSDMART, Authorization: 'Bearer eyJ.a.b' })).toEqual({
			Authorization: 'Bearer eyJ.a.b'
		});
		expect(clean('get', { Authorization: 'Bearer nullable' })).toEqual({
			Authorization: 'Bearer nullable'
		});
	});

	it('leaves the body headers of a POST, a PATCH and a multipart upload alone', () => {
		const json = { 'Content-type': 'application/json', Authorization: 'Bearer t' };
		expect(clean('post', json)).toEqual(json);
		expect(clean('patch', json)).toEqual(json);
		// uploadWithPayload: tsdmart's headers plus its own multipart Content-Type
		const multipart = new AxiosHeaders({ ...TSDMART, Authorization: 'Bearer t' });
		multipart.set('Content-Type', 'multipart/form-data');
		const out = cleanRequestHeaders('post', multipart);
		expect(out.get('Content-Type')).toBe('multipart/form-data');
		expect(out.get('Authorization')).toBe('Bearer t');
	});
});

describe('per-record refusal (string error)', () => {
	it('uses the string as message and error_code as code', async () => {
		setToken('t');
		h.request.mockResolvedValue(
			failed('request', 430, 'Something went wrong', [
				{ successfull: [], failed: [{ record: {}, error: 'no update access', error_code: 401 }] }
			])
		);
		await expect(update('content', '/c', 'a', {})).rejects.toMatchObject({
			message: 'no update access',
			code: 401,
			type: 'request'
		});
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('works via an HTTP error body too', async () => {
		setToken('t');
		h.request.mockRejectedValue(
			axiosErr(
				400,
				failed('request', 430, 'Something went wrong', [
					{ failed: [{ error: 'nope', error_code: 12 }] }
				])
			)
		);
		await expect(update('content', '/c', 'a', {})).rejects.toMatchObject({
			message: 'nope',
			code: 12
		});
	});
});

describe('aggregation sort', () => {
	const agg = { load: [], group_by: ['@subpath'], reducers: [] };
	beforeEach(() => h.query.mockResolvedValue({ status: 'success', records: [], attributes: {} }));

	it.each(['aggregation', 'attachments_aggregation'] as const)(
		'%s without sort_by gets the first group_by field',
		async (type) => {
			await query({ type, subpath: '/c', aggregation_data: agg });
			expect(h.query.mock.calls[0][0].sort_by).toBe('subpath');
		}
	);
	it('keeps a caller sort_by', async () => {
		await query({ type: 'aggregation', subpath: '/c', sort_by: 'n', aggregation_data: agg });
		expect(h.query.mock.calls[0][0].sort_by).toBe('n');
	});
	it('leaves counters and search untouched', async () => {
		await query({ type: 'counters', subpath: '/c' });
		await query({ subpath: '/c' });
		expect(h.query.mock.calls[0][0].sort_by).toBeUndefined();
		expect(h.query.mock.calls[1][0].sort_by).toBeUndefined();
	});
});
