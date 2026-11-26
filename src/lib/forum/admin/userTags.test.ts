import { describe, expect, it } from 'vitest';
import type { CustomRole, ForumRole, MemberGroup, MemberTag } from '$lib/model/types';
import {
	customRoleLabel,
	customRolesFromGroups,
	directTags,
	groupNames,
	inRoleOrder,
	keptBy,
	needsRepair,
	raisedBy,
	roleChanges
} from './userTags';
import type { ForumUser } from './users';

const user = (shortname: string, role: ForumRole): ForumUser => ({
	shortname,
	displayname: shortname,
	email: null,
	role,
	banned: false,
	createdAt: new Date(0),
	roles: [],
	groups: [],
	custom: [],
	suspended: false,
	signupLock: null
});

const group = (
	key: string,
	members: string[],
	role: 'moderator' | null,
	tags: string[] = []
): MemberGroup => ({
	key,
	name: { en: key, ar: '' },
	description: { en: '', ar: '' },
	members,
	tags,
	role,
	custom_roles: []
});

const tag = (key: string): MemberTag => ({
	key,
	builtin: ['admin', 'mod', 'author'].includes(key),
	name: { en: key, ar: '' },
	color: '#126b3e'
});

describe('needsRepair', () => {
	it('is false when the stored role tag matches the account role', () => {
		expect(needsRepair(user('a', 'admin'), ['admin', 't1'])).toBe(false);
		expect(needsRepair(user('m', 'moderator'), ['mod'])).toBe(false);
		expect(needsRepair(user('b', 'member'), ['t1', 't2'])).toBe(false);
		expect(needsRepair(user('b', 'member'), [])).toBe(false);
	});

	it('is true when a moderator or admin has no role tag stored', () => {
		expect(needsRepair(user('m', 'moderator'), [])).toBe(true);
		expect(needsRepair(user('m', 'moderator'), ['t1'])).toBe(true);
		expect(needsRepair(user('a', 'admin'), [])).toBe(true);
	});

	it('is true when a role tag is stored for a member', () => {
		expect(needsRepair(user('b', 'member'), ['mod'])).toBe(true);
		expect(needsRepair(user('b', 'member'), ['admin', 't1'])).toBe(true);
	});

	it('is true when the stored role tag is the wrong one', () => {
		expect(needsRepair(user('m', 'moderator'), ['admin'])).toBe(true);
		expect(needsRepair(user('a', 'admin'), ['mod', 't1'])).toBe(true);
	});

	it('is true when the role tag is not first, or both role tags are stored', () => {
		expect(needsRepair(user('m', 'moderator'), ['t1', 'mod'])).toBe(true);
		expect(needsRepair(user('a', 'admin'), ['admin', 'mod'])).toBe(true);
	});

	it('is false for an account with no forum role (the bookkeeping leaves it to Re-apply)', () => {
		expect(needsRepair(user('x', 'anonymous'), ['mod'])).toBe(false);
		expect(needsRepair(user('x', 'anonymous'), [])).toBe(false);
	});
});

describe('raisedBy', () => {
	const mods = group('gmods', ['bob', 'carol', 'dan'], 'moderator');
	const helpers = group('ghelp', ['bob'], 'moderator');
	const fans = group('gfans', ['bob', 'erin'], null, ['t1']);
	const all = [mods, helpers, fans];

	it('names the Moderator groups of a moderator whose own role is member', () => {
		expect(raisedBy(user('bob', 'moderator'), 'member', all)).toEqual({
			own: 'member',
			groups: [mods, helpers]
		});
	});

	it('takes a moderator without a record whom a Moderator group explains as a member', () => {
		expect(raisedBy(user('carol', 'moderator'), null, all)).toEqual({
			own: 'member',
			groups: [mods]
		});
	});

	it('is null when their own role is already moderator or admin', () => {
		expect(raisedBy(user('bob', 'moderator'), 'moderator', all)).toBeNull();
		expect(raisedBy(user('dan', 'admin'), 'admin', all)).toBeNull();
		expect(raisedBy(user('dan', 'admin'), null, all)).toBeNull();
	});

	it('is null when the account does not hold the role the group gives', () => {
		// the group's role could not be applied (own account, foreign roles, a failed write)
		expect(raisedBy(user('dan', 'member'), 'member', all)).toBeNull();
		expect(raisedBy(user('dan', 'member'), null, all)).toBeNull();
	});

	it('is null when no group of theirs gives a role', () => {
		expect(raisedBy(user('erin', 'moderator'), 'member', all)).toBeNull();
		expect(raisedBy(user('frank', 'moderator'), null, all)).toBeNull();
	});
});

describe('keptBy', () => {
	const mods = group('gmods', ['bob', 'carol'], 'moderator');
	const fans = group('gfans', ['bob'], null, ['t1']);

	it('names the groups that keep a person above the own role chosen for them', () => {
		expect(keptBy('bob', 'member', [mods, fans])).toEqual([mods]);
		expect(keptBy('carol', 'member', [fans, mods])).toEqual([mods]);
	});

	it('is empty when the own role is as high, or no group of theirs gives a role', () => {
		expect(keptBy('bob', 'moderator', [mods, fans])).toEqual([]);
		expect(keptBy('bob', 'admin', [mods])).toEqual([]);
		expect(keptBy('dan', 'member', [mods, fans])).toEqual([]);
	});
});

describe('directTags', () => {
	const order = ['t2', 'admin', 'mod', 'author', 't1', 't3'].map(tag);

	it('keeps the custom tags that exist, in settings order', () => {
		expect(directTags(['t1', 't2'], order)).toEqual(['t2', 't1']);
	});

	it('drops built-ins, unknown keys and duplicates', () => {
		expect(directTags(['mod', 'tgone0000', 't3', 'author', 't3', 'admin'], order)).toEqual(['t3']);
		expect(directTags([], order)).toEqual([]);
	});
});

describe('groupNames', () => {
	const FSI = String.fromCharCode(0x2068);
	const PDI = String.fromCharCode(0x2069);
	const named = (key: string, en: string, ar: string): MemberGroup => ({
		...group(key, [], 'moderator'),
		name: { en, ar }
	});

	it('lists the names in the UI language, each isolated, with the locale comma', () => {
		const gs = [named('g1', 'Mod team', 'فريق الإشراف'), named('g2', 'Helpers', '')];
		expect(groupNames(gs, 'en')).toBe(`${FSI}Mod team${PDI}, ${FSI}Helpers${PDI}`);
		expect(groupNames(gs, 'ar')).toBe(`${FSI}فريق الإشراف${PDI}، ${FSI}Helpers${PDI}`);
	});

	it('falls back to the key of a group without a name', () => {
		expect(groupNames([named('gabc12345', '', '')], 'en')).toBe(`${FSI}gabc12345${PDI}`);
	});
});

describe('roleChanges (R17: the repair says when it changed a role)', () => {
	it('lists the people whose role the repair changed, with the role they hold now', () => {
		const before = [user('bob', 'member'), user('amy', 'moderator'), user('eve', 'member')];
		const after = [user('bob', 'moderator'), user('amy', 'moderator'), user('zed', 'member')];
		expect(roleChanges(before, after)).toEqual([
			{ user: after[0], from: 'member', to: 'moderator' }
		]);
	});

	it('leaves out people who failed, and people missing after', () => {
		const before = [user('bob', 'member'), user('cy', 'member')];
		const after = [user('bob', 'moderator'), user('cy', 'moderator')];
		expect(roleChanges(before, after, ['cy']).map((c) => c.user.shortname)).toEqual(['bob']);
		expect(roleChanges(before, [])).toEqual([]);
	});
});

const def = (
	key: string,
	name: CustomRole['name'],
	over: Partial<CustomRole> = {}
): CustomRole => ({
	key,
	name,
	description: {},
	powers: {},
	applied: {},
	...over
});

describe('customRolesFromGroups', () => {
	const defs = [
		def('ralpha001', { en: 'Editors' }),
		def('rbravo001', { ar: 'مراجعون' }),
		def('rcharl001', { en: 'Gone' }, { retired: true }),
		def('rdelta001', { en: 'Pending' }, { applied: null })
	];
	const g = (key: string, members: string[], custom: string[]): MemberGroup => ({
		...group(key, members, null),
		custom_roles: custom
	});

	it("lists live roles from the person's groups, with the group", () => {
		const a = g('ga', ['sam'], ['rbravo001', 'ralpha001']);
		const b = g('gb', ['sam', 'lee'], ['ralpha001']);
		const c = g('gc', ['lee'], ['rbravo001']);
		const out = customRolesFromGroups('sam', [a, b, c], defs);
		expect(out.map((r) => [r.key, r.group.key])).toEqual([
			['ralpha001', 'ga'],
			['ralpha001', 'gb'],
			['rbravo001', 'ga']
		]);
	});

	it('leaves out retired, not applied and undefined roles', () => {
		const a = g('ga', ['sam'], ['rcharl001', 'rdelta001', 'runknown1']);
		expect(customRolesFromGroups('sam', [a], defs)).toEqual([]);
	});

	it('keeps a role named only in Arabic, and labels it with its name', () => {
		const a = g('ga', ['sam'], ['rbravo001']);
		const [r] = customRolesFromGroups('sam', [a], defs);
		expect(r.key).toBe('rbravo001');
		expect(customRoleLabel(defs[1], 'en')).toContain('مراجعون');
		expect(customRoleLabel(defs[0], 'ar')).toContain('Editors');
		expect(customRoleLabel(def('rempty001', {}), 'en')).toContain('rempty001');
	});
});

describe('inRoleOrder', () => {
	it('sorts by definition order, unknown keys last, each once', () => {
		const defs = [def('rbbbbbbb1', {}), def('raaaaaaa1', {})];
		expect(inRoleOrder(['raaaaaaa1', 'rzzzzzzz1', 'rbbbbbbb1', 'raaaaaaa1'], defs)).toEqual([
			'rbbbbbbb1',
			'raaaaaaa1',
			'rzzzzzzz1'
		]);
	});
});
