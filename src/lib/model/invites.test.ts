import { describe, expect, it } from 'vitest';
import { isShortname } from './paths';
import {
	INVITE_CODE,
	INVITE_USES_MAX,
	inviteLink,
	inviteState,
	isInviteCode,
	newInviteBody,
	newInviteCode,
	readInviteBody,
	redeemersOf,
	signupLockOf,
	validMaxUses
} from './invites';

const NOW = Date.UTC(2026, 11, 9, 12);
const DAY = 24 * 60 * 60 * 1000;

describe('invite codes', () => {
	it('are 120 random bits as 30 lowercase hex digits, a dmart shortname', () => {
		const a = newInviteCode();
		const b = newInviteCode();
		expect(a).toMatch(INVITE_CODE);
		expect(a).not.toBe(b);
		expect(isShortname(a)).toBe(true);
		expect(newInviteCode((x) => x.fill(255))).toBe('f'.repeat(30));
		expect(newInviteCode((x) => x.fill(1))).toBe('01'.repeat(15));
	});

	it('only that shape is ever looked up', () => {
		expect(isInviteCode('ab'.repeat(15))).toBe(true);
		for (const bad of [
			'AB'.repeat(15),
			'ab'.repeat(14),
			'ab'.repeat(16),
			'',
			null,
			5,
			'g'.repeat(30)
		])
			expect(isInviteCode(bad)).toBe(false);
	});
});

describe('a new invite', () => {
	it('takes 1 to 100 sign-ups', () => {
		expect(validMaxUses(1)).toBe(true);
		expect(validMaxUses(INVITE_USES_MAX)).toBe(true);
		for (const bad of [0, 101, 1.5, Number.NaN, '3', null]) expect(validMaxUses(bad)).toBe(false);
		expect(() => newInviteBody(0, 7, NOW)).toThrow('invites.err_uses');
	});

	it('ends after 1, 7 or 30 days, or never', () => {
		expect(newInviteBody(3, 1, NOW)).toEqual({ max_uses: 3, expires_at: NOW + DAY });
		expect(newInviteBody(1, 7, NOW)).toEqual({ max_uses: 1, expires_at: NOW + 7 * DAY });
		expect(newInviteBody(1, 30, NOW)).toEqual({ max_uses: 1, expires_at: NOW + 30 * DAY });
		expect(newInviteBody(1, null, NOW)).toEqual({ max_uses: 1 });
	});
});

describe('a stored invite', () => {
	it('reads only a body with a valid max_uses', () => {
		expect(readInviteBody({ max_uses: 2, expires_at: NOW })).toEqual({
			max_uses: 2,
			expires_at: NOW
		});
		expect(readInviteBody({ max_uses: 2, revoked: true, revoked_at: NOW })).toEqual({
			max_uses: 2,
			revoked: true,
			revoked_at: NOW
		});
		expect(readInviteBody({ max_uses: 2, revoked: false, expires_at: 'soon' })).toEqual({
			max_uses: 2
		});
		for (const bad of [null, [], {}, { max_uses: 0 }, { max_uses: '2' }])
			expect(readInviteBody(bad)).toBeNull();
	});

	it('is revoked, then expired, then used up, else valid', () => {
		const i = { maxUses: 2, expiresAt: NOW + 1, revoked: false };
		expect(inviteState(i, 0, NOW)).toBe('valid');
		expect(inviteState(i, 1, NOW)).toBe('valid');
		expect(inviteState(i, 2, NOW)).toBe('used_up');
		expect(inviteState({ ...i, expiresAt: NOW }, 0, NOW)).toBe('expired');
		expect(inviteState({ ...i, expiresAt: null }, 0, NOW + 1000 * DAY)).toBe('valid');
		expect(inviteState({ ...i, expiresAt: NOW, revoked: true }, 2, NOW)).toBe('revoked');
		expect(inviteState({ ...i, expiresAt: NOW }, 2, NOW)).toBe('expired');
	});
});

describe('who used an invite', () => {
	it('a record counts for its owner, the notifier’s for the member it names, each member once', () => {
		expect(
			redeemersOf(
				[
					{ resource_type: 'json', shortname: 'a1b2c3d4', owner: 'bob' },
					{ resource_type: 'json', shortname: 'carol', owner: 'montada_notifier' },
					{ resource_type: 'json', shortname: 'e5f6a7b8', owner: 'carol' },
					// named after someone else: it still counts for its owner only
					{ resource_type: 'json', shortname: 'dave', owner: 'mallory' },
					{ resource_type: 'json', shortname: 'b1', owner: 'mallory' },
					{ resource_type: 'media', shortname: 'eve', owner: 'eve' },
					{ resource_type: 'json', shortname: 'a b', owner: 'montada_notifier' },
					{ resource_type: 'json', shortname: 'x', owner: '' }
				],
				'montada_notifier'
			)
		).toEqual(['bob', 'carol', 'mallory']);
	});
});

describe('the sign-up link', () => {
	it('is the origin, the sign-up page’s path and the code', () => {
		const code = 'ab'.repeat(15);
		expect(inviteLink('https://forum.example/', '/register', code)).toBe(
			`https://forum.example/register?invite=${code}`
		);
		expect(inviteLink('http://127.0.0.1:4173', '/base/register', code)).toBe(
			`http://127.0.0.1:4173/base/register?invite=${code}`
		);
	});
});

describe("the sign-up plugin's lock mark", () => {
	it('names why, or "other" for a reason the app does not know', () => {
		expect(signupLockOf({ signup_lock: { reason: 'used_up', at: NOW } })).toBe('used_up');
		expect(signupLockOf({ signup_lock: { reason: 'closed' } })).toBe('closed');
		expect(signupLockOf({ signup_lock: { reason: 'later' } })).toBe('other');
		expect(signupLockOf({ invite: 'x' })).toBeNull();
		expect(signupLockOf(null)).toBeNull();
	});
});
