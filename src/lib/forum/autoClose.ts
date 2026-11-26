/*
 * Auto-close's readiness (model/autoClose.ts has the rules; the montada_jobs plugin closes the
 * threads). Only the admin's category form reads the marker "Update forum" writes; readers need
 * none: no thread carries the mark before it.
 */
import { getEntry } from '$lib/dmart/client';
import { AUTO_CLOSE_READY, SUB } from '$lib/model/paths';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

/** Whether the forum is ready for auto-close: its marker is there ("Update forum"). */
export async function probeAutoClose(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, AUTO_CLOSE_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeAutoClose through the shared cache (the settings folder holds the marker). */
export function cachedAutoCloseState(): Cached<MemberTagsState> {
	return cached('admin:auto-close-state', [SUB.settings], probeAutoClose);
}
