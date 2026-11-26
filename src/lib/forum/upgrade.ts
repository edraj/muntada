import { DmartError, getEntry } from '$lib/dmart/client';
import { REPLY_LEVELS_READY, ROLES_READY, SUB } from '$lib/model/paths';
import { cached, type Cached } from '$lib/state/cache.svelte';

/**
 * Whether dmart refused a member's own read marks, follows, saved posts or mutes (/reads,
 * /follows, /saved, /prefs) because the forum predates them: installed by an older version and
 * not updated since (review C1). dmart answers a missing grant with 401 too; only `jwtauth` means
 * the session itself is gone.
 */
export function needsForumUpdate(e: unknown): boolean {
	if (!(e instanceof DmartError) || e.type === 'jwtauth') return false;
	return e.code === 401 || e.status === 401 || e.status === 403;
}

/**
 * Whether the forum has member tags' data (ruling R16): `ready` once "Update forum" added them,
 * `needs_update` before, `unknown` when the check itself failed (the next one decides).
 */
export type MemberTagsState = 'ready' | 'needs_update' | 'unknown';

/**
 * What a read of the `/people` folder entry says. "Update forum" makes that folder together with
 * the grants that let a forum admin read it. dmart answers an entry that isn't there with "not
 * found" before it checks any grant (seen live), so a missing folder is `found: false`; a folder
 * there that the admin may not read is a refusal (needsForumUpdate). Either needs the update.
 * A /badges or /people query can't tell: dmart answers one on a missing folder, or without a
 * grant, with an empty list.
 */
export function memberTagsState(r: { found: boolean } | { error: unknown }): MemberTagsState {
	if ('found' in r) return r.found ? 'ready' : 'needs_update';
	return needsForumUpdate(r.error) ? 'needs_update' : 'unknown';
}

/** Checks the forum with one read of the `/people` folder entry (memberTagsState). */
export async function probeMemberTags(): Promise<MemberTagsState> {
	try {
		return memberTagsState({ found: (await getEntry('folder', '/', 'people')) !== null });
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/**
 * probeMemberTags through the shared cache, for pages that only show a hint and turn writes off
 * (the Member tags and Groups pages). Tagged `/people`, so the Re-apply that ends "Update forum"
 * in this tab refreshes it.
 */
export function cachedMemberTagsState(): Cached<MemberTagsState> {
	return cached('admin:member-tags-state', [SUB.people], probeMemberTags);
}

/**
 * Whether the forum is ready for custom roles and private categories, as probeMemberTags with one
 * read: the marker (`/settings/custom_roles_ready`) "Update forum" writes at the end of its `roles`
 * step. Not `/c/priv`, which the update's first step makes: an update that stopped at `reports`
 * or `permissions` would leave the old `mod_all` (on all of `c`) reaching `c/priv`. The stored
 * settings also accept what the Roles pages save (`ceiling`) only after the update's `schemas`
 * step, so until then every save would be refused.
 */
export async function probeCustomRoles(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, ROLES_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/**
 * probeCustomRoles through the shared cache, for the Roles pages and the category form (they show
 * the update hint, turn writes off and hold back the private access level until it is `ready`).
 * Tagged with the settings folder, where "Update forum" writes the marker.
 */
export function cachedCustomRolesState(): Cached<MemberTagsState> {
	return cached('admin:custom-roles-state', [SUB.settings], probeCustomRoles);
}

/**
 * Whether the forum is ready for the two members-reply access levels, as probeCustomRoles with
 * one read: the marker (`/settings/reply_levels_ready`) the install and "Update forum" write once
 * the grants for those levels are in place. Until then the category form does not offer them.
 */
export async function probeReplyLevels(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, REPLY_LEVELS_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/**
 * probeReplyLevels through the shared cache, for the category form (it holds back the reply
 * access levels until `ready`). Tagged with the settings folder, where the marker is written.
 */
export function cachedReplyLevelsState(): Cached<MemberTagsState> {
	return cached('admin:reply-levels-state', [SUB.settings], probeReplyLevels);
}
