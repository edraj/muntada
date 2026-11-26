import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
	class DmartError extends Error {
		code: number;
		status: number | null;
		constructor(message: string, code = 0, status: number | null = null) {
			super(message);
			this.code = code;
			this.status = status;
		}
	}
	return {
		DmartError,
		update: vi.fn(async () => {}),
		remove: vi.fn(async () => {}),
		forgetProfile: vi.fn(),
		invalidate: vi.fn()
	};
});

vi.mock('$lib/dmart/client', () => ({
	DmartError: h.DmartError,
	update: h.update,
	remove: h.remove
}));
vi.mock('$lib/state/cache.svelte', () => ({ invalidate: h.invalidate }));
vi.mock('./profiles', () => ({
	AVATAR_SHORTNAME: 'avatar',
	PROFILE_SHORTNAME: 'profile',
	forgetProfile: h.forgetProfile
}));

import { deleteRefusal, wipeOwnProfile } from './deleteAccount';

beforeEach(() => vi.clearAllMocks());

describe('deleteRefusal', () => {
	const base = {
		role: 'member' as const,
		moderatesAny: false,
		suspended: false,
		globalAdmin: false
	};

	it('lets a plain member delete itself', () => {
		expect(deleteRefusal(base)).toBeNull();
	});

	it('refuses staff: built-in moderators and admins, and custom-role moderators', () => {
		expect(deleteRefusal({ ...base, role: 'admin', moderatesAny: true })).toBe('staff');
		expect(deleteRefusal({ ...base, role: 'moderator', moderatesAny: true })).toBe('staff');
		expect(deleteRefusal({ ...base, moderatesAny: true })).toBe('staff');
	});

	it('refuses a suspended member, and the server admin before anything else', () => {
		expect(deleteRefusal({ ...base, suspended: true })).toBe('suspended');
		expect(deleteRefusal({ ...base, role: 'admin', globalAdmin: true })).toBe('server_admin');
		expect(deleteRefusal({ ...base, role: 'anonymous', globalAdmin: true })).toBe('server_admin');
	});
});

describe('wipeOwnProfile', () => {
	it('replaces the profile with the name alone, marks it inactive and removes the picture', async () => {
		await wipeOwnProfile('dalia', 'Deleted member');
		expect(h.update).toHaveBeenCalledWith('content', '/profiles/dalia', 'profile', {
			is_active: false,
			payload: {
				content_type: 'json',
				body: {
					displayname: 'Deleted member',
					bio: '',
					signature: '',
					locale: null,
					show_online: false
				}
			}
		});
		expect(h.remove).toHaveBeenCalledWith('media', '/profiles/dalia/profile', 'avatar');
		expect(h.forgetProfile).toHaveBeenCalledWith('dalia');
		expect(h.invalidate).toHaveBeenCalledWith('/profiles/dalia');
	});

	it('a profile without a picture is fine; another failure is the error', async () => {
		h.remove.mockRejectedValueOnce(new h.DmartError('Request object is not available', 220, 404));
		await expect(wipeOwnProfile('dalia', 'x')).resolves.toBeUndefined();
		h.remove.mockRejectedValueOnce(new h.DmartError('boom', 500, 500));
		await expect(wipeOwnProfile('dalia', 'x')).rejects.toThrow('boom');
	});

	it('a refused profile write stops there: the picture is left, the cached profile dropped', async () => {
		h.update.mockRejectedValueOnce(new h.DmartError('not allowed', 401, 401));
		await expect(wipeOwnProfile('dalia', 'x')).rejects.toThrow('not allowed');
		expect(h.remove).not.toHaveBeenCalled();
		expect(h.forgetProfile).toHaveBeenCalledWith('dalia');
	});
});
