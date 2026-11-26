import { MEMBER_PAYLOAD_TYPES } from './payloadTypes';
import { describe, expect, it } from 'vitest';
import {
	CUSTOM_LOG_ACTIONS,
	CUSTOM_ROLE_KEY,
	POWERS,
	ROLE_DESCRIPTION,
	ROLE_PERMISSIONS,
	buildRolePermissions,
	customPermissionName,
	customPermissionOf,
	customRoleKeyOf,
	customRoleName,
	isGrantableCategory,
	appliedNoneKeys,
	keyHeldByRole,
	maxPowers,
	parseCustomRoles,
	powerAtLeast,
	rolePermissionNames,
	roleStatus,
	samePowers,
	withoutCategory
} from './customRoles';
import { MOD_LOG_ACTIONS } from './moderationSchemas';
import { buildPermissions, type PermissionDef } from './permissions';
import type { CustomRole, Power } from './types';

const role = (powers: Record<string, Power>) => ({
	key: 'rk3j9x2ab',
	name: { en: 'Founders', ar: 'المؤسسون' },
	powers
});
const allTiers = (k: string) =>
	['pub', 'pubreply', 'pubstaff', 'mem', 'memreply', 'memstaff', 'staff', 'priv'].map(
		(t) => `c/${t}/${k}`
	);
/** out.permissions keyed by the name's last segment (read, interact, reply, start, mod, reports). */
const byPower = (out: { permissions: PermissionDef[] }): Record<string, PermissionDef> =>
	Object.fromEntries(out.permissions.map((p) => [p.shortname.split('_').pop()!, p]));

describe('powers', () => {
	it('form a ladder: read < reply < start < moderate', () => {
		expect(POWERS).toEqual(['read', 'reply', 'start', 'moderate']);
		expect(powerAtLeast('moderate', 'read')).toBe(true);
		expect(powerAtLeast('start', 'reply')).toBe(true);
		expect(powerAtLeast('reply', 'reply')).toBe(true);
		expect(powerAtLeast('reply', 'start')).toBe(false);
		expect(powerAtLeast('read', 'moderate')).toBe(false);
		expect(powerAtLeast(null, 'read')).toBe(false);
		expect(powerAtLeast(undefined, 'read')).toBe(false);
	});
});

describe('names', () => {
	it('role <space>_cr_<key>, permissions <space>_crp_<key>_<power>', () => {
		expect(customRoleName('montada', 'rk3j9x2ab')).toBe('montada_cr_rk3j9x2ab');
		expect(customPermissionName('montada', 'rk3j9x2ab', 'reports')).toBe(
			'montada_crp_rk3j9x2ab_reports'
		);
		expect(ROLE_PERMISSIONS).toEqual([
			'read',
			'interact',
			'reply',
			'start',
			'mod',
			'reports',
			'log',
			'replies'
		]);
		expect(CUSTOM_ROLE_KEY.test('rk3j9x2ab')).toBe(true);
		for (const k of ['k3j9x2abc', 'rk3j9x2a', 'rk3j9x2abc', 'rK3j9x2ab', 'r_3j9x2ab'])
			expect(CUSTOM_ROLE_KEY.test(k), k).toBe(false);
	});
	it('customRoleKeyOf: only <space>_cr_ + a valid key', () => {
		expect(customRoleKeyOf('montada_cr_rk3j9x2ab', 'montada')).toBe('rk3j9x2ab');
		for (const r of [
			'montada_cr_member',
			'other_cr_rk3j9x2ab',
			'montada_cr_rk3j9x2abc',
			'montada_member'
		])
			expect(customRoleKeyOf(r, 'montada')).toBeNull();
	});
	it('the role description is fixed, in both languages', () => {
		expect(ROLE_DESCRIPTION.en).toBe('Managed by the forum admin; change it there');
		expect(ROLE_DESCRIPTION.ar).toMatch(/[؀-ۿ]/);
		expect(ROLE_DESCRIPTION.ar).not.toMatch(/[a-z]/i);
	});
});

describe('buildRolePermissions', () => {
	it('one permission per power with categories, and a role listing exactly them', () => {
		const { permissions, role: r } = buildRolePermissions(
			'montada',
			role({ a: 'read', b: 'reply', c: 'start', d: 'moderate' })
		);
		expect(permissions.map((p) => p.shortname)).toEqual(
			['read', 'interact', 'reply', 'start', 'mod', 'reports', 'log', 'replies'].map(
				(x) => `montada_crp_rk3j9x2ab_${x}`
			)
		);
		expect(r).toMatchObject({
			shortname: 'montada_cr_rk3j9x2ab',
			permissions: permissions.map((p) => p.shortname),
			grantable_by: ['montada_admin'],
			is_active: true,
			displayname: { en: 'Founders', ar: 'المؤسسون' }
		});
		expect(r.description.en).toBe('Managed by the forum admin; change it there');
		expect(r.description).toEqual(ROLE_DESCRIPTION);
	});

	it('read and interact list every category; reply, start, mod their exact level; eight tiers each, keys sorted', () => {
		const p = byPower(
			buildRolePermissions('montada', role({ d: 'moderate', b: 'reply', a: 'read', c: 'start' }))
		);
		expect(p.read.subpaths).toEqual({
			montada: [...allTiers('a'), ...allTiers('b'), ...allTiers('c'), ...allTiers('d')]
		});
		expect(p.interact.subpaths).toEqual(p.read.subpaths);
		expect([p.reply.subpaths, p.start.subpaths, p.mod.subpaths]).toEqual([
			{ montada: allTiers('b') },
			{ montada: allTiers('c') },
			{ montada: allTiers('d') }
		]);
		expect(p.reports.subpaths).toEqual({ montada: ['reports'] });
	});

	it('exact shapes', () => {
		const p = byPower(
			buildRolePermissions('montada', role({ a: 'read', b: 'reply', c: 'start', d: 'moderate' }))
		);
		expect(p.read).toMatchObject({
			resource_types: ['content', 'folder', 'reaction', 'media', 'json'],
			actions: ['view', 'query'],
			conditions: [],
			restricted_fields: []
		});
		expect(p.interact).toMatchObject({
			resource_types: ['reaction', 'media', 'json'],
			actions: ['create'],
			conditions: [],
			restricted_fields: ['tags', 'acl']
		});
		expect(p.reply).toMatchObject({
			resource_types: ['content'],
			actions: ['create'],
			conditions: [],
			allowed_fields_values: {
				'payload.schema_shortname': ['reply'],
				'payload.content_type': ['json']
			},
			restricted_fields: [
				'payload.body.pinned',
				'payload.body.locked',
				'payload.body.duplicate_of',
				'payload.body.duplicate_locked',
				'payload.body.slow_mode_seconds',
				'payload.body.closed_reason',
				'payload.body.closed_days',
				'tags',
				'acl'
			]
		});
		expect(p.start).toMatchObject({
			resource_types: ['content'],
			actions: ['create'],
			conditions: [],
			restricted_fields: [
				'payload.body.pinned',
				'payload.body.locked',
				'payload.body.duplicate_of',
				'payload.body.duplicate_locked',
				'payload.body.slow_mode_seconds',
				'payload.body.closed_reason',
				'payload.body.closed_days',
				'tags',
				'acl'
			]
		});
		expect(p.start.allowed_fields_values).toEqual({ 'payload.content_type': ['json'] });
		expect(p.mod).toMatchObject({
			resource_types: ['content', 'reaction', 'media', 'json'],
			actions: ['view', 'query', 'create', 'update', 'delete', 'unlock'],
			conditions: [],
			restricted_fields: ['acl']
		});
		expect(p.reports).toMatchObject({
			resource_types: ['content'],
			actions: ['view', 'query', 'update'],
			conditions: [],
			restricted_fields: ['acl'],
			filter_fields_values: '@payload.body.category:d'
		});
		// the moderation log: append only, its own categories, never a private entry, and only
		// the actions the role itself can take (no trust_due, approve, warn…)
		expect(p.log).toMatchObject({
			subpaths: { montada: ['modlog'] },
			resource_types: ['content'],
			actions: ['create'],
			conditions: [],
			restricted_fields: ['tags', 'acl'],
			filter_fields_values:
				'@payload.body.private:false @payload.body.category:d ' +
				'@payload.body.action:pin|unpin|lock|unlock|move|delete|report_resolved|duplicate|not_duplicate'
		});
		expect(
			CUSTOM_LOG_ACTIONS.every((a) => (MOD_LOG_ACTIONS as readonly string[]).includes(a))
		).toBe(true);
		// the staff's saved replies (round 3): the whole library, as the built-in mod_replies
		expect(p.replies).toMatchObject({
			subpaths: { montada: ['staff_replies'] },
			resource_types: ['content'],
			actions: ['view', 'query', 'create', 'update', 'delete'],
			conditions: [],
			restricted_fields: ['tags', 'acl']
		});
		expect(p.replies.filter_fields_values).toBeUndefined();
		expect(p.replies.allowed_fields_values).toBeUndefined();
		for (const n of ['read', 'interact', 'reply', 'start', 'mod'])
			expect(p[n].filter_fields_values, n).toBeUndefined();
		for (const n of ['read', 'reports']) expect(p[n].allowed_fields_values, n).toBeUndefined();
		// what members may store goes for the roles too: files of the app's kinds only
		for (const n of ['interact', 'mod'])
			expect(p[n].allowed_fields_values, n).toEqual({
				'payload.content_type': [...MEMBER_PAYLOAD_TYPES]
			});
		// no custom permission writes folders
		for (const x of Object.values(p))
			if (x.resource_types.includes('folder'))
				expect(x.actions, x.shortname).toEqual(['view', 'query']);
		// every one that writes refuses an acl
		for (const x of Object.values(p))
			if (x.actions.some((a) => a === 'create' || a === 'update'))
				expect(x.restricted_fields, x.shortname).toContain('acl');
	});

	it('the reports filter is the sorted alternation of the Moderate categories', () => {
		expect(
			byPower(
				buildRolePermissions('montada', role({ z_b: 'moderate', a_1: 'moderate', m: 'start' }))
			).reports.filter_fields_values
		).toBe('@payload.body.category:a_1|z_b');
	});

	it('a power without categories has no permission (an empty reports filter would open every report)', () => {
		expect(
			buildRolePermissions('montada', role({ a: 'read' })).permissions.map((p) =>
				p.shortname.split('_').pop()
			)
		).toEqual(['read', 'interact']);
		expect(buildRolePermissions('montada', role({}))).toMatchObject({
			permissions: [],
			role: { permissions: [] }
		});
	});

	it("names fit dmart's 64 characters: a 41-character space fits, 42 is refused", () => {
		const all = role({ a: 'read', b: 'reply', c: 'start', d: 'moderate' });
		const fits = buildRolePermissions('s'.repeat(41), all);
		const names = [fits.role.shortname, ...fits.permissions.map((p) => p.shortname)];
		expect(Math.max(...names.map((n) => n.length))).toBe(64);
		for (const n of names) expect(n).toMatch(/^[a-z0-9_]{1,64}$/);
		expect(() => buildRolePermissions('s'.repeat(42), all)).toThrow('roles.err_space_too_long');
		expect(() => buildRolePermissions('s'.repeat(42), role({}))).toThrow(
			'roles.err_space_too_long'
		);
	});

	it('refuses a bad role key, category key or power (it would name other subpaths)', () => {
		expect(() => buildRolePermissions('montada', { ...role({}), key: 'x' })).toThrow();
		// '' would grant the whole tier; dmart resolves __current_user__ to the caller
		for (const k of [
			'',
			'a/b',
			'A',
			'..',
			'c/priv',
			'__current_user__',
			'__all_subpaths__',
			'__current_user__owner__',
			'x__current_user__',
			'a__b'
		])
			expect(() => buildRolePermissions('montada', role({ [k]: 'read' })), k).toThrow();
		expect(() =>
			buildRolePermissions('montada', role({ a: 'admin' as unknown as Power }))
		).toThrow();
	});

	it('does not share the name object with the definition', () => {
		const def = role({ a: 'read' });
		const out = buildRolePermissions('montada', def);
		expect(out.role.displayname).toEqual(def.name);
		expect(out.role.displayname).not.toBe(def.name);
	});

	// The limits are copies of the base grants' (permissions.ts): a field a base member grant
	// restricts and a role's grant doesn't would let a role holder do what members can't.
	it("keeps at least the base member grants' field limits: reply and start ⊇ member_post, interact ⊇ member_interact", () => {
		const base = Object.fromEntries(buildPermissions('montada').map((p) => [p.shortname, p]));
		const p = byPower(buildRolePermissions('montada', role({ a: 'reply', b: 'start' })));
		const limits = (d: PermissionDef | undefined) => d?.restricted_fields ?? [];
		const memberPost = limits(base.montada_member_post);
		const memberInteract = limits(base.montada_member_interact);
		expect(memberPost.length).toBeGreaterThan(0);
		expect(memberInteract.length).toBeGreaterThan(0);
		expect(limits(p.reply)).toEqual(expect.arrayContaining(memberPost));
		expect(limits(p.start)).toEqual(expect.arrayContaining(memberPost));
		expect(limits(p.interact)).toEqual(expect.arrayContaining(memberInteract));
	});
});

describe('parseCustomRoles', () => {
	const ok = {
		key: 'rk3j9x2ab',
		name: { en: 'Founders', ar: 'المؤسسون' },
		description: { en: 'The founding team' },
		powers: { a: 'read', b: 'moderate' },
		applied: { a: 'read' }
	};

	it('bad and duplicate keys dropped, unknown powers dropped, missing applied is null, {} stays {}, retired only when true', () => {
		const out = parseCustomRoles([
			ok,
			{ ...ok, name: { en: 'Second' } }, // duplicate key: the first wins
			{ ...ok, key: 'founders' }, // not a role key
			{ ...ok, key: 'rk3j9x2abc' },
			{ ...ok, key: 42 },
			null,
			'rzzzzzzzz',
			{
				key: 'r00000000',
				name: { en: 'Mods', fr: 'x' },
				powers: { a: 'moderate', b: 'admin', c: 'start', 'd/e': 'read', '': 'read' }
			},
			{ key: 'r11111111', name: {}, powers: {}, applied: {}, retired: true },
			{ key: 'r22222222', name: {}, powers: {}, applied: null, retired: false },
			{ key: 'r33333333', name: 'x', description: 7, powers: 'read', applied: [], retired: 'yes' }
		]);
		expect(out.map((r) => r.key)).toEqual([
			'rk3j9x2ab',
			'r00000000',
			'r11111111',
			'r22222222',
			'r33333333'
		]);
		expect(out[0]).toEqual({ ...ok, powers: { a: 'read', b: 'moderate' } });
		expect(out[1]).toEqual({
			key: 'r00000000',
			name: { en: 'Mods' },
			description: {},
			powers: { a: 'moderate', c: 'start' },
			applied: null
		});
		expect(out[2]).toEqual({
			key: 'r11111111',
			name: {},
			description: {},
			powers: {},
			applied: {},
			retired: true
		});
		expect(out[3]).toEqual({
			key: 'r22222222',
			name: {},
			description: {},
			powers: {},
			applied: null
		});
		expect(out[3]).not.toHaveProperty('retired');
		expect(out[4]).toEqual({
			key: 'r33333333',
			name: {},
			description: {},
			powers: {},
			applied: null
		});
	});

	it('a missing applied is {} for a role listed in applied_none (dmart 1.7.14+ leaves a stored {} out)', () => {
		const { applied: _applied, ...stored } = ok;
		void _applied;
		const [listed, other] = parseCustomRoles(
			[stored, { ...stored, key: 'rk3j9x2ac' }],
			['rk3j9x2ab']
		);
		expect(listed.applied).toEqual({});
		expect(other.applied).toBeNull();
	});

	it('a stored applied map wins over applied_none, and a malformed list is none', () => {
		expect(parseCustomRoles([ok], ['rk3j9x2ab'])[0].applied).toEqual({ a: 'read' });
		const { applied: _applied, ...stored } = ok;
		void _applied;
		for (const bad of [undefined, null, 'rk3j9x2ab', {}, [3]])
			expect(parseCustomRoles([stored], bad)[0].applied).toBeNull();
	});

	it('applied drops unknown powers too', () => {
		const [r] = parseCustomRoles([{ ...ok, applied: { a: 'read', b: 'owner', c: 'reply' } }]);
		expect(r.applied).toEqual({ a: 'read', c: 'reply' });
	});

	it('anything but an array is no roles', () => {
		for (const raw of [undefined, null, {}, 'x', 3]) expect(parseCustomRoles(raw)).toEqual([]);
	});

	it('drops category keys of dmart’s magic-word shape (__x__), __proto__ included', () => {
		const [r] = parseCustomRoles([
			{
				...ok,
				powers: JSON.parse('{"__proto__":"read","__current_user__":"read","a":"start"}'),
				applied: JSON.parse('{"__all_subpaths__":"read","a":"start"}')
			}
		]);
		expect(r.powers).toEqual({ a: 'start' });
		expect(r.applied).toEqual({ a: 'start' });
		expect(Object.getPrototypeOf(r.powers)).toBe(Object.prototype);
	});
});

const def = (key: string, over: Partial<CustomRole> = {}): CustomRole => ({
	key,
	name: { en: key },
	description: {},
	powers: {},
	applied: null,
	...over
});

describe('appliedNoneKeys', () => {
	it('lists the roles applied with no categories, never the unapplied ones', () => {
		const roles = [
			def('r11111111', { applied: {} }),
			def('r22222222', { applied: null }),
			def('r33333333', { applied: { a: 'read' } }),
			def('r44444444', { applied: {}, retired: true })
		];
		expect(appliedNoneKeys(roles)).toEqual(['r11111111', 'r44444444']);
		expect(appliedNoneKeys([])).toEqual([]);
	});
});

describe('roleStatus', () => {
	it('retired → deleting; applied null or different from powers → not_applied; otherwise applied', () => {
		const p = { a: 'read', b: 'moderate' } as const;
		expect(roleStatus(def('r11111111', { powers: p, applied: p, retired: true }))).toBe('deleting');
		expect(roleStatus(def('r11111111', { powers: p, applied: null }))).toBe('not_applied');
		expect(roleStatus(def('r11111111', { powers: p, applied: { a: 'read' } }))).toBe('not_applied');
		expect(roleStatus(def('r11111111', { powers: p, applied: { a: 'read', b: 'start' } }))).toBe(
			'not_applied'
		);
		expect(roleStatus(def('r11111111', { powers: p, applied: { b: 'moderate', a: 'read' } }))).toBe(
			'applied'
		);
		// a role left with no categories, applied as such (Review Focus 3)
		expect(roleStatus(def('r11111111', { powers: {}, applied: {} }))).toBe('applied');
		expect(roleStatus(def('r11111111', { powers: {}, applied: null }))).toBe('not_applied');
	});

	it('samePowers: null is never the same; key order does not matter', () => {
		expect(samePowers(null, {})).toBe(false);
		expect(samePowers({}, {})).toBe(true);
		expect(samePowers({ a: 'read', b: 'reply' }, { b: 'reply', a: 'read' })).toBe(true);
		expect(samePowers({ a: 'read' }, { a: 'read', b: 'reply' })).toBe(false);
		expect(samePowers({ a: 'read', b: 'reply' }, { a: 'read' })).toBe(false);
		expect(samePowers({ a: 'read' }, { a: 'reply' })).toBe(false);
	});
});

describe('category changes', () => {
	it('withoutCategory drops the key from powers and leaves applied as it was', () => {
		const roles = [
			def('r11111111', { powers: { a: 'read', b: 'start' }, applied: { a: 'read', b: 'start' } }),
			def('r22222222', { powers: { b: 'moderate' }, applied: null }),
			def('r33333333', { powers: { c: 'read' }, applied: { a: 'read' }, retired: true })
		];
		const before = structuredClone(roles);
		const out = withoutCategory(roles, 'a');
		expect(out.map((r) => r.powers)).toEqual([{ b: 'start' }, { b: 'moderate' }, { c: 'read' }]);
		expect(out.map((r) => r.applied)).toEqual([{ a: 'read', b: 'start' }, null, { a: 'read' }]);
		expect(out[2].retired).toBe(true);
		expect(roles).toEqual(before); // pure
		expect(withoutCategory(roles, 'b').map((r) => r.powers)).toEqual([
			{ a: 'read' },
			{},
			{ c: 'read' }
		]);
	});

	it("keyHeldByRole: the key is in some role's applied, retired roles included; powers alone don't count", () => {
		const roles = [
			def('r11111111', { powers: { a: 'read' }, applied: null }),
			def('r22222222', { powers: {}, applied: { b: 'read' } }),
			def('r33333333', { powers: {}, applied: { c: 'start' }, retired: true })
		];
		expect(keyHeldByRole('a', roles)).toBe(false);
		expect(keyHeldByRole('b', roles)).toBe(true);
		expect(keyHeldByRole('c', roles)).toBe(true);
		expect(keyHeldByRole('d', roles)).toBe(false);
		expect(keyHeldByRole('toString', roles)).toBe(false);
		expect(keyHeldByRole('b', [])).toBe(false);
	});

	it('isGrantableCategory: a category key without __', () => {
		expect(isGrantableCategory('vip_room')).toBe(true);
		for (const k of ['__all_subpaths__', 'a__b', '', 'A', 'a-b'])
			expect(isGrantableCategory(k), k).toBe(false);
	});
});

describe('permission names', () => {
	it('customPermissionOf: only <space>_crp_ + a valid key + _ + a known power', () => {
		expect(customPermissionOf('montada_crp_rk3j9x2ab_reports', 'montada')).toEqual({
			key: 'rk3j9x2ab',
			power: 'reports'
		});
		for (const n of [
			'montada_crp_rk3j9x2ab_owner',
			'montada_crp_rk3j9x2ab',
			'montada_crp_rk3j9x2abc_read',
			'montadaxcrp_rk3j9x2ab_read',
			'other_crp_rk3j9x2ab_read',
			'montada_member_post'
		])
			expect(customPermissionOf(n, 'montada'), n).toBeNull();
	});

	it("rolePermissionNames are buildRolePermissions' names, in its order", () => {
		const cases: Record<string, Power>[] = [
			{},
			{ a: 'read' },
			{ a: 'reply' },
			{ a: 'start', b: 'read' },
			{ a: 'moderate' },
			{ a: 'read', b: 'reply', c: 'start', d: 'moderate' }
		];
		for (const powers of cases)
			expect(rolePermissionNames('montada', 'rk3j9x2ab', powers), JSON.stringify(powers)).toEqual(
				buildRolePermissions('montada', role(powers)).permissions.map((p) => p.shortname)
			);
	});
});

describe('ceiling: the most the server may grant while an apply is unfinished (ruling R7)', () => {
	it('roleStatus: not_applied while a ceiling is present, even when applied equals powers; retired stays deleting', () => {
		const p = { a: 'read' } as const;
		expect(
			roleStatus(def('r11111111', { powers: p, applied: p, ceiling: { a: 'read', x: 'start' } }))
		).toBe('not_applied');
		expect(roleStatus(def('r11111111', { powers: p, applied: p, ceiling: {} }))).toBe(
			'not_applied'
		);
		expect(roleStatus(def('r11111111', { powers: p, applied: p, ceiling: p, retired: true }))).toBe(
			'deleting'
		);
		expect(roleStatus(def('r11111111', { powers: p, applied: p }))).toBe('applied');
	});

	it("keyHeldByRole: the key is in some role's applied or ceiling, retired roles included", () => {
		const roles = [
			def('r11111111', { powers: {}, applied: { a: 'read' }, ceiling: { a: 'read', x: 'start' } }),
			def('r22222222', { powers: {}, applied: null, ceiling: { y: 'read' }, retired: true })
		];
		expect(keyHeldByRole('x', roles)).toBe(true);
		expect(keyHeldByRole('y', roles)).toBe(true);
		expect(keyHeldByRole('a', roles)).toBe(true);
		expect(keyHeldByRole('z', roles)).toBe(false);
	});

	it('withoutCategory leaves the ceiling as it was', () => {
		const [r] = withoutCategory(
			[def('r11111111', { powers: { x: 'start' }, applied: {}, ceiling: { x: 'start' } })],
			'x'
		);
		expect(r.powers).toEqual({});
		expect(r.ceiling).toEqual({ x: 'start' });
		expect(roleStatus(r)).toBe('not_applied');
	});

	it('maxPowers: each category at the higher of its two levels, pure', () => {
		const a = { a: 'read', b: 'moderate' } as const;
		const b = { a: 'start', c: 'reply' } as const;
		expect(maxPowers(a, b)).toEqual({ a: 'start', b: 'moderate', c: 'reply' });
		expect(maxPowers({}, {})).toEqual({});
		expect(a).toEqual({ a: 'read', b: 'moderate' });
	});

	it('parseCustomRoles keeps a ceiling (bad entries dropped) and leaves it out when missing or malformed', () => {
		const base = { key: 'r11111111', name: {}, description: {}, powers: {}, applied: {} };
		const [kept, none, bad, empty] = parseCustomRoles([
			{ ...base, ceiling: { a: 'read', b: 'owner', __x__: 'read' } },
			{ ...base, key: 'r22222222' },
			{ ...base, key: 'r33333333', ceiling: ['a'] },
			{ ...base, key: 'r44444444', ceiling: {} }
		]);
		expect(kept.ceiling).toEqual({ a: 'read' });
		expect(none).not.toHaveProperty('ceiling');
		expect(bad).not.toHaveProperty('ceiling');
		expect(empty.ceiling).toEqual({});
	});
});
