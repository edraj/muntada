// A person's own role, direct tags and direct custom roles (spec "Upgrading own_role", Users
// page): all live in their admin-only `/people/<user>` record, and every change recalculates them.
import { DmartError } from '$lib/dmart/client';
import { liveRoleKeys } from '$lib/forum/badges/rules';
import { isBuiltinTag } from '$lib/model/defaults';
import type { AccountRole } from '$lib/model/types';
import { session } from '$lib/state/session.svelte';
import { getPerson, roleKeyList, stringList } from './badgeData';
import { exclusive } from './bookkeeping';
import { currentSettings } from './settingsAdmin';
import {
	FOREIGN_ROLES,
	NOT_FOUND,
	SELF,
	forumAccounts,
	manageBlock,
	type ForumUser
} from './users';

export { getPerson };

const ROLES: readonly AccountRole[] = ['member', 'moderator', 'admin'];

/** The visible forum account, or a NOT_FOUND DmartError. */
async function accountOf(user: string): Promise<ForumUser> {
	const a = (await forumAccounts([user])).get(user);
	if (!a || a.role === 'anonymous')
		throw new DmartError(`user ${user} not found`, 404, NOT_FOUND, 404);
	return a;
}

/**
 * Sets the custom tags given to `user` directly (built-ins come from roles and threads, and are
 * refused), then recalculates them. Works on every account, the caller's own included.
 */
export async function setDirectTags(user: string, tags: string[]): Promise<{ failed: string[] }> {
	const clean = stringList(tags);
	if (clean.some(isBuiltinTag)) throw new Error('membertags.err_builtin_direct');
	await accountOf(user);
	return exclusive((recalc) => recalc([user], { change: (p) => ({ ...p, tags: clean }) }));
}

/**
 * Sets the custom roles given to `user` directly, then recalculates them. Only live roles can be
 * given (neither retired nor still to apply on the server): any other key is refused
 * (`membertags.err_custom_role`) without writing. Works on every account; the bookkeeping
 * changes no role on the caller's own account or one holding roles from outside the forum.
 */
export async function setDirectCustomRoles(
	user: string,
	keys: string[]
): Promise<{ failed: string[] }> {
	const live = liveRoleKeys((await currentSettings()).custom_roles);
	if (stringList(keys).some((k) => !live.includes(k)))
		throw new Error('membertags.err_custom_role');
	const clean = roleKeyList(keys);
	await accountOf(user);
	return exclusive((recalc) => recalc([user], { change: (p) => ({ ...p, custom_roles: clean }) }));
}

/**
 * The Users page's role control: stores `role` as the person's own role, then recalculates
 * them (a Moderator group can keep the account above it). Refused, with the same DmartError
 * types as setForumRoles and without writing, for the caller's own account (SELF), an account
 * holding roles from outside the forum (FOREIGN_ROLES; a custom role without a definition is
 * one) and one that isn't visible (NOT_FOUND).
 */
export async function setOwnRole(user: string, role: AccountRole): Promise<{ failed: string[] }> {
	if (!ROLES.includes(role)) throw new Error('membertags.err_role');
	const known = (await currentSettings()).custom_roles.map((r) => r.key);
	const block = manageBlock(await accountOf(user), session.user?.shortname ?? null, known);
	if (block === 'self')
		throw new DmartError('you cannot change your own account here', 403, SELF, null);
	if (block === 'foreign')
		throw new DmartError(`${user} holds roles from outside the forum`, 403, FOREIGN_ROLES, null);
	return exclusive((recalc) => recalc([user], { change: (p) => ({ ...p, own_role: role }) }));
}
