import { describe, expect, it } from 'vitest';
import { ROLE_SCOPES_MAX, accessFor, catOf, scopeOf, type CategoryRef } from './access';
import { REPLY_TIERS, TIER_KEYS } from './tiers';
import type { Category, CustomRole, ForumRole, Power, TierKey } from './types';

const SPACE = 'ittest';
const ROLES: ForumRole[] = ['anonymous', 'member', 'moderator', 'admin'];

const cat = (key: string, tier: TierKey): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order: 0,
	parent: null,
	post_types: [],
	tier
});
// cats: p pub, m mem, s staff, f priv, g priv
const CATS = [
	cat('p', 'pub'),
	cat('m', 'mem'),
	cat('s', 'staff'),
	cat('f', 'priv'),
	cat('g', 'priv')
];
const F: CategoryRef = { key: 'f', tier: 'priv' };
const G: CategoryRef = { key: 'g', tier: 'priv' };
const S: CategoryRef = { key: 's', tier: 'staff' };
const M: CategoryRef = { key: 'm', tier: 'mem' };
const P: CategoryRef = { key: 'p', tier: 'pub' };

const def = (key: string, applied: Record<string, Power> | null, retired = false): CustomRole => ({
	key,
	name: { en: key },
	description: {},
	powers: applied ?? {},
	applied,
	...(retired ? { retired: true as const } : {})
});
const roleOf = (key: string) => `${SPACE}_cr_${key}`;

function acc(
	role: ForumRole,
	o: {
		requireLogin?: boolean;
		roles?: string[];
		defs?: CustomRole[];
		categories?: Category[];
	} = {}
) {
	return accessFor({
		space: SPACE,
		role,
		accountRoles: o.roles ?? [],
		customRoles: o.defs ?? [],
		categories: o.categories ?? CATS,
		requireLogin: o.requireLogin ?? false
	});
}

describe('accessFor: base roles', () => {
	it("without custom roles, each base role gets today's tiers as scopes and no extra request", () => {
		expect(acc('anonymous').scopes).toEqual(['/c/pub', '/c/pubreply', '/c/pubstaff']);
		expect(acc('anonymous', { requireLogin: true }).scopes).toEqual([]);
		expect(acc('member').scopes).toEqual([
			'/c/pub',
			'/c/pubreply',
			'/c/pubstaff',
			'/c/mem',
			'/c/memreply',
			'/c/memstaff'
		]);
		expect(acc('member', { requireLogin: true }).scopes).toEqual([
			'/c/pub',
			'/c/pubreply',
			'/c/pubstaff',
			'/c/mem',
			'/c/memreply',
			'/c/memstaff'
		]);
		expect(acc('moderator').scopes).toEqual([
			'/c/pub',
			'/c/pubreply',
			'/c/pubstaff',
			'/c/mem',
			'/c/memreply',
			'/c/memstaff',
			'/c/staff'
		]);
		expect(acc('admin').scopes).toEqual([
			'/c/pub',
			'/c/pubreply',
			'/c/pubstaff',
			'/c/mem',
			'/c/memreply',
			'/c/memstaff',
			'/c/staff',
			'/c/priv'
		]);
		for (const r of ROLES) {
			const a = acc(r);
			expect(a.tiers.map((t) => `/c/${t}`)).toEqual(a.scopes);
			expect(a.overflow).toEqual([]);
			expect(a.held).toEqual([]);
		}
	});

	// [read, reply/start, interact, moderate] per tier, in TIER_KEYS order
	const T = true;
	const _ = false;
	const TABLE: Record<
		ForumRole,
		Record<Exclude<TierKey, 'pubreply' | 'memreply'>, [boolean, boolean, boolean, boolean]>
	> = {
		anonymous: {
			pub: [T, _, _, _],
			pubstaff: [T, _, _, _],
			mem: [_, _, _, _],
			memstaff: [_, _, _, _],
			staff: [_, _, _, _],
			priv: [_, _, _, _]
		},
		member: {
			pub: [T, T, T, _],
			pubstaff: [T, _, T, _],
			mem: [T, T, T, _],
			memstaff: [T, _, T, _],
			staff: [_, _, _, _],
			priv: [_, _, _, _]
		},
		moderator: {
			pub: [T, T, T, T],
			pubstaff: [T, T, T, T],
			mem: [T, T, T, T],
			memstaff: [T, T, T, T],
			staff: [T, T, T, T],
			priv: [_, _, _, _]
		},
		admin: {
			pub: [T, T, T, T],
			pubstaff: [T, T, T, T],
			mem: [T, T, T, T],
			memstaff: [T, T, T, T],
			staff: [T, T, T, T],
			priv: [T, T, T, T]
		}
	};

	it.each(ROLES)(
		'%s: canRead/canReply/canStart/canInteract/canModerate per tier match the base rules',
		(role) => {
			const a = acc(role);
			for (const tier of TIER_KEYS.filter(
				(t) => !REPLY_TIERS.includes(t)
			) as (keyof (typeof TABLE)[ForumRole])[]) {
				const c = { key: 'x', tier };
				const [read, post, interact, moderate] = TABLE[role][tier];
				expect(
					[a.canRead(c), a.canReply(c), a.canStart(c), a.canInteract(c), a.canModerate(c)],
					`${role} in ${tier}`
				).toEqual([read, post, post, interact, moderate]);
				expect(a.level(c)).toBeNull();
			}
		}
	);

	it('a visitor reads nothing when the forum requires a sign-in', () => {
		const a = acc('anonymous', { requireLogin: true });
		for (const tier of TIER_KEYS) expect(a.canRead({ key: 'x', tier })).toBe(false);
		expect(a.tiers).toEqual([]);
	});
});

describe('accessFor: a suspended member (feature 7)', () => {
	it('reads what a member reads, and may write, react or moderate nowhere', () => {
		const a = accessFor({
			space: SPACE,
			role: 'member',
			accountRoles: [`${SPACE}_suspended`],
			customRoles: [def('rk1', { p: 'moderate' })],
			categories: CATS,
			requireLogin: false,
			suspended: true
		});
		const m = acc('member');
		expect(a.tiers).toEqual(m.tiers);
		expect(a.scopes).toEqual(m.scopes);
		for (const c of [P, M, S, F]) {
			expect(a.canRead(c)).toBe(m.canRead(c));
			expect(a.canReply(c)).toBe(false);
			expect(a.canStart(c)).toBe(false);
			expect(a.canInteract(c)).toBe(false);
			expect(a.canModerate(c)).toBe(false);
		}
		expect(a.moderatesAny).toBe(false);
	});
});

describe('accessFor: members reply levels', () => {
	const cats = [cat('pr', 'pubreply'), cat('mr', 'memreply')];
	const PR: CategoryRef = { key: 'pr', tier: 'pubreply' };
	const MR: CategoryRef = { key: 'mr', tier: 'memreply' };

	it('a member reads, replies and reacts but does not start threads', () => {
		const a = acc('member', { categories: cats });
		for (const c of [PR, MR]) {
			expect([a.canRead(c), a.canReply(c), a.canStart(c), a.canInteract(c)]).toEqual([
				true,
				true,
				false,
				true
			]);
		}
	});
	it('staff start threads there', () => {
		const a = acc('moderator', { categories: cats });
		expect([a.canStart(PR), a.canStart(MR)]).toEqual([true, true]);
	});
	it('a member with a custom role at start on the category may start', () => {
		const RA = 'ra0000000';
		const a = acc('member', {
			categories: cats,
			roles: [roleOf(RA)],
			defs: [def(RA, { pr: 'start' })]
		});
		expect(a.canStart(PR)).toBe(true);
		expect(a.canStart(MR)).toBe(false);
	});
});

describe('accessFor: custom roles', () => {
	const RA = 'ra0000000';
	const RB = 'rb0000000';

	it('a held role adds category scopes outside whole tiers only', () => {
		const with_ = { roles: [roleOf(RA)], defs: [def(RA, { m: 'read', s: 'read', f: 'reply' })] };
		expect(acc('member', with_).scopes).toEqual([
			'/c/pub',
			'/c/pubreply',
			'/c/pubstaff',
			'/c/mem',
			'/c/memreply',
			'/c/memstaff',
			'/c/staff/s',
			'/c/priv/f'
		]);
		expect(acc('moderator', with_).scopes.at(-1)).toBe('/c/priv/f');
		expect(acc('moderator', with_).scopes).toHaveLength(8);
		expect(acc('admin', with_).scopes).toHaveLength(8);
		const a = acc('member', with_);
		expect(a.held).toEqual([RA]);
		expect([
			a.canRead(F),
			a.canReply(F),
			a.canStart(F),
			a.canInteract(F),
			a.canModerate(F)
		]).toEqual([true, true, false, true, false]);
		// a category the role doesn't name stays as the base role has it
		expect([a.canRead(G), a.canInteract(G)]).toEqual([false, false]);
		// in a staff-posting tier, read through a role gives reading and reacting, not posting
		expect([a.canRead(S), a.canReply(S), a.canInteract(S)]).toEqual([true, false, true]);
	});

	it('an account without the member role still has what its roles grant (as dmart does)', () => {
		const a = acc('anonymous', {
			requireLogin: true,
			roles: [roleOf(RA)],
			defs: [def(RA, { f: 'read' })]
		});
		expect(a.scopes).toEqual(['/c/priv/f']);
		expect(a.canRead(F)).toBe(true);
	});

	it('level comes from applied, never from unapplied powers; the highest held role wins', () => {
		const pending: CustomRole = { ...def(RA, { f: 'read' }), powers: { f: 'moderate', g: 'read' } };
		const a = acc('member', { roles: [roleOf(RA)], defs: [pending] });
		expect(a.level(F)).toBe('read');
		expect(a.canModerate(F)).toBe(false);
		expect(a.canRead(G)).toBe(false);
		expect(a.scopes).not.toContain('/c/priv/g');

		const b = acc('member', {
			roles: [roleOf(RA), roleOf(RB)],
			defs: [def(RA, { f: 'read', s: 'start' }), def(RB, { f: 'start', s: 'reply' })]
		});
		expect(b.level(F)).toBe('start');
		expect(b.level(S)).toBe('start');
		expect([b.canReply(F), b.canStart(F), b.canModerate(F)]).toEqual([true, true, false]);
		expect(b.held).toEqual([RA, RB]);
		// a ceiling is admin bookkeeping only: it never grants
		const ceiling: CustomRole = { ...def(RA, { f: 'read' }), ceiling: { f: 'moderate' } };
		expect(acc('member', { roles: [roleOf(RA)], defs: [ceiling] }).level(F)).toBe('read');
	});

	it('retired, undefined and never-applied roles are ignored', () => {
		const a = acc('member', {
			roles: [
				roleOf(RA), // retired
				roleOf(RB), // never applied
				roleOf('rc0000000'), // no definition
				'ittest_cr_bad', // not a key
				`other_cr_${RA}`, // another space's
				`${SPACE}_member`
			],
			defs: [def(RA, { f: 'read' }, true), { ...def(RB, null), powers: { f: 'moderate' } }]
		});
		expect(a.held).toEqual([]);
		expect(a.scopes).toEqual([
			'/c/pub',
			'/c/pubreply',
			'/c/pubstaff',
			'/c/mem',
			'/c/memreply',
			'/c/memstaff'
		]);
		expect([a.canRead(F), a.level(F)]).toEqual([false, null]);
		expect(a.moderatesAny).toBe(false);
	});

	it('a role applied with no categories is held and grants nothing', () => {
		const a = acc('member', { roles: [roleOf(RA)], defs: [def(RA, {})] });
		expect(a.held).toEqual([RA]);
		expect(a.scopes).toEqual([
			'/c/pub',
			'/c/pubreply',
			'/c/pubstaff',
			'/c/mem',
			'/c/memreply',
			'/c/memstaff'
		]);
	});

	it('canModerate: admin everywhere, built-in moderator everywhere but priv, a role at moderate in its categories', () => {
		const admin = acc('admin');
		expect([P, M, S, F, G].every((c) => admin.canModerate(c))).toBe(true);
		const mod = acc('moderator');
		expect([P, M, S].every((c) => mod.canModerate(c))).toBe(true);
		expect([mod.canModerate(F), mod.canModerate(G)]).toEqual([false, false]);
		const modRole = acc('moderator', { roles: [roleOf(RA)], defs: [def(RA, { f: 'moderate' })] });
		expect([modRole.canModerate(F), modRole.canModerate(G)]).toEqual([true, false]);
		const member = acc('member', {
			roles: [roleOf(RA)],
			defs: [def(RA, { f: 'moderate', p: 'start' })]
		});
		expect([member.canModerate(F), member.canModerate(P), member.canModerate(M)]).toEqual([
			true,
			false,
			false
		]);
		expect([member.canRead(F), member.canReply(F), member.canStart(F)]).toEqual([true, true, true]);
		expect(member.moderated).toEqual(['f']);
	});

	it('moderatesAny and scoped: built-in staff (not scoped), a role at moderate (scoped), neither', () => {
		for (const r of ['moderator', 'admin'] as const) {
			const a = acc(r);
			expect([a.moderatesAny, a.scoped]).toEqual([true, false]);
		}
		expect(acc('moderator').moderated).toEqual(['p', 'm', 's']);
		expect(acc('admin').moderated).toEqual(['p', 'm', 's', 'f', 'g']);
		const scoped = acc('member', {
			roles: [roleOf(RA)],
			defs: [def(RA, { g: 'moderate', m: 'moderate', f: 'read' })]
		});
		expect([scoped.moderatesAny, scoped.scoped]).toEqual([true, true]);
		expect(scoped.moderated).toEqual(['m', 'g']); // category order
		const reader = acc('member', { roles: [roleOf(RA)], defs: [def(RA, { f: 'start' })] });
		expect([reader.moderatesAny, reader.scoped, reader.moderated]).toEqual([false, false, []]);
		// a moderated key with no category left moderates nothing
		const gone = acc('member', { roles: [roleOf(RA)], defs: [def(RA, { gone: 'moderate' })] });
		expect([gone.moderatesAny, gone.scoped]).toEqual([false, false]);
	});

	it(`at most ${ROLE_SCOPES_MAX} extra scopes in category order; the rest go to overflow and stay readable`, () => {
		// 18 private categories, listed in an order that is not their keys' order
		const keys = Array.from({ length: 18 }, (_, i) => `k${String(17 - i).padStart(2, '0')}`);
		const cats = [cat('p', 'pub'), ...keys.map((k) => cat(k, 'priv'))];
		const a = acc('member', {
			categories: cats,
			roles: [roleOf(RA)],
			defs: [def(RA, Object.fromEntries(keys.map((k) => [k, 'read' as Power])))]
		});
		expect(a.scopes).toEqual([
			'/c/pub',
			'/c/pubreply',
			'/c/pubstaff',
			'/c/mem',
			'/c/memreply',
			'/c/memstaff',
			...keys.slice(0, ROLE_SCOPES_MAX).map((k) => `/c/priv/${k}`)
		]);
		expect(a.overflow).toEqual(keys.slice(ROLE_SCOPES_MAX));
		expect(a.overflow).toEqual(['k01', 'k00']);
		for (const k of a.overflow) expect(a.canRead({ key: k, tier: 'priv' })).toBe(true);
	});
});

describe('catOf and scopeOf', () => {
	it("catOf is a thread's category", () => {
		expect(catOf({ category: 'f', tier: 'priv' })).toEqual({ key: 'f', tier: 'priv' });
	});

	it('scopeOf finds the scope holding a subpath, by whole segments', () => {
		const scopes = ['/c/pub', '/c/mem', '/c/priv/f'];
		expect(scopeOf('/c/pub/general', scopes)).toBe('/c/pub');
		expect(scopeOf('c/pub/general/t1', scopes)).toBe('/c/pub');
		expect(scopeOf('/c/priv/f', scopes)).toBe('/c/priv/f');
		expect(scopeOf('/c/priv/f/t1', scopes)).toBe('/c/priv/f');
		expect(scopeOf('/c/priv/ff', scopes)).toBeNull();
		expect(scopeOf('/c/pubstaff/news', scopes)).toBeNull();
		expect(scopeOf('/c/priv/g', scopes)).toBeNull();
	});
});
