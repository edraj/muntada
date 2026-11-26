import { beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => ({ getEntry: vi.fn(), update: vi.fn() }));
vi.mock('$lib/dmart/client', () => c);

import { isUnlisted, setUnlisted, shouldUnlist, UNLISTED_TAG, withUnlisted } from './unlisted';

beforeEach(() => {
	c.getEntry.mockReset();
	c.update.mockReset().mockResolvedValue(undefined);
});

describe('the unlisted tag', () => {
	it('is read from a profile’s tags, missing tags included', () => {
		expect(UNLISTED_TAG).toBe('unlisted');
		expect(isUnlisted(['a', 'unlisted'])).toBe(true);
		expect(isUnlisted(['a'])).toBe(false);
		expect(isUnlisted(undefined)).toBe(false);
		expect(isUnlisted('unlisted')).toBe(false);
	});

	it('is added or taken out with every other tag kept, or null when already so', () => {
		expect(withUnlisted(undefined, true)).toEqual(['unlisted']);
		expect(withUnlisted(['a'], true)).toEqual(['a', 'unlisted']);
		expect(withUnlisted(['a', 'unlisted', 'b'], false)).toEqual(['a', 'b']);
		expect(withUnlisted(['unlisted'], true)).toBeNull();
		expect(withUnlisted([], false)).toBeNull();
		expect(withUnlisted(undefined, false)).toBeNull();
	});
});

describe('shouldUnlist', () => {
	it('unlists the gone, the banned and the accounts with no forum role', () => {
		expect(shouldUnlist(undefined, 'montada')).toBe(true);
		expect(shouldUnlist({ is_active: false, roles: ['montada_member'] }, 'montada')).toBe(true);
		expect(shouldUnlist({ is_active: true, roles: ['super_admin'] }, 'montada')).toBe(true);
		expect(shouldUnlist({ is_active: true, roles: ['other_member'] }, 'montada')).toBe(true);
		expect(shouldUnlist({ is_active: true }, 'montada')).toBe(true);
	});

	it('lists members, staff and suspended members', () => {
		expect(shouldUnlist({ is_active: true, roles: ['montada_member'] }, 'montada')).toBe(false);
		expect(shouldUnlist({ roles: ['montada_member', 'montada_admin'] }, 'montada')).toBe(false);
		expect(shouldUnlist({ is_active: true, roles: ['montada_suspended'] }, 'montada')).toBe(false);
		expect(
			shouldUnlist({ is_active: true, roles: ['super_admin', 'montada_member'] }, 'montada')
		).toBe(false);
	});
});

describe('setUnlisted', () => {
	it('writes only the profile’s tags', async () => {
		c.getEntry.mockResolvedValue({ shortname: 'profile', tags: ['x'], payload: { body: {} } });
		expect(await setUnlisted('bob', true)).toBe('changed');
		expect(c.getEntry).toHaveBeenCalledWith('content', '/profiles/bob', 'profile', undefined);
		expect(c.update).toHaveBeenCalledWith(
			'content',
			'/profiles/bob',
			'profile',
			{ tags: ['x', 'unlisted'] },
			undefined
		);
	});

	it('lists again, in another space when asked', async () => {
		c.getEntry.mockResolvedValue({ shortname: 'profile', tags: ['unlisted'] });
		expect(await setUnlisted('bob', false, { space: 'other' })).toBe('changed');
		expect(c.update).toHaveBeenCalledWith(
			'content',
			'/profiles/bob',
			'profile',
			{ tags: [] },
			{
				space: 'other'
			}
		);
	});

	it('writes nothing for a user with no profile, or one already so', async () => {
		c.getEntry.mockResolvedValue(null);
		expect(await setUnlisted('ghost', true)).toBe('missing');
		c.getEntry.mockResolvedValue({ shortname: 'profile' });
		expect(await setUnlisted('bob', false)).toBe('same');
		expect(c.update).not.toHaveBeenCalled();
	});
});
