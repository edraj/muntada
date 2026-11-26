/*
 * Auto-moderation's reads and writes (model/automod.ts has the rules' shape). The rules are staff
 * data: an admin writes /automod/rules from Settings, moderators read it; members never do. The
 * montada_automod dmart plugin applies them while the write is answered, so the app learns what
 * happened to a post by reading it back (checkPlaced, checkEdit), and only while the forum says
 * rules are on (`features.automod`, which the admin's save keeps in step).
 */
import { DmartError, getEntry } from '$lib/dmart/client';
import { AUTOMOD_SHORTNAME, normalizeAutomod, type AutomodRules } from '$lib/model/automod';
import { AUTOMOD_READY, SUB, pendingPath } from '$lib/model/paths';
import type { ForumSettings, PostRef } from '$lib/model/types';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { forum } from '$lib/state/forum.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

/** A post (or an edit) the forum's auto-moderation refused: it holds a blocked word. */
export class AutomodBlockedError extends Error {
	constructor(readonly kind: 'post' | 'edit') {
		super('automod.blocked');
	}
}

/** Whether the forum's rules are on (the admin's save keeps the flag in step with them). */
export function automodOn(s: ForumSettings | null | undefined = forum.settings): boolean {
	return s?.features.automod === true;
}

/** Whether the forum is ready for auto-moderation: its marker is there ("Update forum"). */
export async function probeAutomod(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, AUTOMOD_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeAutomod through the shared cache (the settings folder holds the marker). */
export function cachedAutomodState(): Cached<MemberTagsState> {
	return cached('admin:automod-state', [SUB.settings], probeAutomod);
}

/** The stored rules (staff only: a member's read is refused, an empty forum's is blank). */
export async function loadAutomodRules(): Promise<AutomodRules> {
	const e = await getEntry('content', SUB.automod, AUTOMOD_SHORTNAME);
	return normalizeAutomod(e?.payload?.body);
}

/** Whether the entry is there (a read the reader may not make counts as not there). */
async function exists(ref: PostRef): Promise<boolean> {
	try {
		return (await getEntry('content', ref.subpath, ref.shortname)) !== null;
	} catch (e) {
		if (e instanceof DmartError && (e.status === 401 || e.status === 403)) return false;
		throw e;
	}
}

/**
 * Where a post the writer just made in a category is now (rules on only; the plugin acted before
 * the create answered): still there (`placed`), moved into its author's approval-queue folder
 * for review (`held`, with that place), or removed for a blocked word (`blocked`).
 */
export async function checkPlaced(
	ref: PostRef,
	o: { author: string; category: string; thread: string | null }
): Promise<{ state: 'placed' } | { state: 'held'; ref: PostRef } | { state: 'blocked' }> {
	if (await exists(ref)) return { state: 'placed' };
	const waiting = {
		subpath: pendingPath(o.author, o.category, o.thread),
		shortname: ref.shortname
	};
	if (await exists(waiting)) return { state: 'held', ref: waiting };
	return { state: 'blocked' };
}

/**
 * After an edit of a post's title or text (rules on only): throws AutomodBlockedError when the
 * stored post doesn't hold what was sent (the plugin put back what it was: a blocked word).
 */
export async function checkEdit(
	ref: PostRef,
	sent: { title?: string; body?: string }
): Promise<void> {
	const e = await getEntry('content', ref.subpath, ref.shortname);
	const body = (e?.payload?.body ?? null) as { title?: unknown; body?: unknown } | null;
	if (!body) return;
	if (
		(sent.body !== undefined && body.body !== sent.body) ||
		(sent.title !== undefined && body.title !== sent.title)
	)
		throw new AutomodBlockedError('edit');
}
