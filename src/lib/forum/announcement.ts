/*
 * The announcement bar's reads and the reader's dismissal (model/announcement.ts has the rules).
 * The announcement itself comes with the forum settings; only the admin's card reads the marker
 * "Update forum" writes, and a reader's dismissal stays in this browser.
 */
import { getEntry } from '$lib/dmart/client';
import { announcementKey } from '$lib/model/announcement';
import { ANNOUNCEMENT_READY, SUB } from '$lib/model/paths';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

/** Where this browser keeps the key of the announcement it dismissed last. */
const DISMISSED = 'montada.announcement.dismissed';

/** Whether the forum is ready for the announcement bar: its marker is there ("Update forum"). */
export async function probeAnnouncement(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, ANNOUNCEMENT_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeAnnouncement through the shared cache (the settings folder holds the marker). */
export function cachedAnnouncementState(): Cached<MemberTagsState> {
	return cached('admin:announcement-state', [SUB.settings], probeAnnouncement);
}

/** Whether this browser dismissed the announcement with this text. */
export function dismissedHere(text: string): boolean {
	try {
		return localStorage.getItem(DISMISSED) === announcementKey(text);
	} catch {
		return false;
	}
}

/** Remembers in this browser that the announcement with this text was dismissed. */
export function dismissHere(text: string): void {
	try {
		localStorage.setItem(DISMISSED, announcementKey(text));
	} catch {
		// storage unavailable: dismissed for this page only
	}
}
