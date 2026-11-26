/*
 * The forum's Rules and About pages (model/forumPages.ts): the read of /settings/pages, which only
 * /rules and /about make (every other page knows which pages exist from the forum settings'
 * `pages`), and the probe of the marker "Update forum" writes, which only the admin's card reads.
 */
import { getEntry } from '$lib/dmart/client';
import { normalizeForumPages, type ForumPages } from '$lib/model/forumPages';
import { FORUM_PAGES, PAGES_READY, SUB } from '$lib/model/paths';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

/** The pages as stored; both empty when none were ever saved. */
export async function fetchForumPages(): Promise<ForumPages> {
	const e = await getEntry('content', SUB.settings, FORUM_PAGES);
	return normalizeForumPages(e?.payload?.body);
}

/** fetchForumPages through the shared cache (tagged with the settings folder, where they live). */
export function cachedForumPages(): Cached<ForumPages> {
	return cached('forum-pages', [SUB.settings], fetchForumPages);
}

/** Whether the forum is ready for the pages: its marker is there ("Update forum"). */
export async function probeForumPages(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, PAGES_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeForumPages through the shared cache (the settings folder holds the marker). */
export function cachedForumPagesState(): Cached<MemberTagsState> {
	return cached('admin:pages-state', [SUB.settings], probeForumPages);
}
