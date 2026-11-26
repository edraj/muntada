/*
 * Post templates' readiness (model/template.ts has the rules). The starting texts come with the
 * categories; only the admin's category form reads the marker "Update forum" writes. Readers need
 * none: no category holds a starting text before it.
 */
import { getEntry } from '$lib/dmart/client';
import { SUB, TEMPLATES_READY } from '$lib/model/paths';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

/** Whether the forum is ready for post templates: its marker is there ("Update forum"). */
export async function probeTemplates(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, TEMPLATES_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeTemplates through the shared cache (the settings folder holds the marker). */
export function cachedTemplatesState(): Cached<MemberTagsState> {
	return cached('admin:templates-state', [SUB.settings], probeTemplates);
}
