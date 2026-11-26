/* eslint-disable @typescript-eslint/no-explicit-any */
// Member tags bookkeeping against the dev dmart, run as a non-super forum admin (ittest_admin)
// in the default `ittest` space: role changes are management writes, which only the exempt
// forum admin roles may make. Every account this suite creates (and so every role it changes)
// is deleted in afterAll.
//
// dmart's `update` deep-merges into the stored body and drops keys sent as null, so these tests
// read the RAW stored bodies to prove that what the admin cleared (a member, a tag list, a
// group's role, a deleted tag's key) is really gone. They read them through dropEmpty, as dmart
// 1.7.14 and later return them (no "", null, [] or {}), and compare with what dropEmpty leaves of
// the expected body, so a cleared list reads the same on every dmart version.
//
// Custom roles: the role's dmart records are written as the global admin (putCustomRole, as
// Apply writes them) and its definition is stored through updateSettings; the bookkeeping then
// gives and takes it as the forum admin. Both are removed in afterAll.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL } = await import('./env');
	const space = process.env.ITTEST_SPACE ?? 'ittest';
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space })
	};
});
const me = vi.hoisted(() => ({ session: { user: null as { shortname: string } | null } }));
vi.mock('$lib/state/session.svelte', () => me);

/**
 * The real client, with one injectable fault: `fault.update(subpath, shortname)` true makes
 * that update fail without reaching dmart (a lost request), to test a write failing part-way.
 */
const fault = vi.hoisted(() => ({
	update: null as null | ((subpath: string, shortname: string) => boolean)
}));
vi.mock('$lib/dmart/client', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/dmart/client')>();
	return {
		...real,
		update: (...args: Parameters<typeof real.update>) =>
			fault.update?.(args[1], args[2])
				? Promise.reject(new real.DmartError('injected failure', 0, 'network'))
				: real.update(...args)
	};
});

import { putGroup } from '$lib/forum/admin/badgeData';
import { fetchBadgesStatus, markStale, reapplyAll, recalc } from '$lib/forum/admin/bookkeeping';
import { deleteGroup, getGroup, saveGroup } from '$lib/forum/admin/groups';
import { deleteMemberTag, saveMemberTag } from '$lib/forum/admin/memberTags';
import {
	getPerson,
	setDirectCustomRoles,
	setDirectTags,
	setOwnRole
} from '$lib/forum/admin/people';
import { currentSettings, updateSettings } from '$lib/forum/admin/settingsAdmin';
import { setBanned } from '$lib/forum/admin/users';
import { newKey } from '$lib/forum/badges/keys';
import { fetchBadges } from '$lib/forum/badges/public';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category, MemberGroup, MemberTag, Power } from '$lib/model/types';
import { runInstall } from '$lib/setup/installer';
import {
	SPACE,
	content,
	dropAllCustomRoles,
	freshForum,
	ittestInput,
	list,
	mk,
	putCustomRole,
	req,
	thread,
	useClient
} from './forum';
import { adminToken, api, dropEmpty, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let fa: U;
const everyone: string[] = [];

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

const T1 = 'titsponsr';
const T2 = 'titfoundr';
const T3 = 'titdoomed';
const tag = (key: string, en: string): MemberTag => ({
	key,
	builtin: false,
	name: { en, ar: en },
	color: '#7c3aed'
});

/** The stored account roles, read as the dmart global admin. */
async function rolesOf(name: string): Promise<string[]> {
	const res = await api(admin).query({
		space_name: 'management',
		subpath: '/users',
		filter_types: ['user'],
		filter_shortnames: [name],
		limit: 1
	});
	const rec = res.records?.find((r: any) => r.shortname === name);
	if (!rec) throw new Error(`no account ${name}`);
	return [...(rec.attributes.roles as string[])].sort();
}
const ladder = (r: 'member' | 'moderator' | 'admin') => rolesForForumRole(SPACE, r).sort();

/**
 * The raw stored payload body of `/<sub>/<name>` without its empty values (dropEmpty), or null
 * when there is no entry.
 */
async function raw(sub: string, name: string): Promise<any> {
	const res = await api(admin).entry(`content/${SPACE}/${sub}/${name}`);
	return res.status === 'failed' ? null : dropEmpty(res.payload?.body ?? null);
}

const groupOf = (key: string, over: Partial<MemberGroup>): MemberGroup => ({
	key,
	name: { en: key, ar: key },
	description: { en: '', ar: '' },
	members: [],
	tags: [],
	role: null,
	custom_roles: [],
	...over
});

/** A category only admins and the roles chosen read ("Only the roles I choose"). */
const PRIV: Category = {
	key: 'itbkpriv',
	name: { en: 'Insiders', ar: 'المطّلعون' },
	description: {},
	icon: 'lock',
	color: '#0369a1',
	order: 30,
	parent: null,
	post_types: ['discussion'],
	tier: 'priv'
};

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	// freshForum leaves the client as the global admin: the private category installs as it does
	await runInstall({ ...ittestInput(), categories: [PRIV] }, () => {});
	fa = await user('itkfa', rolesForForumRole(SPACE, 'admin'));
	useClient(fa.token);
	me.session.user = { shortname: fa.shortname };
	for (const t of [tag(T1, 'Sponsor'), tag(T2, 'Founder'), tag(T3, 'Doomed')])
		await saveMemberTag(t, { mode: 'create' });
}, 60_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
	await dropAllCustomRoles();
}, 60_000);

describe('member tags bookkeeping (real dmart)', () => {
	it('saveMemberTag stores custom tags after the built-ins (real settings schema)', async () => {
		const keys = (await currentSettings()).member_tags.map((t) => t.key);
		expect(keys).toEqual(['admin', 'mod', 'author', T1, T2, T3]);
	});

	it('one member through a Moderator group: role on and off, /badges written and deleted, own_role restored', async () => {
		const m = await user('itkm', rolesForForumRole(SPACE, 'member'));
		const g = groupOf('gitmods01', { members: [m.shortname], tags: [T1], role: 'moderator' });
		expect(await saveGroup(g, null, { mode: 'create' })).toEqual({ failed: [] });
		expect(await rolesOf(m.shortname)).toEqual(ladder('moderator'));
		expect(await raw('people', m.shortname)).toEqual(
			dropEmpty({
				own_role: 'member',
				tags: [],
				custom_roles: [],
				applied_role: 'moderator',
				applied_custom: []
			})
		);
		expect(await raw('badges', m.shortname)).toEqual({ tags: ['mod', T1] });
		// a member reads the badge through the public read
		useClient(m.token);
		try {
			expect((await fetchBadges([m.shortname, 'nobody_here'])).get(m.shortname)).toEqual([
				'mod',
				T1
			]);
		} finally {
			useClient(fa.token);
		}

		const off = { ...g, members: [] };
		expect(await saveGroup(off, g, { mode: 'edit' })).toEqual({ failed: [] });
		expect((await raw('groups', g.key)).members ?? []).toEqual([]); // R8: the removal persisted
		expect(await rolesOf(m.shortname)).toEqual(ladder('member'));
		expect(await raw('badges', m.shortname)).toBeNull();
		expect(await getPerson(m.shortname)).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: [],
			pending_role: null,
			pending_custom: null
		});
	});

	it("clearing a group's role (moderator → none) and emptying its tags persist", async () => {
		const m = await user('itkr', rolesForForumRole(SPACE, 'member'));
		const g = groupOf('gitrole01', { members: [m.shortname], tags: [T1, T2], role: 'moderator' });
		await saveGroup(g, null, { mode: 'create' });
		expect((await raw('groups', g.key)).role).toBe('moderator');
		expect(await rolesOf(m.shortname)).toEqual(ladder('moderator'));

		// names are objects, which dmart deep-merges: a cleared Arabic name must not survive
		const cleared = { ...g, tags: [], role: null, name: { en: 'Renamed' } };
		expect(await saveGroup(cleared, g, { mode: 'edit' })).toEqual({ failed: [] });
		const body = await raw('groups', g.key);
		expect(body.tags ?? []).toEqual([]);
		expect(body.role ?? null).toBeNull();
		expect(body.members).toEqual([m.shortname]);
		expect(body.name).toEqual({ en: 'Renamed' });
		expect(await getGroup(g.key)).toEqual({ ...cleared, name: { en: 'Renamed', ar: '' } });
		expect(await rolesOf(m.shortname)).toEqual(ladder('member'));
		expect(await raw('badges', m.shortname)).toBeNull();
		expect(await deleteGroup(g.key)).toEqual({ failed: [] });
		expect(await raw('groups', g.key)).toBeNull();
	});

	it('a group save never overwrites an existing group nor brings back a deleted one (R14)', async () => {
		const g = groupOf('gitr14001', { name: { en: 'Kept', ar: 'باقية' } });
		expect(await saveGroup(g, null, { mode: 'create' })).toEqual({ failed: [] });
		const twin = { ...g, name: { en: 'Twin', ar: '' } };
		await expect(saveGroup(twin, null, { mode: 'create' })).rejects.toThrow(
			'membertags.err_group_key_taken'
		);
		// the writes themselves, as when another tab acts between the save's read and its write
		await expect(putGroup(twin, 'create')).rejects.toThrow('membertags.err_group_key_taken');
		expect((await raw('groups', g.key)).name).toEqual({ en: 'Kept', ar: 'باقية' });

		expect(await deleteGroup(g.key)).toEqual({ failed: [] });
		await expect(saveGroup(g, g, { mode: 'edit' })).rejects.toThrow('membertags.err_group_gone');
		await expect(putGroup(g, 'edit')).rejects.toThrow('membertags.err_group_gone');
		expect(await raw('groups', g.key)).toBeNull();
	});

	it("a person's direct tags are set, then emptied (the empty list persists)", async () => {
		const m = await user('itkd', rolesForForumRole(SPACE, 'member'));
		expect(await setDirectTags(m.shortname, [T2, T1])).toEqual({ failed: [] });
		expect(await raw('people', m.shortname)).toEqual(
			dropEmpty({
				own_role: 'member',
				tags: [T2, T1],
				custom_roles: [],
				applied_role: 'member',
				applied_custom: []
			})
		);
		expect(await raw('badges', m.shortname)).toEqual({ tags: [T1, T2] });
		expect(await setDirectTags(m.shortname, [])).toEqual({ failed: [] });
		expect(await raw('people', m.shortname)).toEqual(
			dropEmpty({
				own_role: 'member',
				tags: [],
				custom_roles: [],
				applied_role: 'member',
				applied_custom: []
			})
		);
		expect(await raw('badges', m.shortname)).toBeNull();
	});

	it('setOwnRole writes own_role and the account role; a Moderator group keeps the role up', async () => {
		const m = await user('itko', rolesForForumRole(SPACE, 'member'));
		expect(await setOwnRole(m.shortname, 'moderator')).toEqual({ failed: [] });
		expect(await rolesOf(m.shortname)).toEqual(ladder('moderator'));
		const g = groupOf('gitown001', { members: [m.shortname], role: 'moderator' });
		await saveGroup(g, null, { mode: 'create' });
		expect(await setOwnRole(m.shortname, 'member')).toEqual({ failed: [] });
		expect(await raw('people', m.shortname)).toEqual(
			dropEmpty({
				own_role: 'member',
				tags: [],
				custom_roles: [],
				applied_role: 'moderator',
				applied_custom: []
			})
		);
		expect(await rolesOf(m.shortname)).toEqual(ladder('moderator'));
		await deleteGroup(g.key);
		expect(await rolesOf(m.shortname)).toEqual(ladder('member'));
		expect(await raw('badges', m.shortname)).toBeNull();
	});

	it("the admin's own account and a foreign-role account in a Moderator group keep their roles and get the tags", async () => {
		const foreignRoles = [...rolesForForumRole(SPACE, 'member'), `${SPACE}_notifier`];
		const f = await user('itkf', foreignRoles);
		const g = groupOf('gitself01', {
			members: [fa.shortname, f.shortname],
			tags: [T1],
			role: 'moderator'
		});
		expect(await saveGroup(g, null, { mode: 'create' })).toEqual({ failed: [] });
		expect(await rolesOf(fa.shortname)).toEqual(ladder('admin'));
		expect(await rolesOf(f.shortname)).toEqual([...foreignRoles].sort());
		expect(await raw('badges', fa.shortname)).toEqual({ tags: ['admin', T1] });
		expect(await raw('badges', f.shortname)).toEqual({ tags: [T1] });
		expect(await deleteGroup(g.key)).toEqual({ failed: [] });
		expect(await raw('badges', fa.shortname)).toEqual({ tags: ['admin'] });
		expect(await raw('badges', f.shortname)).toBeNull();
		expect(await rolesOf(f.shortname)).toEqual([...foreignRoles].sort());
	});

	it('deleteMemberTag removes the key from settings, a group, a /people record and /badges', async () => {
		const [a, b] = await Promise.all([
			user('itkt', rolesForForumRole(SPACE, 'member')),
			user('itku', rolesForForumRole(SPACE, 'member'))
		]);
		const g = groupOf('gitdoom01', { members: [a.shortname], tags: [T3, T2] });
		await saveGroup(g, null, { mode: 'create' });
		await setDirectTags(b.shortname, [T3]);
		expect(await raw('badges', a.shortname)).toEqual({ tags: [T2, T3] });
		expect(await raw('badges', b.shortname)).toEqual({ tags: [T3] });

		expect(await deleteMemberTag(T3)).toEqual({ failed: [] });
		expect((await currentSettings()).member_tags.map((t) => t.key)).not.toContain(T3);
		expect((await raw('groups', g.key)).tags).toEqual([T2]);
		expect(await raw('people', b.shortname)).toEqual(
			dropEmpty({
				own_role: 'member',
				tags: [],
				custom_roles: [],
				applied_role: 'member',
				applied_custom: []
			})
		);
		expect(await raw('badges', a.shortname)).toEqual({ tags: [T2] });
		expect(await raw('badges', b.shortname)).toBeNull();
		await deleteGroup(g.key);
	});

	it('reapplyAll gives an existing moderator the mod tag, drops what a gone account left, and clears the stale flag', async () => {
		const mod = await user('itkmod', rolesForForumRole(SPACE, 'moderator'));
		const ghost = 'itkghost_nobody';
		const ok = (res: any) => expect(res.status, JSON.stringify(res.error)).toBe('success');
		ok(
			await mk(
				fa.token,
				'content',
				'people',
				ghost,
				content('person', { own_role: 'member', tags: [T1] })
			)
		);
		ok(await mk(fa.token, 'content', 'badges', ghost, content('badge', { tags: [T1] })));
		const g = groupOf('gitghost1', { members: [ghost, mod.shortname], tags: [T2] });
		await saveGroup(g, null, { mode: 'create' }); // recalc skips the ghost, gives mod its badge
		await req(admin, 'delete', 'content', 'badges', mod.shortname, {});
		await req(admin, 'delete', 'content', 'people', mod.shortname, {});
		// found only through the staff query: no record, no badge, no group
		const lone = await user('itklone', rolesForForumRole(SPACE, 'moderator'));
		// a banned member keeps their tags: still a forum account, never "gone"
		const banned = await user('itkban', rolesForForumRole(SPACE, 'member'));
		await setDirectTags(banned.shortname, [T1]);
		const known = (await currentSettings()).custom_roles.map((r) => r.key);
		await setBanned(banned.shortname, true, known);
		await markStale();
		expect((await fetchBadgesStatus())?.stale).toBe(true);

		const res = await reapplyAll();
		expect(res.failed).toEqual([]);
		// the gone account is reported as removed (final review M-6)
		expect(res.removed).toContain(ghost);
		expect(res.removed).not.toContain(banned.shortname);
		expect(await raw('badges', mod.shortname)).toEqual({ tags: ['mod', T2] });
		expect(await raw('people', mod.shortname)).toEqual(
			dropEmpty({
				own_role: 'moderator',
				tags: [],
				custom_roles: [],
				applied_role: 'moderator',
				applied_custom: []
			})
		);
		expect(await rolesOf(mod.shortname)).toEqual(ladder('moderator'));
		expect(await raw('badges', lone.shortname)).toEqual({ tags: ['mod'] });
		expect(await raw('people', lone.shortname)).toEqual(
			dropEmpty({
				own_role: 'moderator',
				tags: [],
				custom_roles: [],
				applied_role: 'moderator',
				applied_custom: []
			})
		);
		expect(await raw('badges', banned.shortname)).toEqual({ tags: [T1] });
		expect(await raw('people', banned.shortname)).toEqual(
			dropEmpty({
				own_role: 'member',
				tags: [T1],
				custom_roles: [],
				applied_role: 'member',
				applied_custom: []
			})
		);
		expect(await raw('badges', ghost)).toBeNull();
		expect(await raw('people', ghost)).toBeNull();
		expect((await raw('groups', g.key)).members).toEqual([mod.shortname]);
		expect(await raw('badges', fa.shortname)).toEqual({ tags: ['admin'] });
		expect(await fetchBadgesStatus()).toEqual({ stale: false, since: null });
		expect((await raw('settings', 'badges_status')).since ?? null).toBeNull();
		await deleteGroup(g.key);
	});

	it('a /people write that fails after the role write never leaves a stray moderator (R12)', async () => {
		const m = await user('itkpend', rolesForForumRole(SPACE, 'member'));
		const g = groupOf('gitpend01', { members: [m.shortname], tags: [T1], role: 'moderator' });
		try {
			// the record of the role write is lost; the role write itself reaches dmart
			fault.update = (sub, name) => sub === '/people' && name === m.shortname;
			expect(await saveGroup(g, null, { mode: 'create' })).toEqual({ failed: [m.shortname] });
			fault.update = null;
			expect(await rolesOf(m.shortname)).toEqual(ladder('moderator'));
			expect(await raw('people', m.shortname)).toEqual(
				dropEmpty({
					own_role: 'member',
					tags: [],
					custom_roles: [],
					applied_role: 'member',
					applied_custom: [],
					pending_role: 'moderator'
				})
			);
			expect(await raw('badges', m.shortname)).toEqual({ tags: ['mod', T1] });
			expect((await fetchBadgesStatus())?.stale).toBe(true);

			// the admin removes them from the group: back to member, not adopted as moderator
			expect(await saveGroup({ ...g, members: [] }, g, { mode: 'edit' })).toEqual({ failed: [] });
			expect(await rolesOf(m.shortname)).toEqual(ladder('member'));
			expect(await raw('people', m.shortname)).toEqual(
				dropEmpty({
					own_role: 'member',
					tags: [],
					custom_roles: [],
					applied_role: 'member',
					applied_custom: []
				})
			);
			expect(await raw('badges', m.shortname)).toBeNull();
		} finally {
			fault.update = null;
			await grantRoles(m.shortname, rolesForForumRole(SPACE, 'member'));
			await deleteGroup(g.key);
		}
	});

	it('a role changed directly in dmart (outside Montada) is adopted, not reverted (R9)', async () => {
		const m = await user('itkout', rolesForForumRole(SPACE, 'member'));
		try {
			await setDirectTags(m.shortname, [T1]);
			expect(await raw('people', m.shortname)).toEqual(
				dropEmpty({
					own_role: 'member',
					tags: [T1],
					custom_roles: [],
					applied_role: 'member',
					applied_custom: []
				})
			);
			// dmart's own admin promotes them: the next recalc keeps the promotion
			await grantRoles(m.shortname, rolesForForumRole(SPACE, 'moderator'));
			expect(await recalc([m.shortname])).toEqual({ failed: [] });
			expect(await rolesOf(m.shortname)).toEqual(ladder('moderator'));
			expect(await raw('people', m.shortname)).toEqual(
				dropEmpty({
					own_role: 'moderator',
					tags: [T1],
					custom_roles: [],
					applied_role: 'moderator',
					applied_custom: []
				})
			);
			expect(await raw('badges', m.shortname)).toEqual({ tags: ['mod', T1] });
			// ... and then demotes them: the next recalc keeps the demotion
			await grantRoles(m.shortname, rolesForForumRole(SPACE, 'member'));
			expect(await recalc([m.shortname])).toEqual({ failed: [] });
			expect(await rolesOf(m.shortname)).toEqual(ladder('member'));
			expect(await raw('people', m.shortname)).toEqual(
				dropEmpty({
					own_role: 'member',
					tags: [T1],
					custom_roles: [],
					applied_role: 'member',
					applied_custom: []
				})
			);
			expect(await raw('badges', m.shortname)).toEqual({ tags: [T1] });
		} finally {
			await grantRoles(m.shortname, rolesForForumRole(SPACE, 'member'));
		}
	});

	it('recalc of an unknown account changes nothing and does not fail', async () => {
		expect(await recalc(['itk_no_such_user'])).toEqual({ failed: [] });
		expect(await raw('people', 'itk_no_such_user')).toBeNull();
	});
});

describe('custom roles in the bookkeeping (real dmart)', () => {
	const MEMBER = rolesForForumRole(SPACE, 'member');
	const KEY = newKey('r');
	/** Defined, never applied on the server: nobody can be given it. */
	const IDLE = newKey('r');
	const POWERS: Record<string, Power> = { [PRIV.key]: 'read' };
	let role: string;
	let secret: string;
	const secretPath = () => `content/${SPACE}/c/priv/${PRIV.key}/${secret}`;
	/** What `token` reads of the private thread: its title, or null when refused. */
	const readsSecret = async (token: string) => {
		const res = await api(token).entry(secretPath());
		return res.status === 'failed' ? null : (res.payload?.body?.title ?? null);
	};
	const listsSecret = async (token: string) =>
		(await list(token, `/c/priv/${PRIV.key}`, true)).some((r) => r.shortname === secret);

	beforeAll(async () => {
		role = await putCustomRole({
			key: KEY,
			name: { en: 'Insiders', ar: 'المطّلعون' },
			powers: POWERS
		});
		secret = await thread(fa.token, 'priv', PRIV.key, 'secret');
		// one settings write: a definition applied as its powers, and one never applied (null)
		await updateSettings((s) => ({
			...s,
			custom_roles: [
				{
					key: KEY,
					name: { en: 'Insiders', ar: 'المطّلعون' },
					description: {},
					powers: { ...POWERS },
					applied: { ...POWERS }
				},
				{
					key: IDLE,
					name: { en: 'Idle', ar: 'خامل' },
					description: {},
					powers: { ...POWERS },
					applied: null
				}
			]
		}));
	}, 60_000);

	afterAll(async () => {
		await updateSettings((s) => ({ ...s, custom_roles: [] }));
	});

	it('settings keep an applied definition and a never-applied one (null) through the real schema', async () => {
		const defs = (await currentSettings()).custom_roles;
		expect(defs.map((d) => [d.key, d.applied])).toEqual([
			[KEY, POWERS],
			[IDLE, null]
		]);
		expect(defs.map((d) => d.retired ?? false)).toEqual([false, false]);
		// dmart keeps the null or leaves the key out; both read as "not applied"
		const stored = (await raw('settings', 'forum')).custom_roles;
		expect(stored).toHaveLength(2);
		expect(stored[1].applied ?? null).toBeNull();
	});

	it('a custom role through a group, end to end: role on and the private category readable; role off and unreadable', async () => {
		const m = await user('itkcr', MEMBER);
		expect(await readsSecret(m.token)).toBeNull();
		expect(await listsSecret(m.token)).toBe(false);

		const g = groupOf('gitcrole1', { members: [m.shortname], custom_roles: [KEY] });
		try {
			expect(await saveGroup(g, null, { mode: 'create' })).toEqual({ failed: [] });
			expect((await raw('groups', g.key)).custom_roles).toEqual([KEY]);
			expect(await getGroup(g.key)).toEqual(g);
			expect(await rolesOf(m.shortname)).toEqual([...MEMBER, role].sort());
			expect(await raw('people', m.shortname)).toEqual(
				dropEmpty({
					own_role: 'member',
					tags: [],
					custom_roles: [],
					applied_role: 'member',
					applied_custom: [KEY]
				})
			);
			expect(await readsSecret(m.token)).toBe('secret');
			expect(await listsSecret(m.token)).toBe(true);

			expect(await saveGroup({ ...g, members: [] }, g, { mode: 'edit' })).toEqual({ failed: [] });
			expect(await rolesOf(m.shortname)).toEqual([...MEMBER].sort());
			expect(await raw('people', m.shortname)).toEqual(
				dropEmpty({
					own_role: 'member',
					tags: [],
					custom_roles: [],
					applied_role: 'member',
					applied_custom: []
				})
			);
			expect(await readsSecret(m.token)).toBeNull();
			expect(await listsSecret(m.token)).toBe(false);
		} finally {
			await deleteGroup(g.key);
		}
	});

	it('setDirectCustomRoles gives and takes a role on one person', async () => {
		const m = await user('itkcd', MEMBER);
		await expect(setDirectCustomRoles(m.shortname, [IDLE])).rejects.toThrow(
			'membertags.err_custom_role'
		);
		expect(await raw('people', m.shortname)).toBeNull();

		expect(await setDirectCustomRoles(m.shortname, [KEY])).toEqual({ failed: [] });
		expect(await rolesOf(m.shortname)).toEqual([...MEMBER, role].sort());
		expect(await raw('people', m.shortname)).toEqual(
			dropEmpty({
				own_role: 'member',
				tags: [],
				custom_roles: [KEY],
				applied_role: 'member',
				applied_custom: [KEY]
			})
		);
		expect(await readsSecret(m.token)).toBe('secret');

		expect(await setDirectCustomRoles(m.shortname, [])).toEqual({ failed: [] });
		expect(await rolesOf(m.shortname)).toEqual([...MEMBER].sort());
		expect(await getPerson(m.shortname)).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			pending_role: null,
			applied_custom: [],
			pending_custom: null
		});
		expect(await readsSecret(m.token)).toBeNull();
	});
});
