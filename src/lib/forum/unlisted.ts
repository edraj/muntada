/*
 * Unlisted profiles: the members directory (/members) leaves out a profile tagged UNLISTED_TAG.
 * That is a banned account's (setBanned tags it on a ban and untags it on an unban), and an
 * account's that holds no forum role, such as the global admin that installed the forum (the
 * installer's `directory` step tags those, and catches up with bans made outside the forum).
 *
 * Only forum admins (admin_space on `profiles`) and global admins write a profile's tags: a
 * member's own profile grant refuses `tags`, so no one unlists or relists themselves. The tag is
 * neutral on purpose: profiles are public to read, and a "banned" tag would publish the ban.
 */
import { getEntry, update } from '$lib/dmart/client';
import { profilePath } from '$lib/model/paths';
import { forumRoleOf } from '$lib/model/tiers';

export const UNLISTED_TAG = 'unlisted';
const PROFILE = 'profile';

/** A stored entry's tags (dmart leaves an empty list out of its answers). */
function tagsOf(tags: unknown): string[] {
	return Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : [];
}

export function isUnlisted(tags: unknown): boolean {
	return tagsOf(tags).includes(UNLISTED_TAG);
}

/**
 * `tags` with the unlisted tag added (`unlisted`) or taken out, every other tag kept; null when
 * they already say so.
 */
export function withUnlisted(tags: unknown, unlisted: boolean): string[] | null {
	const now = tagsOf(tags);
	if (now.includes(UNLISTED_TAG) === unlisted) return null;
	return unlisted ? [...now, UNLISTED_TAG] : now.filter((t) => t !== UNLISTED_TAG);
}

/**
 * Whether the directory leaves out the profile of this account: gone, deactivated (banned), or
 * holding no forum role (a suspended member keeps its place: it is still a member).
 */
export function shouldUnlist(
	account: { is_active?: unknown; roles?: unknown } | undefined,
	space: string
): boolean {
	if (!account || account.is_active === false) return true;
	const roles = Array.isArray(account.roles) ? (account.roles as string[]) : [];
	return forumRoleOf(roles, space) === 'anonymous';
}

/**
 * Unlists (or lists again) `user`'s profile, writing only its tags. 'missing' when the user has
 * no profile (never signed in: nothing to list), 'same' when it already says so.
 */
export async function setUnlisted(
	user: string,
	unlisted: boolean,
	opts?: { space?: string }
): Promise<'missing' | 'same' | 'changed'> {
	const e = (await getEntry('content', profilePath(user), PROFILE, opts)) as {
		tags?: unknown;
	} | null;
	if (!e) return 'missing';
	const next = withUnlisted(e.tags, unlisted);
	if (!next) return 'same';
	await update('content', profilePath(user), PROFILE, { tags: next }, opts);
	return 'changed';
}
