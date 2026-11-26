/*
 * "Delete my account" (round 2, feature 5): a member deletes their own account from their profile.
 *
 * dmart 1.8.2's `POST /user/delete` (client.ts deleteOwnAccount) is a soft delete by default: the
 * account can no longer sign in and no one can read it, nothing it owns is touched (its threads,
 * replies, reactions and profile stay), nobody can undo it and the name stays taken. dmart lets
 * any account delete itself, staff included: the refusals below are the app's own.
 *
 * Before the delete, while the account can still write, the member's profile is wiped
 * (wipeOwnProfile): the display name becomes the forum's "Deleted member" (in the forum's
 * language), the bio and signature are emptied, the picture is removed, and the entry is marked
 * inactive. That mark is what the app reads as a deleted account (Profile.deleted): the members
 * directory and the @mention suggestions leave it out, Top contributors skips it, its avatar is a
 * plain glyph and its profile page says so. Old posts keep showing the profile's name, so every
 * layout shows "Deleted member" by itself. The next "Update forum" also tags the profile unlisted
 * (its `directory` step unlists every account that is gone).
 */
import { DmartError, remove, update } from '$lib/dmart/client';
import { profilePath } from '$lib/model/paths';
import type { ForumRole } from '$lib/model/types';
import { invalidate } from '$lib/state/cache.svelte';
import { AVATAR_SHORTNAME, PROFILE_SHORTNAME, forgetProfile } from './profiles';

/** Why this account can't delete itself here; null when it can. */
export type DeleteRefusal = 'staff' | 'suspended' | 'server_admin';

/**
 * Whether the account may delete itself from the forum (pure). Refused: a built-in moderator or
 * admin and anyone who moderates a category through a custom role (staff are demoted first, which
 * also keeps the forum's last admin), a suspended member (its profile can't be wiped: the
 * suspended role writes nothing but presence), and a dmart global admin (the server's own).
 */
export function deleteRefusal(i: {
	role: ForumRole;
	moderatesAny: boolean;
	suspended: boolean;
	globalAdmin: boolean;
}): DeleteRefusal | null {
	if (i.globalAdmin) return 'server_admin';
	if (i.role === 'admin' || i.role === 'moderator' || i.moderatesAny) return 'staff';
	if (i.suspended) return 'suspended';
	return null;
}

/** OBJECT_NOT_FOUND (220) or SHORTNAME_DOES_NOT_EXIST (404): there is no picture to remove. */
const isGone = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

/**
 * Wipes `user`'s own profile before the account is deleted: `name` (the forum's "Deleted member")
 * as the display name, no bio, no signature (even with signatures switched off), hidden from
 * "Who's online", no language, no picture, and the entry marked inactive. Idempotent: run again
 * after a partial failure, it finishes the job. A member who never signed in has no profile: the
 * write then fails, and nothing was deleted.
 */
export async function wipeOwnProfile(user: string, name: string): Promise<void> {
	try {
		// `update` replaces the stored body: nothing of the old profile is left in it
		await update('content', profilePath(user), PROFILE_SHORTNAME, {
			is_active: false,
			payload: {
				content_type: 'json',
				body: { displayname: name, bio: '', signature: '', locale: null, show_online: false }
			}
		});
		try {
			await remove('media', `${profilePath(user)}/${PROFILE_SHORTNAME}`, AVATAR_SHORTNAME);
		} catch (e) {
			if (!isGone(e)) throw e;
		}
	} finally {
		forgetProfile(user);
		invalidate(profilePath(user));
	}
}
