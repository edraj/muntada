// Custom roles as the forum admin manages them (custom roles spec, "Changes that need the
// sign-in", "Delete", "Category changes"). A role's definition lives in settings
// (`custom_roles`), saved through updateSettings on a fresh read and changing only that role;
// its records on the server are written through `ops` (roleServer.ts), a global admin's session.
// Every change runs in the same order: the definition first, then the server, then `applied`,
// so a failure leaves the role "Not applied" (or "Being deleted") on the Roles page, never a role
// that allows more than its old and new powers together, and running it again finishes it.
import { getConfig } from '$lib/config';
import { query, type DmartOps } from '$lib/dmart/client';
import { newKey } from '$lib/forum/badges/keys';
import { fetchCategories } from '$lib/forum/settings';
import {
	CUSTOM_ROLE_KEY,
	POWERS,
	buildRolePermissions,
	customPermissionOf,
	customRoleKeyOf,
	customRoleName,
	isGrantableCategory,
	maxPowers,
	rolePermissionNames,
	roleStatus,
	samePowers,
	withoutCategory
} from '$lib/model/customRoles';
import { SUB } from '$lib/model/paths';
import type { Category, CustomRole, I18nText, Power } from '$lib/model/types';
import { invalidate } from '$lib/state/cache.svelte';
import { allPeople, cleanGroup, listGroups } from './badgeData';
import { exclusive, markStale, type Progress } from './bookkeeping';
import {
	applyOnServer,
	enforcesFolderPolicy,
	removeFromServer,
	removePermissions,
	serverLeftovers
} from './roleServer';
import { currentSettings, hasText, updateSettings } from './settingsAdmin';
import { customRoleHolders } from './users';

const MGMT = { space: 'management' } as const;
/** fetchCategories reads one page of this many. */
const CATEGORIES_PAGE = 1000;
const space = () => getConfig().space;

/** The steps of a change, as the prompt names the one that failed. */
export type RoleStep = 'definition' | 'server' | 'applied' | 'people' | 'remove';

/**
 * A step of a change failed (dmart, network, a closed session): the role is left as the Roles
 * page shows it (Not applied, Being deleted), and running the change again finishes it. `cause`
 * is the error itself: the prompt reads it to tell a closed session from any other failure
 * (promptAfterError(e.cause, 'run')). The message is the cause's.
 */
export class RoleStepError extends Error {
	readonly step: RoleStep;
	override readonly cause: unknown;
	constructor(step: RoleStep, cause: unknown) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
		this.name = 'RoleStepError';
		this.step = step;
		this.cause = cause;
	}
}

/** A change refused before it wrote anything (its message is the i18n key): never a step error. */
class Refusal extends Error {}

async function step<T>(name: RoleStep, run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (e) {
		if (e instanceof Refusal) throw e;
		throw new RoleStepError(name, e);
	}
}

const trimText = (t: I18nText | undefined): I18nText => ({
	en: t?.en?.trim() ?? '',
	ar: t?.ar?.trim() ?? ''
});

/** The live definition of `key` in `roles`: not missing, not retired; else roles.err_role_gone. */
function liveDef(roles: readonly CustomRole[], key: string): CustomRole {
	const r = roles.find((x) => x.key === key);
	if (!r || r.retired) throw new Refusal('roles.err_role_gone');
	return r;
}

/** `roles` with the role of `key` replaced by `change(it)`. */
const replace = (
	roles: readonly CustomRole[],
	key: string,
	change: (r: CustomRole) => CustomRole
) => roles.map((r) => (r.key === key ? change(r) : r));

/**
 * What keeps a role from saving, as i18n keys (empty when it can be saved): a key that isn't one
 * (`roles.err_key`) or is one of `others` (`roles.err_key_taken`; for a new role, `others` is
 * every definition, retired ones included, as keys are never reused), no name in either
 * language, and a category that isn't one of `categories` or that a role can't grant (a key
 * holding `__`, which dmart would read as a magic word), or a level that isn't a power
 * (`roles.err_unknown_category`).
 */
export function validateRole(
	r: CustomRole,
	others: readonly CustomRole[],
	categories: readonly Category[]
): string[] {
	const errs: string[] = [];
	if (!CUSTOM_ROLE_KEY.test(r.key)) errs.push('roles.err_key');
	else if (others.some((o) => o.key === r.key)) errs.push('roles.err_key_taken');
	if (!hasText(r.name)) errs.push('roles.err_name_required');
	const cats = new Set(categories.map((c) => c.key));
	if (
		Object.entries(r.powers).some(
			([k, p]) => !cats.has(k) || !isGrantableCategory(k) || !POWERS.includes(p)
		)
	)
		errs.push('roles.err_unknown_category');
	return errs;
}

/** The space can hold custom role names (buildRolePermissions refuses one past 41 characters). */
function checkSpace(r: CustomRole): void {
	if (space().length > 41) throw new Refusal('roles.err_space_too_long');
	buildRolePermissions(space(), r);
}

/**
 * A key for a new role (`r` + 8 random characters): never one of `taken` (every definition's
 * key, retired included) nor one whose dmart role `<space>_cr_<key>` exists (read through the
 * elevated `ops`). `random` is injectable for tests.
 */
export async function pickRoleKey(
	ops: DmartOps,
	taken: readonly string[],
	random?: () => number
): Promise<string> {
	for (let i = 0; i < 20; i++) {
		const key = newKey('r', random);
		if (taken.includes(key)) continue;
		if (await ops.getEntry('role', '/roles', customRoleName(space(), key), MGMT)) continue;
		return key;
	}
	throw new Error('roles.err_key');
}

/**
 * Renames a role or changes its description: settings only (the dmart role's displayname
 * follows at its next apply). Refused with `roles.err_name_required` without a name, and with
 * `roles.err_role_gone` for a role that is gone or being deleted.
 */
export async function saveRoleText(
	key: string,
	name: I18nText,
	description: I18nText
): Promise<void> {
	const n = trimText(name);
	if (!hasText(n)) throw new Error('roles.err_name_required');
	const d = trimText(description);
	await updateSettings((s) => {
		liveDef(s.custom_roles, key);
		return {
			...s,
			custom_roles: replace(s.custom_roles, key, (r) => ({ ...r, name: n, description: d }))
		};
	});
}

/** The most the server may grant now: the ceiling of an unfinished apply, else `applied`. */
const grantsAtMost = (r: CustomRole): Record<string, Power> => r.ceiling ?? r.applied ?? {};

/**
 * `r` about to be applied with `powers`: its ceiling raised to cover them on top of what the
 * server may grant now (ruling R7). Stored before any server write, so until step 3 finishes
 * the role reads Not applied and keyHeldByRole keeps every category it may grant on.
 */
const raised = (r: CustomRole, powers: Readonly<Record<string, Power>>): CustomRole => ({
	...r,
	ceiling: maxPowers(grantsAtMost(r), powers)
});

/**
 * Steps 2 and 3 for `role` (its key, names, powers and ceiling as stored by step 1): the
 * server, then `applied` = exactly the powers the server was given. The ceiling is removed only
 * when the stored powers are still those powers; otherwise (another admin saved or applied
 * meanwhile) it is kept, raised to cover them too, so the role reads Not applied until the stored
 * powers are applied (Review Focus 1). A
 * role retired or deleted meanwhile (another tab's delete) is refused (`roles.err_role_gone`)
 * before the server, and again before `applied`: then what step 2 wrote may have landed after
 * that delete cleared the server, so it is removed again (Review Focus 2; removeFromServer is
 * the delete's own step, safe to run twice).
 */
async function applyStored(role: CustomRole, ops: DmartOps): Promise<CustomRole> {
	const powers = { ...role.powers };
	await step('server', async () => {
		liveDef((await currentSettings()).custom_roles, role.key);
		await applyOnServer(ops, space(), { ...role, powers });
	});
	let saved: CustomRole | undefined;
	try {
		await step('applied', () =>
			updateSettings((s) => {
				liveDef(s.custom_roles, role.key);
				const custom_roles = replace(s.custom_roles, role.key, (r) => {
					const next: CustomRole = { ...r, applied: powers };
					delete next.ceiling;
					if (!samePowers(r.powers, powers)) next.ceiling = maxPowers(grantsAtMost(r), powers);
					return next;
				});
				saved = custom_roles.find((r) => r.key === role.key);
				return { ...s, custom_roles };
			})
		);
	} catch (e) {
		if (e instanceof Refusal)
			await removeFromServer(ops, space(), role.key).catch((err) =>
				console.error(`montada: could not clear custom role ${role.key} from the server`, err)
			);
		throw e;
	}
	return saved!;
}

/**
 * Creates or edits a role's powers, as `o.mode` says, through `o.ops` (the server admin's
 * session). Checked first on a fresh read, writing nothing when refused: validateRole (its first
 * key), an edit of a role that is gone or being deleted (`roles.err_role_gone`, Review Focus 2),
 * a create whose key is taken (`roles.err_key_taken`), a space too long for custom roles. Then:
 * 1. `definition`: the definition is stored, `powers` = the new ones, `applied` as stored (null
 *    for a new role, added last), and `ceiling` raised over the new powers (ruling R7);
 * 2. `server`: applyOnServer;
 * 3. `applied`: `applied` = the powers step 2 applied, and the ceiling removed when the stored
 *    powers are still those, changing only that role.
 * A failure is a RoleStepError naming its step; the role then reads Not applied (its ceiling
 * stays), and applyRole (Apply now) finishes it. Returns the role as stored at the end.
 */
export async function saveRole(
	next: CustomRole,
	o: { mode: 'create' | 'edit'; ops: DmartOps }
): Promise<CustomRole> {
	const role: CustomRole = {
		key: next.key,
		name: trimText(next.name),
		description: trimText(next.description),
		powers: { ...next.powers },
		applied: null
	};
	const [settings, categories] = await Promise.all([currentSettings(), fetchCategories()]);
	const others = settings.custom_roles.filter((r) => o.mode === 'create' || r.key !== role.key);
	const errs = validateRole(role, others, categories);
	if (errs.length) throw new Refusal(errs[0]);
	if (o.mode === 'edit') liveDef(settings.custom_roles, role.key);
	checkSpace(role);

	let stored: CustomRole | undefined;
	await step('definition', () =>
		updateSettings((s) => {
			if (o.mode === 'create') {
				if (s.custom_roles.some((r) => r.key === role.key))
					throw new Refusal('roles.err_key_taken');
				stored = raised(role, role.powers);
				return { ...s, custom_roles: [...s.custom_roles, stored] };
			}
			liveDef(s.custom_roles, role.key);
			const custom_roles = replace(s.custom_roles, role.key, (r) =>
				raised(
					{ ...r, name: role.name, description: role.description, powers: role.powers },
					role.powers
				)
			);
			stored = custom_roles.find((r) => r.key === role.key);
			return { ...s, custom_roles };
		})
	);
	return applyStored(stored!, o.ops);
}

/**
 * Apply now: saveRole's steps for the stored definition (idempotent): its ceiling raised over
 * its powers (`definition`, before any server write), then steps 2 and 3. Refused with
 * `roles.err_role_gone` for a role that is gone or being deleted (Finish deleting is deleteRole).
 */
export async function applyRole(key: string, ops: DmartOps): Promise<void> {
	checkSpace(liveDef((await currentSettings()).custom_roles, key));
	let stored: CustomRole | undefined;
	await step('definition', () =>
		updateSettings((s) => {
			const custom_roles = replace(s.custom_roles, key, (r) => raised(r, r.powers));
			stored = liveDef(custom_roles, key);
			return { ...s, custom_roles };
		})
	);
	await applyStored(stored!, ops);
}

/**
 * Takes `key` out of every group and /people record, then recalculates everyone who held it: the
 * groups' members, the records naming it, and every account holding its dmart role
 * (customRoleHolders). The definition is retired by then, so the bookkeeping takes the role off
 * their accounts. Returns the people it could not update (a group it could not clean counts for
 * its members, and flags the member tags out of date).
 */
function removeFromPeople(key: string, o?: Progress): Promise<string[]> {
	return exclusive(async (recalc) => {
		const [groups, people, holders] = await Promise.all([
			listGroups(),
			allPeople(),
			customRoleHolders([key])
		]);
		const inGroups = groups.filter((g) => g.custom_roles.includes(key));
		const names = (p: { custom_roles: string[]; applied_custom: string[] | null } | null) =>
			!!p && (p.custom_roles.includes(key) || !!p.applied_custom?.includes(key));
		const users = [
			...new Set([
				...inGroups.flatMap((g) => g.members),
				...[...people].filter(([, p]) => names(p)).map(([u]) => u),
				...holders
			])
		];

		const failed = new Set<string>();
		for (const g of inGroups) {
			try {
				await cleanGroup({ ...g, custom_roles: g.custom_roles.filter((k) => k !== key) });
			} catch (e) {
				console.error(`montada: could not remove custom role ${key} from group ${g.key}`, e);
				g.members.forEach((m) => failed.add(m));
			}
		}
		if (inGroups.length) invalidate(SUB.groups);
		const groupFailed = failed.size > 0;

		const res = await recalc(users, {
			onProgress: o?.onProgress,
			change: (p) =>
				p.custom_roles.includes(key)
					? { ...p, custom_roles: p.custom_roles.filter((k) => k !== key) }
					: p
		});
		res.failed.forEach((u) => failed.add(u));
		if (groupFailed && res.failed.length === 0) {
			// (recalc flags the status itself when one of its own writes failed)
			try {
				await markStale();
			} catch (e) {
				console.error('montada: could not flag member tags as out of date', e);
			}
		}
		return users.filter((u) => failed.has(u));
	});
}

/**
 * Deletes a role; running it again is Finish deleting. Refused with `roles.err_role_gone` for a
 * role that is gone (nothing to do). Otherwise, in this order:
 * 1. `definition`: the definition is marked retired (pickers hide it, the client and the
 *    bookkeeping ignore it); already retired, nothing is written;
 * 2. `people`: removeFromPeople, as the forum admin;
 * 3. `remove`: removeFromServer through `ops`, which also takes the role off the accounts the
 *    bookkeeping can't write (the caller's own, foreign ones, failed writes);
 * 4. `definition`: the definition is dropped, only when no one failed in step 2.
 * A failure is a RoleStepError naming its step, and leaves the role Being deleted. People step 2
 * could not update come back in `failed`, with the role still Being deleted.
 */
export async function deleteRole(
	key: string,
	ops: DmartOps,
	o?: Progress
): Promise<{ failed: string[] }> {
	const now = (await currentSettings()).custom_roles.find((r) => r.key === key);
	if (!now) throw new Refusal('roles.err_role_gone');
	if (!now.retired)
		await step('definition', () =>
			updateSettings((s) => {
				if (!s.custom_roles.some((r) => r.key === key)) throw new Refusal('roles.err_role_gone');
				return {
					...s,
					custom_roles: replace(s.custom_roles, key, (r) => ({ ...r, retired: true }))
				};
			})
		);
	const failed = await step('people', () => removeFromPeople(key, o));
	await step('remove', () => removeFromServer(ops, space(), key));
	if (failed.length) return { failed };
	await step('definition', () =>
		updateSettings((s) => ({ ...s, custom_roles: s.custom_roles.filter((r) => r.key !== key) }))
	);
	return { failed: [] };
}

/**
 * Drops from every role's `powers` the categories that no longer exist (a category deleted
 * while its settings write failed, or deleted while a role was being saved with it), so such a
 * role can be applied without them and the key freed. One settings write, only when needed.
 */
async function dropGoneCategories(): Promise<void> {
	const all = await fetchCategories();
	// a full page may not be every category: then nothing is taken as gone
	if (all.length >= CATEGORIES_PAGE) return;
	const cats = new Set(all.map((c) => c.key));
	const gone = (rs: readonly CustomRole[]) => [
		...new Set(rs.flatMap((r) => Object.keys(r.powers)).filter((k) => !cats.has(k)))
	];
	if (!gone((await currentSettings()).custom_roles).length) return;
	await updateSettings((s) => ({
		...s,
		custom_roles: gone(s.custom_roles).reduce(withoutCategory, s.custom_roles)
	}));
}

/**
 * Repair on the server (and the setup wizard's Update forum): every definition is applied
 * (applyRole) or, retired, finished (deleteRole); then the records no definition explains are
 * removed: each leftover role off the accounts holding it and deleted, then the leftover
 * permissions (serverLeftovers). Just before removing, the definitions are read again, and a
 * record of a role that has a definition by then, or whose definition is not applied (a save in
 * progress, or one that failed above: its own apply converges it), is left alone. `failed`: the
 * keys of the roles, and the names of the records, it could not converge; `enforceOff`: the
 * server does not enforce folder content rules (unknown is not off). Progress counts definitions.
 */
export async function repairRoles(
	ops: DmartOps,
	o?: Progress
): Promise<{ failed: string[]; enforceOff: boolean }> {
	const s = space();
	const failed: string[] = [];
	await dropGoneCategories();

	const defs = (await currentSettings()).custom_roles;
	o?.onProgress?.(0, defs.length);
	let done = 0;
	for (const d of defs) {
		try {
			if (d.retired) {
				if ((await deleteRole(d.key, ops)).failed.length) failed.push(d.key);
			} else await applyRole(d.key, ops);
		} catch (e) {
			console.error(`montada: could not repair custom role ${d.key}`, e);
			failed.push(d.key);
		}
		o?.onProgress?.(++done, defs.length);
	}

	const left = await serverLeftovers(ops, s, (await currentSettings()).custom_roles);
	const fresh = new Map((await currentSettings()).custom_roles.map((d) => [d.key, d]));
	for (const name of left.roles) {
		const key = customRoleKeyOf(name, s);
		if (!key || fresh.has(key)) continue;
		try {
			await removeFromServer(ops, s, key);
		} catch (e) {
			console.error(`montada: could not remove the leftover role ${name}`, e);
			failed.push(name);
		}
	}
	const sweep = left.permissions.filter((name) => {
		const d = fresh.get(customPermissionOf(name, s)?.key ?? '');
		if (!d || d.retired) return true;
		if (roleStatus(d) === 'not_applied') return false;
		return !rolePermissionNames(s, d.key, d.applied ?? {}).includes(name);
	});
	for (const name of sweep) {
		try {
			await removePermissions(ops, [name]);
		} catch (e) {
			console.error(`montada: could not remove the leftover permission ${name}`, e);
			failed.push(name);
		}
	}

	return { failed, enforceOff: (await enforcesFolderPolicy(ops)) === false };
}

/**
 * How many people (accounts holding its dmart role, one `@roles:` count as the forum admin) and
 * groups hold a role, for the Roles list and the delete dialog.
 */
export async function roleHolders(key: string): Promise<{ people: number; groups: number }> {
	const [people, groups] = await Promise.all([peopleHolding(key), listGroups()]);
	return { people, groups: groupsHolding(groups, key) };
}

/** roleHolders for a page of roles, reading the group list once for all of them. */
export async function rolesHolders(
	keys: readonly string[]
): Promise<Map<string, { people: number; groups: number }>> {
	const [people, groups] = await Promise.all([Promise.all(keys.map(peopleHolding)), listGroups()]);
	return new Map(keys.map((k, i) => [k, { people: people[i], groups: groupsHolding(groups, k) }]));
}

async function peopleHolding(key: string): Promise<number> {
	const { total } = await query(
		{
			type: 'search',
			subpath: '/users',
			filter_types: ['user'],
			search: `@roles:${customRoleName(space(), key)}`,
			limit: 1,
			retrieve_total: true
		},
		MGMT
	);
	return total;
}

const groupsHolding = (groups: Awaited<ReturnType<typeof listGroups>>, key: string) =>
	groups.filter((g) => g.custom_roles.includes(key)).length;
