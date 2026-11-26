import { create, getEntry, patch, query } from '$lib/dmart/client';
import { followsPath, threadKey } from '$lib/model/paths';
import type { FollowRecord, FollowState, Thread } from '$lib/model/types';
import { invalidate } from '$lib/state/cache.svelte';

/*
 * Follow records (Daftar spec §7): one `follow_record` content entry per member and thread in
 * `/follows/<member>`, keyed by the thread's uuid. The folder is private to its member. A thread's
 * owner follows it implicitly until they mute it.
 */

const SCHEMA = 'follow_record';
const LIST_MAX = 1000;

/** Whether `me` gets alerts for `thread`: a `following` record, or the owner without a mute. */
export function followsThread(thread: Thread, rec: FollowRecord | null, me: string): boolean {
	if (rec) return rec.state === 'following';
	return thread.owner === me;
}

const subpathOf = (t: Thread) => `${t.ref.subpath}/${t.ref.shortname}`;

function toFollow(rec: unknown): FollowRecord | null {
	const r = rec as {
		shortname?: string;
		attributes?: { payload?: { body?: Record<string, unknown> } };
	} | null;
	const b = r?.attributes?.payload?.body;
	if (!r?.shortname || !b) return null;
	// a category or tag follow (followTopics.ts) lives in the same folder
	if (b.kind !== undefined && b.kind !== null && b.kind !== 'thread') return null;
	if (b.state !== 'following' && b.state !== 'muted') return null;
	const since = new Date(typeof b.since === 'string' ? b.since : 0);
	return {
		key: r.shortname,
		threadSubpath: typeof b.thread_subpath === 'string' ? b.thread_subpath : '',
		state: b.state,
		since: Number.isNaN(since.getTime()) ? new Date(0) : since
	};
}

export async function getFollow(user: string, thread: Thread): Promise<FollowRecord | null> {
	const key = threadKey(thread);
	if (!key) return null;
	const e = await getEntry('content', followsPath(user), key);
	// The entry route returns a bare meta object (payload at the top level, no `attributes`).
	return e ? toFollow({ shortname: key, attributes: e }) : null;
}

/**
 * Creates or updates the record. A thread without a uuid has no key, so nothing is written.
 * `known` is the record the caller has just read (null: none), so it is not read again.
 */
export async function setFollow(
	user: string,
	thread: Thread,
	state: FollowState,
	opts?: { known?: FollowRecord | null }
): Promise<void> {
	const key = threadKey(thread);
	if (!key) return;
	const existing = opts?.known !== undefined ? opts.known : await getFollow(user, thread);
	if (existing) {
		await patch('content', followsPath(user), key, {
			payload: { content_type: 'json', body: { state } }
		});
		return;
	}
	await create('content', followsPath(user), key, {
		is_active: true,
		payload: {
			content_type: 'json',
			schema_shortname: SCHEMA,
			body: { thread_subpath: subpathOf(thread), state, since: new Date().toISOString() }
		}
	});
}

/** Follows `thread` unless a record exists: a mute (or an earlier follow) is never overwritten. */
export async function ensureFollowing(user: string, thread: Thread): Promise<void> {
	if (!threadKey(thread)) return;
	const known = await getFollow(user, thread);
	if (known) return;
	await setFollow(user, thread, 'following', { known });
	// the Follow button and the Following list read the member's follows through the cache
	invalidate(followsPath(user));
}

/**
 * Every thread follow record of the member (following and muted), newest `since` first; their
 * category and tag follows are followTopics.ts's.
 */
export async function listFollowRecords(user: string): Promise<FollowRecord[]> {
	const { records } = await query({
		type: 'search',
		subpath: followsPath(user),
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: [SCHEMA],
		retrieve_json_payload: true,
		limit: LIST_MAX
	});
	return records
		.map(toFollow)
		.filter((f): f is FollowRecord => f !== null)
		.sort((a, b) => b.since.getTime() - a.since.getTime());
}

/** The member's followed threads (state `following`), newest `since` first. */
export async function listFollowing(user: string): Promise<FollowRecord[]> {
	return (await listFollowRecords(user)).filter((f) => f.state === 'following');
}
