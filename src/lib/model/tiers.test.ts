import { describe, expect, it } from 'vitest';
import {
	REPLY_TIERS,
	SHARED_TIERS,
	TIER_KEYS,
	canInteract,
	canReply,
	canStart,
	forumRoleOf,
	isSuspended,
	readableTiers
} from './tiers';

describe('tiers', () => {
	it('readableTiers', () => {
		expect(readableTiers('anonymous', false)).toEqual(['pub', 'pubreply', 'pubstaff']);
		expect(readableTiers('anonymous', true)).toEqual([]);
		expect(readableTiers('member', false)).toEqual([
			'pub',
			'pubreply',
			'pubstaff',
			'mem',
			'memreply',
			'memstaff'
		]);
		expect(readableTiers('moderator', false)).toEqual(SHARED_TIERS);
	});
	it('canStart / canReply on the old tiers follow the old post rule', () => {
		for (const f of [canStart, canReply]) {
			expect(f('member', 'pubstaff')).toBe(false);
			expect(f('member', 'pub')).toBe(true);
			expect(f('anonymous', 'pub')).toBe(false);
			expect(f('moderator', 'staff')).toBe(true);
		}
	});
	it('canInteract', () => {
		expect(canInteract('member', 'pubstaff')).toBe(true);
		expect(canInteract('member', 'staff')).toBe(false);
		expect(canInteract('anonymous', 'pub')).toBe(false);
		expect(canInteract('member', 'pubreply')).toBe(true);
		expect(canInteract('anonymous', 'pubreply')).toBe(false);
	});
	it('members-reply tiers: staff start, members reply', () => {
		for (const t of REPLY_TIERS) {
			expect(canStart('member', t)).toBe(false);
			expect(canReply('member', t)).toBe(true);
		}
		expect(canStart('moderator', 'pubreply')).toBe(true);
		expect(canStart('admin', 'memreply')).toBe(true);
		expect(canReply('anonymous', 'pubreply')).toBe(false);
	});
	it('priv: only admins read, post and react there through their base role', () => {
		expect(readableTiers('admin', false)).toEqual(TIER_KEYS);
		expect(readableTiers('moderator', false)).not.toContain('priv');
		expect([
			canStart('moderator', 'priv'),
			canInteract('moderator', 'priv'),
			canStart('member', 'priv')
		]).toEqual([false, false, false]);
		expect(canStart('admin', 'priv')).toBe(true);
		expect(canInteract('admin', 'priv')).toBe(true);
	});
	it('SHARED_TIERS are TIER_KEYS without priv, in order', () => {
		expect(TIER_KEYS).toEqual([
			'pub',
			'pubreply',
			'pubstaff',
			'mem',
			'memreply',
			'memstaff',
			'staff',
			'priv'
		]);
		expect(SHARED_TIERS).toEqual(TIER_KEYS.filter((t) => t !== 'priv'));
	});
	it('forumRoleOf picks the highest held', () => {
		expect(forumRoleOf(['montada_member', 'montada_moderator'], 'montada')).toBe('moderator');
		expect(forumRoleOf(['montada_member', 'montada_admin'], 'montada')).toBe('admin');
		expect(forumRoleOf(['montada_member'], 'montada')).toBe('member');
		expect(forumRoleOf(['other_admin', 'world'], 'montada')).toBe('anonymous');
	});
	it('a suspended account reads as a member, and is told apart by isSuspended', () => {
		expect(forumRoleOf(['montada_suspended'], 'montada')).toBe('member');
		expect(isSuspended(['montada_suspended'], 'montada')).toBe(true);
		expect(isSuspended(['montada_member'], 'montada')).toBe(false);
		expect(isSuspended(['other_suspended'], 'montada')).toBe(false);
	});
});
