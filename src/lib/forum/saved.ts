import { DmartError, create, query, remove, type ResponseRecord } from '$lib/dmart/client';
import { toReply, toThread } from '$lib/model/mappers';
import { isShortname, parsePostSubpath, savedPath, threadKey } from '$lib/model/paths';
import type { Reply, SavedKind, SavedRecord, Thread } from '$lib/model/types';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { threadsByRef } from './threads';

/*
 * Saved posts (quick wins §1): one `saved_record` content entry per member and post in
 * `/saved/<member>`, keyed by the post's uuid (threadKey), for threads and replies alike. The
 * folder is private to its member (member_saved; no staff grant reaches it). On a forum not
 * updated since, dmart lists the folder as empty and refuses a save (needsForumUpdate).
 */

const SCHEMA = 'saved_record';
/** The Saved list shows this many posts a page. */
export const SAVED_PAGE = 20;
/** savedKeys reads the member's keys this many at a time, at most KEYS_PAGES times. */
const KEYS_PAGE = 1000;
const KEYS_PAGES = 10;
const FIND_MAX = 1000;

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);

/** Whether a post is a thread's opening post or a reply (a reply knows its thread). */
export function savedKindOf(post: Thread | Reply): SavedKind {
	return 'thread' in post ? 'reply' : 'thread';
}

/** dmart's SHORTNAME_ALREADY_EXIST (400, "… exists") on a create: saved already (another tab). */
const isTaken = (e: unknown) =>
	e instanceof DmartError && e.code === 400 && /exist/i.test(e.message);
/** OBJECT_NOT_FOUND (220) or SHORTNAME_DOES_NOT_EXIST (404) on a delete: unsaved already. */
const isGone = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

export function toSaved(rec: unknown): SavedRecord | null {
	const r = rec as {
		shortname?: string;
		attributes?: { payload?: { body?: Record<string, unknown> } };
	} | null;
	const b = r?.attributes?.payload?.body;
	if (!r?.shortname || !b) return null;
	if (typeof b.post_subpath !== 'string' || typeof b.post_shortname !== 'string') return null;
	const savedAt = new Date(typeof b.saved_at === 'string' ? b.saved_at : 0);
	return {
		key: r.shortname,
		postSubpath: b.post_subpath,
		postShortname: b.post_shortname,
		kind: b.kind === 'reply' ? 'reply' : 'thread',
		savedAt: Number.isNaN(savedAt.getTime()) ? new Date(0) : savedAt
	};
}

/**
 * Saves `post` for `user` (on) or unsaves it (off). A post without a uuid has no key, so nothing
 * is written. Saving one already saved, or unsaving one already gone, is a success.
 */
export async function setSaved(user: string, post: Thread | Reply, on: boolean): Promise<void> {
	const key = threadKey(post);
	if (!key) return;
	try {
		if (on)
			await create('content', savedPath(user), key, {
				is_active: true,
				payload: {
					content_type: 'json',
					schema_shortname: SCHEMA,
					body: {
						post_subpath: slash(post.ref.subpath),
						post_shortname: post.ref.shortname,
						kind: savedKindOf(post),
						saved_at: new Date().toISOString()
					}
				}
			});
		else await remove('content', savedPath(user), key);
	} catch (e) {
		if (!(on ? isTaken(e) : isGone(e))) throw e;
	}
	// the bookmark toggles and the Saved list read the member's saved posts through the cache
	invalidate(savedPath(user));
}

/** Unsaves by record key (the Saved list's Unsave, also for a post that is gone). */
export async function unsave(user: string, key: string): Promise<void> {
	try {
		await remove('content', savedPath(user), key);
	} catch (e) {
		if (!isGone(e)) throw e;
	}
	invalidate(savedPath(user));
}

/**
 * The keys of every post `user` saved (shortnames only, KEYS_PAGE at a time): every bookmark
 * toggle on a page reads this one set.
 */
export async function savedKeys(user: string): Promise<Set<string>> {
	const out = new Set<string>();
	for (let page = 0; page < KEYS_PAGES; page++) {
		const { records } = await query({
			subpath: savedPath(user),
			exact_subpath: true,
			filter_types: ['content'],
			sort_by: 'created_at',
			sort_type: 'ascending',
			limit: KEYS_PAGE,
			offset: page * KEYS_PAGE
		});
		for (const r of records) out.add(r.shortname);
		if (records.length < KEYS_PAGE) break;
	}
	return out;
}

/**
 * savedKeys through the shared cache: every bookmark toggle on a page reads this one entry, which
 * each save or unsave refreshes (setSaved invalidates the member's folder).
 */
export function cachedSavedKeys(user: string): Cached<Set<string>> {
	return cached(`saved:keys:${user}`, [savedPath(user)], () => savedKeys(user));
}

/** One page of the member's saved records, newest saved first, and how many there are. */
export async function listSaved(
	user: string,
	offset = 0,
	limit = SAVED_PAGE
): Promise<{ records: SavedRecord[]; total: number }> {
	const { records, total } = await query({
		subpath: savedPath(user),
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: [SCHEMA],
		retrieve_json_payload: true,
		retrieve_total: true,
		// a save is always a fresh create, so its creation is when it was saved
		sort_by: 'created_at',
		sort_type: 'descending',
		limit,
		offset
	});
	return { records: records.map(toSaved).filter((r) => r !== null), total };
}

/** A saved post as it is now: the thread, or the reply with its thread's title and category. */
export type SavedPost =
	| { kind: 'thread'; thread: Thread }
	| { kind: 'reply'; reply: Reply; title: string; category: string };

/** One row of the Saved list; `post` is null when it is gone, deleted or no longer readable. */
export interface SavedItem {
	record: SavedRecord;
	post: SavedPost | null;
}

const schemaOf = (rec: ResponseRecord) =>
	(rec.attributes as { payload?: { schema_shortname?: unknown } } | undefined)?.payload
		?.schema_shortname;

/**
 * The saved posts as they are now. Each is found by its shortname in the readable scopes (a
 * category moved to another access level keeps its posts' names) and confirmed by its uuid, as
 * the Following list finds threads. A deleted post, a reply whose thread is gone or deleted, and
 * a post in no readable scope are null.
 */
export async function resolveSaved(
	recs: readonly SavedRecord[],
	scopes: readonly string[]
): Promise<SavedItem[]> {
	const names = [...new Set(recs.map((r) => r.postShortname).filter(isShortname))];
	const found = new Map<string, ResponseRecord>(); // key -> the post's record
	if (names.length && scopes.length) {
		const wanted = new Set(recs.map((r) => r.key));
		const pages = await Promise.all(
			scopes.map((subpath) =>
				query({
					subpath,
					filter_types: ['content'],
					filter_shortnames: names,
					retrieve_json_payload: true,
					// a namesake elsewhere in the scope comes back too (and is dropped)
					limit: Math.min(FIND_MAX, names.length * 2)
				})
			)
		);
		for (const rec of pages.flatMap((p) => p.records)) {
			const key = threadKey({ uuid: typeof rec.uuid === 'string' ? rec.uuid : '' });
			if (key && wanted.has(key)) found.set(key, rec);
		}
	}

	const threads = new Map<string, Thread>(); // key -> thread
	const replies = new Map<string, Reply>(); // key -> reply
	for (const [key, rec] of found) {
		const schema = schemaOf(rec);
		if (schema === 'reply') {
			const r = toReply(rec);
			if (!r.body.deleted) replies.set(key, r);
		} else if (typeof schema === 'string' && schema.startsWith('thread_')) {
			const t = toThread(rec);
			if (!t.body.deleted) threads.set(key, t);
		}
	}

	// the replies' threads, for their titles (and a deleted or unreadable thread hides its replies)
	const parents = new Map<string, Thread>(); // thread path -> thread
	if (replies.size) {
		const refs = [...replies.values()].map((r) => r.thread);
		for (const t of await threadsByRef(refs, scopes))
			if (!t.body.deleted) parents.set(`${t.ref.subpath}/${t.ref.shortname}`, t);
	}

	return recs.map((record): SavedItem => {
		const thread = threads.get(record.key);
		if (thread) return { record, post: { kind: 'thread', thread } };
		const reply = replies.get(record.key);
		const parent = reply && parents.get(`${reply.thread.subpath}/${reply.thread.shortname}`);
		if (reply && parent) {
			return {
				record,
				post: {
					kind: 'reply',
					reply,
					title: parent.body.title,
					category: parsePostSubpath(reply.thread.subpath)?.category ?? parent.category
				}
			};
		}
		return { record, post: null };
	});
}

/** One page of the Saved list (SAVED_PAGE posts at `offset`); `next` is null at the end. */
export async function savedPage(
	user: string,
	scopes: readonly string[],
	offset = 0
): Promise<{ items: SavedItem[]; next: number | null; remaining: number }> {
	const { records, total } = await listSaved(user, offset);
	const items = await resolveSaved(records, scopes);
	const shown = offset + records.length;
	return {
		items,
		next: records.length === SAVED_PAGE && shown < total ? shown : null,
		remaining: Math.max(0, total - shown)
	};
}
