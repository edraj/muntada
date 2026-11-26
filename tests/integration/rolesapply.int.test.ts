/* eslint-disable @typescript-eslint/no-explicit-any */
// Apply, delete and repair custom roles against the dev dmart (custom roles spec, "Changes that
// need the sign-in", "Delete", "Category changes"), in the default `ittest` space. The forum admin
// (ittest_admin, not a global admin) runs the services in its own session; what a role allows is
// written through an elevated session opened as the bootstrap `dmart` global admin, as the
// server-admin prompt opens one. What the server holds is read back raw, as the global admin.
// Every account this suite creates is deleted, and every custom role record dropped, in afterAll.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL } = await import('./env');
	const space = process.env.ITTEST_SPACE ?? 'ittest';
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space })
	};
});
const me = vi.hoisted(() => ({
	session: {
		user: null as { shortname: string } | null,
		signOut: async () => {},
		signIn: async () => {}
	}
}));
vi.mock('$lib/state/session.svelte', () => me);
vi.mock('$lib/state/forum.svelte', () => ({ forum: { load: async () => {} } }));

/**
 * The real client, with one injectable fault: `fault.update(subpath, shortname)` true makes that
 * update fail without reaching dmart (a lost request), to fail a settings write part-way.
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

import { openElevatedSession, type DmartOps } from '$lib/dmart/client';
import { createCategory, deleteCategory, validateCategory } from '$lib/forum/admin/categoriesAdmin';
import {
	RoleStepError,
	applyRole,
	deleteRole,
	pickRoleKey,
	repairRoles,
	saveRole
} from '$lib/forum/admin/customRoles';
import { getGroup, saveGroup } from '$lib/forum/admin/groups';
import { getPerson, setDirectCustomRoles } from '$lib/forum/admin/people';
import { applyOnServer, enforcesFolderPolicy } from '$lib/forum/admin/roleServer';
import { currentSettings } from '$lib/forum/admin/settingsAdmin';
import { fetchCategories } from '$lib/forum/settings';
import {
	buildRolePermissions,
	customRoleName,
	keyHeldByRole,
	roleStatus
} from '$lib/model/customRoles';
import { permissionDrift, rolesForForumRole } from '$lib/model/permissions';
import type { Category, CustomRole, MemberGroup, Power } from '$lib/model/types';
import { runInstall } from '$lib/setup/installer';
import { CUSTOM_ROLES_STEP, createWizard } from '$lib/setup/wizard.svelte';
import { loadDevSecrets } from './env';
import {
	SPACE,
	dropAllCustomRoles,
	freshForum,
	ittestInput,
	putCustomRole,
	req,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MGMT = 'management';
const TYPES = ['discussion', 'question', 'announcement'];
let admin: string;
let fa: U;
const everyone: string[] = [];

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

/** A category only admins and the roles chosen read. */
const PRIV: Category = {
	key: 'itrapriv',
	name: { en: 'Founders lounge', ar: 'ركن المؤسسين' },
	description: {},
	icon: 'lock',
	color: '#0369a1',
	order: 40,
	parent: null,
	post_types: ['discussion'],
	tier: 'priv'
};
const category = (key: string): Category => ({ ...PRIV, key, name: { en: key }, tier: 'pub' });

/** Runs `fn` with a `dmart` global admin's elevated session, always signed out after. */
async function elevated<T>(fn: (ops: DmartOps) => Promise<T>): Promise<T> {
	const s = await openElevatedSession({
		shortname: 'dmart',
		password: loadDevSecrets().adminPassword
	});
	try {
		return await fn(s.ops);
	} finally {
		await s.close();
	}
}

const role = (key: string, powers: Record<string, Power>, en = 'Founders'): CustomRole => ({
	key,
	name: { en, ar: 'المؤسسون' },
	description: { en: '', ar: '' },
	powers,
	applied: null
});

async function newRole(powers: Record<string, Power>, en?: string): Promise<CustomRole> {
	const taken = (await currentSettings()).custom_roles.map((r) => r.key);
	return elevated(async (ops) =>
		saveRole(role(await pickRoleKey(ops, taken), powers, en), { mode: 'create', ops })
	);
}

const stored = async (key: string) =>
	(await currentSettings()).custom_roles.find((r) => r.key === key);

/** The raw management record, as the global admin, or null when there is none. */
async function record(rt: 'role' | 'permission', name: string): Promise<any | null> {
	const res = await api(admin).entry(
		`${rt}/${MGMT}/${rt === 'role' ? 'roles' : 'permissions'}/${name}`
	);
	return res.status === 'failed' ? null : res;
}

/** Every custom permission of `key` on the server. */
async function permissionsOf(key: string): Promise<string[]> {
	const res = await api(admin).query({
		space_name: MGMT,
		subpath: '/permissions',
		filter_types: ['permission'],
		search: `@shortname:${SPACE}_crp_${key}_*`,
		limit: 100
	});
	if (res.status !== 'success') throw new Error(JSON.stringify(res.error));
	return (res.records ?? [])
		.map((r: any) => String(r.shortname))
		.filter((n: string) => n.startsWith(`${SPACE}_crp_${key}_`))
		.sort();
}

/** The accounts that hold `role`, as the global admin. */
async function holdersOf(roleName: string): Promise<string[]> {
	const res = await api(admin).query({
		space_name: MGMT,
		subpath: '/users',
		filter_types: ['user'],
		search: `@roles:${roleName}`,
		limit: 1000
	});
	if (res.status !== 'success') throw new Error(JSON.stringify(res.error));
	return (res.records ?? []).map((r: any) => String(r.shortname)).sort();
}

async function rolesOf(name: string): Promise<string[]> {
	const res = await api(admin).query({
		space_name: MGMT,
		subpath: '/users',
		filter_types: ['user'],
		filter_shortnames: [name],
		limit: 1
	});
	return [...(res.records?.[0]?.attributes?.roles ?? [])].sort();
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The server holds exactly what buildRolePermissions makes of `powers` for this role. */
async function expectServerMatches(
	r: Pick<CustomRole, 'key' | 'name'>,
	powers: Record<string, Power>
) {
	const want = buildRolePermissions(SPACE, { ...r, powers });
	expect(await permissionsOf(r.key)).toEqual(want.permissions.map((p) => p.shortname).sort());
	for (const p of want.permissions) {
		const e = await record('permission', p.shortname);
		expect(e, p.shortname).not.toBeNull();
		expect(permissionDrift(p, e), p.shortname).toBeNull();
	}
	const stored = await record('role', want.role.shortname);
	expect(stored).not.toBeNull();
	expect(list(stored.permissions)).toEqual(want.role.permissions);
	expect(list(stored.grantable_by)).toEqual([`${SPACE}_admin`]);
	expect(stored.is_active).toBe(true);
	expect(stored.displayname?.en).toBe(r.name.en);
	expect(stored.description?.en).toBe(want.role.description.en);
	expect(stored.description?.ar).toBe(want.role.description.ar);
}

/** Wraps `ops`, counting its writes; `fail(rt, verb)` true makes that write fail unsent. */
function watched(ops: DmartOps, fail: (rt: string, verb: string) => boolean = () => false) {
	const writes: string[] = [];
	const guard =
		(verb: 'create' | 'update' | 'remove') =>
		async (rt: string, ...rest: any[]): Promise<void> => {
			if (fail(rt, verb)) throw new Error(`injected ${verb} ${rt} failure`);
			writes.push(`${verb} ${rt} ${rest[1]}`);
			return (ops[verb] as any)(rt, ...rest);
		};
	const w: DmartOps = {
		...ops,
		create: guard('create'),
		update: guard('update'),
		remove: guard('remove')
	};
	return { ops: w, writes };
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum(); // drops every custom role record of the space first
	// freshForum leaves the client as the global admin: the private category installs as it does
	await runInstall({ ...ittestInput(), categories: [PRIV] }, () => {});
	fa = await user('itrafa', rolesForForumRole(SPACE, 'admin'));
	useClient(fa.token);
	me.session.user = { shortname: fa.shortname };
}, 60_000);

afterAll(async () => {
	useClient(fa.token);
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, MGMT);
	await dropAllCustomRoles();
}, 60_000);

describe('custom roles on the server (real dmart)', () => {
	it('saveRole through an elevated session makes the server match buildRolePermissions exactly', async () => {
		const powers: Record<string, Power> = {
			general: 'read',
			lounge: 'reply',
			qa: 'start',
			[PRIV.key]: 'moderate'
		};
		const r = await newRole(powers);
		await expectServerMatches(r, powers);
		const s = await stored(r.key);
		expect(s?.applied).toEqual(powers);
		expect(roleStatus(s!)).toBe('applied');

		// converged: a second apply writes nothing
		await elevated(async (ops) => {
			const w = watched(ops);
			await applyOnServer(w.ops, SPACE, s!);
			expect(w.writes).toEqual([]);
		});
	}, 60_000);

	it('changing powers rewrites the permissions and deletes the ones no longer needed', async () => {
		const r = await newRole({ general: 'start', [PRIV.key]: 'moderate' });
		const next = await elevated((ops) =>
			saveRole({ ...r, powers: { lounge: 'reply' } }, { mode: 'edit', ops })
		);
		expect(roleStatus(next)).toBe('applied');
		await expectServerMatches(r, { lounge: 'reply' });
		expect(await permissionsOf(r.key)).toEqual(
			['interact', 'read', 'reply'].map((p) => `${SPACE}_crp_${r.key}_${p}`)
		);
	}, 60_000);

	// Review Focus 3
	it('a role left with no categories applies as a role with no permissions and reads back Applied', async () => {
		const gone = category('itragone');
		await createCategory(gone);
		const r = await newRole({ [gone.key]: 'read' });
		await deleteCategory(gone);
		const before = await stored(r.key);
		expect(before?.powers).toEqual({});
		expect(roleStatus(before!)).toBe('not_applied');

		await elevated((ops) => applyRole(r.key, ops));
		const after = await stored(r.key);
		expect(after?.applied).toEqual({});
		expect(roleStatus(after!)).toBe('applied');
		expect(await permissionsOf(r.key)).toEqual([]);
		const dmartRole = await record('role', customRoleName(SPACE, r.key));
		expect(list(dmartRole.permissions)).toEqual([]);
		expect(dmartRole.is_active).toBe(true);
	}, 60_000);

	it('an interrupted apply shows Not applied; applyRole converges it', async () => {
		const r = await newRole({ general: 'read' });
		const err = await elevated((ops) =>
			saveRole(
				{ ...r, powers: { general: 'moderate' } },
				{ mode: 'edit', ops: watched(ops, (rt, verb) => rt === 'role' && verb === 'update').ops }
			)
		).catch((e) => e);
		expect(err).toBeInstanceOf(RoleStepError);
		expect(err.step).toBe('server');
		const mid = await stored(r.key);
		expect(mid).toEqual(
			expect.objectContaining({ powers: { general: 'moderate' }, applied: { general: 'read' } })
		);
		expect(roleStatus(mid!)).toBe('not_applied');
		// the role still lists the old set: it allows nothing the old or new powers don't
		const half = await record('role', customRoleName(SPACE, r.key));
		expect(list(half.permissions)).toEqual(
			['read', 'interact'].map((p) => `${SPACE}_crp_${r.key}_${p}`)
		);

		await elevated((ops) => applyRole(r.key, ops));
		expect(roleStatus((await stored(r.key))!)).toBe('applied');
		await expectServerMatches(r, { general: 'moderate' });
	}, 60_000);

	it('delete leaves no account holding the role, and no role or permission record', async () => {
		const r = await newRole({ [PRIV.key]: 'read' });
		const name = customRoleName(SPACE, r.key);
		const [m1, m2] = [
			await user('itram1', rolesForForumRole(SPACE, 'member')),
			await user('itram2', rolesForForumRole(SPACE, 'member'))
		];
		const g: MemberGroup = {
			key: 'gitradel1',
			name: { en: 'Founders team' },
			description: {},
			members: [m1.shortname],
			tags: [],
			role: null,
			custom_roles: [r.key]
		};
		expect(await saveGroup(g, null, { mode: 'create' })).toEqual({ failed: [] });
		expect(await setDirectCustomRoles(m2.shortname, [r.key])).toEqual({ failed: [] });
		// the forum admin's own account (the bookkeeping never writes it) holds it too
		await grantRoles(fa.shortname, [...rolesForForumRole(SPACE, 'admin'), name]);
		expect(await holdersOf(name)).toEqual([fa.shortname, m1.shortname, m2.shortname].sort());

		expect(await elevated((ops) => deleteRole(r.key, ops))).toEqual({ failed: [] });
		expect(await holdersOf(name)).toEqual([]);
		expect(await record('role', name)).toBeNull();
		expect(await permissionsOf(r.key)).toEqual([]);
		expect(await stored(r.key)).toBeUndefined();
		expect((await getGroup(g.key))?.custom_roles).toEqual([]);
		expect((await getPerson(m2.shortname))?.custom_roles).toEqual([]);
		// the ladder stays as it was
		expect(await rolesOf(m1.shortname)).toEqual(rolesForForumRole(SPACE, 'member').sort());
		expect(await rolesOf(fa.shortname)).toEqual(rolesForForumRole(SPACE, 'admin').sort());
	}, 120_000);

	it('repair takes an unknown <space>_cr_ role off an account and deletes orphan role and permission records', async () => {
		const live = await newRole({ general: 'read' });
		// an orphan: dmart records with no definition, held by an account
		const orphanKey = 'rorphan01';
		const orphan = await putCustomRole({
			key: orphanKey,
			name: { en: 'Orphan' },
			powers: { qa: 'moderate' }
		});
		const m = await user('itram3', [...rolesForForumRole(SPACE, 'member'), orphan]);
		// a permission the live role's applied doesn't need
		const stray = `${SPACE}_crp_${live.key}_mod`;
		const mod = buildRolePermissions(SPACE, {
			...live,
			powers: { general: 'moderate' }
		}).permissions.find((p) => p.shortname === stray)!;
		const made = await req(
			admin,
			'create',
			'permission',
			'permissions',
			stray,
			{
				is_active: true,
				subpaths: mod.subpaths,
				resource_types: mod.resource_types,
				actions: mod.actions,
				conditions: [],
				restricted_fields: mod.restricted_fields
			},
			MGMT
		);
		expect(made.status).toBe('success');

		const res = await elevated((ops) => repairRoles(ops));
		expect(res).toEqual({ failed: [], enforceOff: false });
		expect(await rolesOf(m.shortname)).toEqual(rolesForForumRole(SPACE, 'member').sort());
		expect(await record('role', orphan)).toBeNull();
		expect(await permissionsOf(orphanKey)).toEqual([]);
		expect(await record('permission', stray)).toBeNull();
		// the live role is untouched
		await expectServerMatches(live, { general: 'read' });
	}, 120_000);

	it("a deleted category's key is refused while a role's applied names it, and allowed after Apply now", async () => {
		const k = category('itrareuse');
		await createCategory(k);
		const r = await newRole({ [k.key]: 'start', general: 'read' });
		await deleteCategory(k);
		const s = await stored(r.key);
		expect(s?.powers).toEqual({ general: 'read' });
		expect(s?.applied).toEqual({ [k.key]: 'start', general: 'read' });

		const roles = (await currentSettings()).custom_roles;
		expect(validateCategory(k, await fetchCategories(), TYPES, { roles })).toContain(
			'customize.err_key_in_role'
		);
		await expect(createCategory(k)).rejects.toThrow('customize.err_key_in_role');
		expect((await fetchCategories()).some((c) => c.key === k.key)).toBe(false);
		expect((await api(admin).entry(`folder/${SPACE}/c/pub/${k.key}`)).status).toBe('failed');

		await elevated((ops) => applyRole(r.key, ops));
		await expectServerMatches(r, { general: 'read' });
		await createCategory(k);
		expect((await fetchCategories()).some((c) => c.key === k.key)).toBe(true);
		await deleteCategory(k);
	}, 60_000);

	it('repair reports enforceOff false on the dev server', async () => {
		await elevated(async (ops) => {
			// the setting is really read (null would mean it could not be)
			expect(await enforcesFolderPolicy(ops)).toBe(true);
			expect((await repairRoles(ops)).enforceOff).toBe(false);
		});
	}, 120_000);

	it('Update forum converges a stored definition whose server records were deleted', async () => {
		const r = await newRole({ team: 'reply', [PRIV.key]: 'read' });
		const name = customRoleName(SPACE, r.key);
		for (const p of await permissionsOf(r.key))
			expect((await req(admin, 'delete', 'permission', 'permissions', p, {}, MGMT)).status).toBe(
				'success'
			);
		expect((await req(admin, 'delete', 'role', 'roles', name, {}, MGMT)).status).toBe('success');
		expect(await record('role', name)).toBeNull();

		const w = createWizard({ mode: 'admin', locale: 'en' });
		try {
			await w.signIn('dmart', loadDevSecrets().adminPassword);
			expect(w.admin).toBe('dmart');
			w.next();
			await w.update();
			expect(w.stepErrors).toEqual({});
			expect(w.progress[CUSTOM_ROLES_STEP]).toBe('updated');
			expect(w.installed).toBe(true);
			expect(w.enforceOff).toBe(false);
		} finally {
			useClient(fa.token);
		}
		await expectServerMatches(r, { team: 'reply', [PRIV.key]: 'read' });
		expect(roleStatus((await stored(r.key))!)).toBe('applied');
	}, 180_000);

	// ruling R7
	it('a widening whose step 3 failed leaves a ceiling: the new category, deleted, keeps its key refused until Apply now', async () => {
		const x = category('itraceil');
		await createCategory(x);
		const r = await newRole({ general: 'read' });

		// step 1 (the definition and its ceiling) lands; step 3's settings write is lost
		let writes = 0;
		fault.update = (subpath, shortname) =>
			subpath === '/settings' && shortname === 'forum' && ++writes === 2;
		let err: any;
		try {
			err = await elevated((ops) =>
				saveRole({ ...r, powers: { general: 'read', [x.key]: 'start' } }, { mode: 'edit', ops })
			).catch((e) => e);
		} finally {
			fault.update = null;
		}
		expect(err).toBeInstanceOf(RoleStepError);
		expect(err.step).toBe('applied');
		// the server already grants Start threads in x; applied doesn't say so, the ceiling does
		await expectServerMatches(r, { general: 'read', [x.key]: 'start' });
		const mid = await stored(r.key);
		expect(mid).toEqual(
			expect.objectContaining({
				powers: { general: 'read', [x.key]: 'start' },
				applied: { general: 'read' },
				ceiling: { general: 'read', [x.key]: 'start' }
			})
		);

		// deleting x takes it out of powers only: the role stays Not applied and x stays held
		await deleteCategory(x);
		const after = await stored(r.key);
		expect(after?.powers).toEqual({ general: 'read' });
		expect(roleStatus(after!)).toBe('not_applied');
		expect(keyHeldByRole(x.key, (await currentSettings()).custom_roles)).toBe(true);
		await expect(createCategory(x)).rejects.toThrow('customize.err_key_in_role');

		// Apply now converges the server and clears the ceiling, for good (raw stored body)
		await elevated((ops) => applyRole(r.key, ops));
		await expectServerMatches(r, { general: 'read' });
		const done = await stored(r.key);
		expect(roleStatus(done!)).toBe('applied');
		expect(done).not.toHaveProperty('ceiling');
		const raw = await api(admin).entry(`content/${SPACE}/settings/forum`);
		const rawRole = raw.payload.body.custom_roles.find((c: any) => c.key === r.key);
		expect(rawRole).not.toHaveProperty('ceiling');
		await createCategory(x);
		await deleteCategory(x);
	}, 60_000);
});
