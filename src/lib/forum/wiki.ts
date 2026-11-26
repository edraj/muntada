// Wiki posts (model/wiki.ts): marking a thread a wiki, a member's edit of someone else's wiki
// text, the records that keep who wrote what, and whether the forum has them yet.
import { create, getEntry, patch, query } from '$lib/dmart/client';
import { editedAtAsStored } from '$lib/model/revisions';
import { attachmentSubpath, SUB, WIKI_READY } from '$lib/model/paths';
import { wikiEditOf, wikiStamp, type WikiEdit, type WikiEditBody } from '$lib/model/wiki';
import type { Thread } from '$lib/model/types';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { automodOn, checkEdit } from './automod';
import { replacePlaceholders, uploadPending } from './media';
import { memberTagsState, type MemberTagsState } from './upgrade';

/* ------------------------------------------------------------------ readiness */

/**
 * Whether "Update forum" has brought wiki posts (their grants and the thread schemas' flag): one
 * read of the marker its `wiki` step writes last (as probeModLog).
 */
export async function probeWiki(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, WIKI_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeWiki through the shared cache (tagged with /settings, where the marker is written). */
export function cachedWikiState(): Cached<MemberTagsState> {
	return cached('wiki:state', [SUB.settings], probeWiki);
}

/* ------------------------------------------------------------------ writes */

/**
 * Marks the thread a wiki, or no longer one: a body-only patch of the flag, through the author's
 * own update (member_own) or a moderator's (mod_all). Not a content edit: no `edited_at`.
 */
export async function setWiki(thread: Thread, on: boolean): Promise<void> {
	await patch('content', thread.ref.subpath, thread.ref.shortname, {
		payload: { content_type: 'json', body: { wiki: on } }
	});
	invalidate(thread.ref.subpath);
}

/**
 * Records an edit of the thread's text as a `comment` on it (model/wiki.ts): dmart makes the
 * caller its owner and stamps it. `body` is the text the edit writes; the version it replaces is
 * the thread's current one. Resolves with the date the edit must give the thread's `edited_at`:
 * dmart's stamp of the record (wikiStamp), which is how the history finds the record of a version;
 * null when dmart's answer holds none (the edit then shows without a name).
 */
export async function recordWikiEdit(thread: Thread, body: string): Promise<string | null> {
	const record: WikiEditBody = {
		body,
		prev_at: editedAtAsStored(thread) ?? '',
		prev: thread.body.body
	};
	const rec = await create('comment', attachmentSubpath(thread.ref), 'auto', {
		is_active: true,
		payload: { content_type: 'json', body: record }
	});
	invalidate(attachmentSubpath(thread.ref));
	return wikiStamp((rec?.attributes as Record<string, unknown> | undefined)?.created_at);
}

/**
 * A wiki edit of someone else's thread (a member who may reply in its category, or staff): its
 * pictures uploaded first, then the record (refused, the edit is not made), then a patch of the
 * text and its edit date (the record's stamp) only, which is all the wiki grant lets through
 * (never `revisions`: the record keeps the replaced text instead). Resolves with the names of the
 * files that failed. A record whose patch then fails matches no version and is left out of the
 * history.
 */
export async function editWiki(
	thread: Thread,
	text: string,
	files: readonly File[]
): Promise<string[]> {
	const up = await uploadPending(thread.ref, text, files);
	const body = replacePlaceholders(text, up.urls);
	if (body === thread.body.body) return up.failed;
	const at = (await recordWikiEdit(thread, body)) ?? new Date().toISOString();
	await patch('content', thread.ref.subpath, thread.ref.shortname, {
		payload: { content_type: 'json', body: { body, edited_at: at } }
	});
	invalidate(thread.ref.subpath);
	// the forum's auto-moderation puts back the text of an edit with a blocked word
	if (automodOn()) await checkEdit(thread.ref, { body });
	return up.failed;
}

/* ------------------------------------------------------------------ the history */

const PAGE = 500;
const MAX_PAGES = 10;

/** The well-formed wiki edit records on the thread (model/wiki.ts wikiEditOf), oldest first. */
export async function listWikiEdits(thread: Thread): Promise<WikiEdit[]> {
	const out: WikiEdit[] = [];
	for (let page = 0; page < MAX_PAGES; page++) {
		const { records } = await query({
			type: 'attachments',
			subpath: attachmentSubpath(thread.ref),
			exact_subpath: true,
			filter_types: ['comment'],
			sort_by: 'created_at',
			sort_type: 'ascending',
			retrieve_json_payload: true,
			offset: page * PAGE,
			limit: PAGE
		});
		for (const r of records) {
			const e = wikiEditOf(r);
			if (e) out.push(e);
		}
		if (records.length < PAGE) break;
	}
	return out;
}

/**
 * listWikiEdits through the shared cache, for the history dialog (tagged with the thread's
 * attachment folder, which recordWikiEdit invalidates).
 */
export function cachedWikiEdits(thread: Thread): Cached<WikiEdit[]> {
	const at = attachmentSubpath(thread.ref);
	return cached(`wiki:edits:${at}`, [at], () => listWikiEdits(thread));
}
