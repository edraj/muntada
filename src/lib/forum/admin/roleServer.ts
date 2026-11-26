// A custom role's records on the server (custom roles spec, "Changes that need the sign-in",
// "Delete"): its dmart role `<space>_cr_<key>` and its permissions `<space>_crp_<key>_<power>`, in
// `management`. dmart lets only a global admin write a permission's scope, a role's permission
// list and its grantable_by, so every call here goes through `ops`: an elevated session's (the
// server-admin prompt) or the setup wizard's own global-admin session (selfOps). Nothing here
// reads or writes the forum's settings; customRoles.ts orders these steps with the definition.
import { DmartError, type DmartOps } from '$lib/dmart/client';
import {
	CUSTOM_ROLE_KEY,
	ROLE_PERMISSIONS,
	buildRolePermissions,
	customPermissionName,
	customPermissionOf,
	customRoleKeyOf,
	customRoleName,
	rolePermissionNames
} from '$lib/model/customRoles';
import { permissionAttrs, permissionDrift, same } from '$lib/model/permissions';
import type { CustomRole, I18nText } from '$lib/model/types';
import { WRITES_IN_FLIGHT, pool } from './pool';

const MGMT = { space: 'management' } as const;
const ROLES = '/roles';
const PERMISSIONS = '/permissions';
const USERS = '/users';
/** Records per query page (dmart may cap it lower: paging follows what comes back). */
const PAGE = 500;

type Stored = Record<string, unknown>;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strings = (v: unknown): string[] => list(v).filter((x): x is string => typeof x === 'string');

/** dmart's OBJECT_NOT_FOUND (220) or SHORTNAME_DOES_NOT_EXIST (404): the record is already gone. */
function isMissing(e: unknown): boolean {
	return e instanceof DmartError && (e.code === 220 || e.code === 404);
}

/** Deletes a management record; one that is already gone counts as deleted. */
async function drop(ops: DmartOps, rt: 'role' | 'permission', name: string): Promise<void> {
	try {
		await ops.remove(rt, rt === 'role' ? ROLES : PERMISSIONS, name, MGMT);
	} catch (e) {
		if (!isMissing(e)) throw e;
	}
}

/** Two names the same, a missing language and an empty one alike (dmart drops empty strings). */
const sameText = (a: unknown, b: I18nText) => {
	const t = (a ?? {}) as I18nText;
	return (t.en ?? '') === (b.en ?? '') && (t.ar ?? '') === (b.ar ?? '');
};

/**
 * Brings the server's records of `role` to its `powers` (buildRolePermissions), in an order that
 * never lets the role allow more than its old and new powers together:
 * 1. each permission the role will list is created, or rewritten when permissionDrift says it
 *    differs (until the role's own write it lists the old set, so a new permission isn't used
 *    yet, and one rewritten in place is either its old or its new version);
 * 2. the role: its permission list, grantable_by, is_active, displayname and description;
 * 3. the role's other `<space>_crp_<key>_*` permissions, which it no longer lists, are deleted.
 * Records that already match are not written, so running it again writes nothing. Every
 * record is read first, all together (the role and its six permission names); a failed read
 * writes nothing. Refuses a space past 41 characters (`roles.err_space_too_long`) before any
 * read.
 */
export async function applyOnServer(ops: DmartOps, space: string, role: CustomRole): Promise<void> {
	const { permissions, role: def } = buildRolePermissions(space, role);
	const names = [
		...new Set([
			...permissions.map((p) => p.shortname),
			...ROLE_PERMISSIONS.map((p) => customPermissionName(space, role.key, p))
		])
	];
	const [storedRole, ...storedPermissions] = (await Promise.all([
		ops.getEntry('role', ROLES, def.shortname, MGMT),
		...names.map((n) => ops.getEntry('permission', PERMISSIONS, n, MGMT))
	])) as (Stored | null)[];
	const storedPermission = new Map(names.map((n, i) => [n, storedPermissions[i]]));

	for (const p of permissions) {
		const stored = storedPermission.get(p.shortname) ?? null;
		if (!stored) {
			await ops.create(
				'permission',
				PERMISSIONS,
				p.shortname,
				{ is_active: true, ...permissionAttrs(p) },
				MGMT
			);
			continue;
		}
		const fix = permissionDrift(p, stored);
		if (fix) await ops.update('permission', PERMISSIONS, p.shortname, fix, MGMT);
	}

	const attrs = {
		is_active: true,
		permissions: def.permissions,
		grantable_by: def.grantable_by,
		displayname: def.displayname,
		description: def.description
	};
	if (!storedRole) await ops.create('role', ROLES, def.shortname, attrs, MGMT);
	else if (
		storedRole.is_active === false ||
		!same(strings(storedRole.permissions), def.permissions) ||
		!same(strings(storedRole.grantable_by), def.grantable_by) ||
		!sameText(storedRole.displayname, def.displayname) ||
		!sameText(storedRole.description, def.description)
	)
		await ops.update('role', ROLES, def.shortname, attrs, MGMT);

	for (const p of ROLE_PERMISSIONS) {
		const name = customPermissionName(space, role.key, p);
		if (def.permissions.includes(name)) continue;
		if (storedPermission.get(name)) await drop(ops, 'permission', name);
	}
}

/**
 * Takes `role` off every account that holds it (a paged `@roles:` query, as a global admin sees
 * every account). Each page is read again from the start, since a stripped account leaves the
 * results; an account still holding the role after its write stops the run (no endless loop).
 */
async function stripRole(ops: DmartOps, role: string): Promise<void> {
	const done = new Set<string>();
	for (;;) {
		const { records } = await ops.query(
			{
				type: 'search',
				subpath: USERS,
				filter_types: ['user'],
				search: `@roles:${role}`,
				sort_by: 'shortname',
				sort_type: 'ascending',
				limit: PAGE,
				retrieve_total: false
			},
			MGMT
		);
		const holders = records.filter((r) =>
			strings((r.attributes as Stored | undefined)?.roles).includes(role)
		);
		if (!holders.length) return;
		const stuck = holders.filter((r) => done.has(r.shortname));
		if (stuck.length)
			throw new Error(
				`${role} is still on ${stuck.map((r) => r.shortname).join(', ')} after removing it`
			);
		// every holder of the page is written (WRITES_IN_FLIGHT at once) before it is read again
		await pool(holders, WRITES_IN_FLIGHT, async (r) => {
			const roles = strings((r.attributes as Stored | undefined)?.roles);
			await ops.update(
				'user',
				USERS,
				r.shortname,
				{ roles: roles.filter((x) => x !== role) },
				MGMT
			);
			done.add(r.shortname);
		});
	}
}

/**
 * Removes custom role `key` from the server, in this order: off every account that holds it
 * (once the role is gone, an account still naming it is out of the forum admin's reach), then
 * the role, then its six permission names. Records already gone count as deleted, so running it
 * again finishes it. Each step ends before the next starts; within one, the accounts and the
 * permissions are written WRITES_IN_FLIGHT at once.
 */
export async function removeFromServer(ops: DmartOps, space: string, key: string): Promise<void> {
	if (!CUSTOM_ROLE_KEY.test(key)) throw new Error(`custom role: not a valid key: ${key}`);
	const role = customRoleName(space, key);
	await stripRole(ops, role);
	await drop(ops, 'role', role);
	await removePermissions(
		ops,
		ROLE_PERMISSIONS.map((p) => customPermissionName(space, key, p))
	);
}

/**
 * Deletes each of these permissions, WRITES_IN_FLIGHT at once; one already gone counts as
 * deleted. A failed delete fails the call once those already started are done.
 */
export async function removePermissions(ops: DmartOps, names: readonly string[]): Promise<void> {
	await pool(names, WRITES_IN_FLIGHT, (n) => drop(ops, 'permission', n));
}

/**
 * Every shortname under management's `/roles` or `/permissions` matching `glob` (dmart's
 * `@shortname:` is an ILIKE, so `_` there matches any one character: callers re-filter), page by
 * page until a short or empty page.
 */
async function namesLike(
	ops: DmartOps,
	rt: 'role' | 'permission',
	glob: string
): Promise<string[]> {
	const out: string[] = [];
	for (let offset = 0; ;) {
		const { records, total } = await ops.query(
			{
				type: 'search',
				subpath: rt === 'role' ? ROLES : PERMISSIONS,
				exact_subpath: true,
				filter_types: [rt],
				search: `@shortname:${glob}`,
				sort_by: 'shortname',
				sort_type: 'ascending',
				offset,
				limit: PAGE,
				retrieve_total: true
			},
			MGMT
		);
		out.push(...records.map((r) => r.shortname));
		offset += records.length;
		if (!records.length || offset >= total) return [...new Set(out)];
	}
}

/**
 * The server's custom role records that no definition explains (Repair on the server):
 * - roles named exactly `<space>_cr_<key>` (customRoleKeyOf) whose key has no definition, retired
 *   ones included (deleting those is deleteRole's job);
 * - permissions named exactly `<space>_crp_<key>_<power>` whose key has no live definition (not
 *   retired, applied), or whose definition's `applied` doesn't need that power.
 */
export async function serverLeftovers(
	ops: DmartOps,
	space: string,
	defs: readonly CustomRole[]
): Promise<{ roles: string[]; permissions: string[] }> {
	const known = new Set(defs.map((d) => d.key));
	const needed = new Set(
		defs
			.filter((d) => !d.retired && d.applied !== null)
			.flatMap((d) => rolePermissionNames(space, d.key, d.applied!))
	);
	const roles = (await namesLike(ops, 'role', `${space}_cr_*`)).filter((n) => {
		const key = customRoleKeyOf(n, space);
		return key !== null && !known.has(key);
	});
	const permissions = (await namesLike(ops, 'permission', `${space}_crp_*`)).filter(
		(n) => customPermissionOf(n, space) !== null && !needed.has(n)
	);
	return { roles: roles.sort(), permissions: permissions.sort() };
}

/**
 * Whether the server enforces folder content policies (`ENFORCE_FOLDER_CONTENT_POLICY`, which
 * custom roles need: without it a Reply holder can leave stray records in a category). Null when
 * it can't be read: no global admin session, or a server that doesn't report it.
 */
export async function enforcesFolderPolicy(ops: DmartOps): Promise<boolean | null> {
	try {
		const v = (await ops.serverSettings()).enforce_folder_content_policy;
		return typeof v === 'boolean' ? v : null;
	} catch {
		return null;
	}
}
