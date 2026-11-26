// The account checks a forum admin's change runs before writing (users.ts, and the suspensions
// the front office offers staff: feature 7), kept out of the back office's folder so the front
// office may load them. What a forum admin may change (verified live, spec §19; moderation probe
// §4): only an account it can see (the `admin_users` row filter), never its own, never one
// holding a role or group it can't grant.
import { getConfig } from '$lib/config';
import { DmartError, query } from '$lib/dmart/client';
import { customRoleKeyOf } from '$lib/model/customRoles';
import { session } from '$lib/state/session.svelte';

/** DmartError.type: the account holds a role or group the forum admin can't grant. */
export const FOREIGN_ROLES = 'foreign_roles';
/** DmartError.type: the caller tried to change its own role or ban itself. */
export const SELF = 'self';
/** DmartError.type: the account is gone, or outside the forum (the row filter hides it). */
export const NOT_FOUND = 'not_found';
/** DmartError.type: the account is suspended: its roles wait for the suspension to be lifted. */
export const SUSPENDED = 'suspended';
/**
 * DmartError.type: the account holds the suspended role, but its suspension record (the roles to
 * give back) is gone: its roles are to be set on the users page.
 */
export const RECORD_MISSING = 'record_missing';
/** Roles dmart gives every signed-in account at check time; they never block anything. */
const IMPLICIT_ROLES = ['logged_in'];

const MGMT = { space: 'management' } as const;
const USERS = '/users';

/**
 * Roles a forum admin may grant: the forum's own (they carry grantable_by: [<space>_admin]): the
 * ladder, the visitor roles, the suspended role (feature 7) and the trusted role (feature 8).
 */
export function grantableRoles(s: string): string[] {
	return ['branding', 'public', 'member', 'moderator', 'admin', 'suspended', 'trusted'].map(
		(r) => `${s}_${r}`
	);
}

/**
 * True when the account holds a role or group the forum admin can't grant (dmart's rule). A
 * custom role is the forum's own when it has a definition (`known`: every definition's key,
 * retired included), since its dmart role lets the forum admin grant it. One without is
 * foreign: its dmart role may be gone, which puts the account out of the forum admin's reach.
 */
export function holdsForeign(
	a: { roles: string[]; groups: string[] },
	s: string,
	known: readonly string[]
): boolean {
	const ok = [...grantableRoles(s), ...IMPLICIT_ROLES];
	const own = (r: string) => {
		const key = customRoleKeyOf(r, s);
		return key !== null && known.includes(key);
	};
	return a.groups.length > 0 || a.roles.some((r) => !ok.includes(r) && !own(r));
}

/** The account's roles and groups, or null when the caller can't see it. */
export async function accountOf(
	user: string
): Promise<{ roles: string[]; groups: string[] } | null> {
	const { records } = await query(
		{ type: 'search', subpath: USERS, filter_types: ['user'], filter_shortnames: [user], limit: 1 },
		MGMT
	);
	const rec = records.find((r) => r.shortname === user);
	if (!rec) return null;
	const a = (rec.attributes ?? {}) as { roles?: unknown; groups?: unknown };
	return {
		roles: Array.isArray(a.roles) ? (a.roles as string[]) : [],
		groups: Array.isArray(a.groups) ? (a.groups as string[]) : []
	};
}

/**
 * The account, once it is one this forum admin may change: not the caller, visible, and
 * holding nothing the admin can't grant. dmart refuses those too (verified for roles in §19
 * and for bans in tests/integration/moderation.int.test.ts); refusing here first keeps the
 * reason clear and never leans on the server alone.
 */
export async function manageable(
	user: string,
	known: readonly string[]
): Promise<{ roles: string[]; groups: string[] }> {
	if (session.user && session.user.shortname === user)
		throw new DmartError('you cannot change your own account here', 403, SELF, null);
	const account = await accountOf(user);
	if (!account) throw new DmartError(`user ${user} not found`, 404, NOT_FOUND, 404);
	if (holdsForeign(account, getConfig().space, known))
		throw new DmartError(`${user} holds roles from outside the forum`, 403, FOREIGN_ROLES, null);
	return account;
}
