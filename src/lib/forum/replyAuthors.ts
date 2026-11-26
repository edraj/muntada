import { query } from '$lib/dmart/client';
import { stamp as stampOf } from './stamp';
import { NOT_DELETED } from './threads';

/*
 * Who wrote the reply of a thread posted at an exact time: one search for any number of
 * (thread, time) pairs below one scope. dmart's aggregations give a thread's newest reply time
 * (max(created_at)) but not its author, and `tolist` posters come in no set order, so the author
 * is read off the reply's own record, found by its thread's path and its time to the microsecond
 * (see `stamp`). Used by Classic's board numbers (a category's last post) and its thread lists
 * (a thread's last poster).
 */

/** A reply's thread (its path, with a leading slash) and when it was posted (a `stamp`). */
export interface ReplyAt {
	path: string;
	at: string;
}

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);
export const replyAtKey = (r: ReplyAt) => `${r.path} ${r.at}`;

/**
 * The authors of the replies at `pairs`, keyed `'<thread path> <stamp>'` (replyAtKey). One query
 * however many pairs (none: no query). `live` leaves out soft-deleted replies (a category's last
 * post is never one); without it a deleted reply still names its author, as the activity time of
 * a thread counts it.
 */
export async function replyAuthors(
	scope: string,
	pairs: readonly ReplyAt[],
	live: boolean
): Promise<Map<string, string>> {
	const out = new Map<string, string>();
	if (!pairs.length) return out;
	const paths = [...new Set(pairs.map((p) => p.path))];
	const times = [...new Set(pairs.map((p) => p.at))];
	const { records } = await query({
		subpath: scope,
		filter_types: ['content'],
		filter_schema_names: ['reply'],
		search: `@subpath:${paths.join('|')} @created_at:${times.join('|')}${live ? ` ${NOT_DELETED}` : ''}`,
		retrieve_json_payload: false,
		// a reply of another thread posted in the same microsecond comes back too (and is dropped)
		limit: pairs.length * 2
	});
	const wanted = new Set(pairs.map(replyAtKey));
	for (const r of records) {
		const a = (r.attributes ?? {}) as Record<string, unknown>;
		const at = stampOf(a.created_at);
		const owner = a.owner_shortname;
		if (!at || typeof owner !== 'string' || !owner) continue;
		const k = replyAtKey({ path: slash(r.subpath), at });
		if (wanted.has(k) && !out.has(k)) out.set(k, owner);
	}
	return out;
}
