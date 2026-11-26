// Saved replies for staff (round 3, feature 10; model/staffReplies.ts): the library's reads and
// writes. dmart keeps it staff-only: anyone who moderates somewhere reads, adds, edits and deletes
// every entry (mod_replies, a custom role's `replies`); a member's or a visitor's query of the
// folder comes back empty and its writes are refused. The Saved replies button waits for the
// marker "Update forum" writes (probeStaffReplies), and probes it only for staff.
import { DmartError, create, getEntry, query, remove, update } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import { parseDmartDate } from '$lib/model/mappers';
import { STAFF_REPLIES_READY, SUB } from '$lib/model/paths';
import { STAFF_REPLIES_MAX, checkStaffReply } from '$lib/model/staffReplies';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, needsForumUpdate, type MemberTagsState } from './upgrade';

export interface StaffReply {
	shortname: string;
	title: string;
	body: string;
	/** Who added it (its dmart owner); anyone on staff may have edited it since. */
	author: string;
	updatedAt: Date;
}

type Stored = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function toReply(rec: ResponseRecord): StaffReply {
	const a = (rec.attributes ?? {}) as Stored;
	const b = ((a.payload as Stored | undefined)?.body ?? {}) as Stored;
	return {
		shortname: rec.shortname,
		title: str(b.title),
		body: str(b.body),
		author: str(a.owner_shortname),
		updatedAt: parseDmartDate(str(a.updated_at) || str(a.created_at))
	};
}

/** The library, newest first (at most STAFF_REPLIES_MAX); the picker sorts it by title. */
export async function listStaffReplies(): Promise<StaffReply[]> {
	const { records } = await query({
		type: 'search',
		subpath: SUB.staffReplies,
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['staff_reply'],
		sort_by: 'created_at',
		sort_type: 'descending',
		retrieve_json_payload: true,
		limit: STAFF_REPLIES_MAX
	});
	return records.map(toReply).filter((r) => r.title && r.body);
}

/** The library through the shared cache, tagged with its folder (every write refreshes it). */
export function cachedStaffReplies(): Cached<StaffReply[]> {
	return cached('staffreplies:list', [SUB.staffReplies], listStaffReplies);
}

/** The payload a saved reply is stored with: its title and text, trimmed. */
function payload(title: string, body: string): Stored {
	return {
		payload: {
			content_type: 'json',
			schema_shortname: 'staff_reply',
			body: { title: title.trim(), body: body.trim() }
		}
	};
}

/** Throws `savedreplies.err_<problem>` when the title or text can't be saved. */
function check(title: string, body: string): void {
	const problem = checkStaffReply(title, body);
	if (problem) throw new Error(`savedreplies.err_${problem}`);
}

/**
 * dmart's refusal of a write as the key the picker shows: a forum not updated yet, or a custom
 * role not re-applied since (the marker is written before Update forum's custom roles step).
 */
function refusal(e: unknown): never {
	if (needsForumUpdate(e)) throw new Error('savedreplies.err_refused');
	throw e;
}

/** Adds a saved reply; resolves with its shortname. */
export async function addStaffReply(title: string, body: string): Promise<string> {
	check(title, body);
	try {
		const rec = await create('content', SUB.staffReplies, 'auto', {
			is_active: true,
			...payload(title, body)
		});
		return rec?.shortname ?? '';
	} catch (e) {
		return refusal(e);
	} finally {
		invalidate(SUB.staffReplies);
	}
}

/** Rewrites a saved reply's title and text (any staff member may, whoever added it). */
export async function editStaffReply(
	shortname: string,
	title: string,
	body: string
): Promise<void> {
	check(title, body);
	try {
		await update('content', SUB.staffReplies, shortname, payload(title, body));
	} catch (e) {
		refusal(e);
	} finally {
		invalidate(SUB.staffReplies);
	}
}

/** Deletes a saved reply (any staff member may). One already gone counts as deleted. */
export async function deleteStaffReply(shortname: string): Promise<void> {
	try {
		await remove('content', SUB.staffReplies, shortname);
	} catch (e) {
		if (!(e instanceof DmartError && (e.code === 220 || e.code === 404))) refusal(e);
	} finally {
		invalidate(SUB.staffReplies);
	}
}

/**
 * Whether the forum has saved replies yet: one read of the marker the install and "Update forum"
 * write once the folder, schema and staff grants are in place (as probeModLog).
 */
export async function probeStaffReplies(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, STAFF_REPLIES_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeStaffReplies through the shared cache (tagged with /settings, where the marker is). */
export function cachedStaffRepliesState(): Cached<MemberTagsState> {
	return cached('staffreplies:state', [SUB.settings], probeStaffReplies);
}
