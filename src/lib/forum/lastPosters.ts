import { scopeOf } from '$lib/model/access';
import { repliesSubpath } from '$lib/model/paths';
import type { Thread } from '$lib/model/types';
import { replyAtKey, replyAuthors } from './replyAuthors';
import { stamp } from './stamp';
import type { ThreadStats } from './threads';

/*
 * Who posted last in each thread of a list page (Classic's "Last post" column): the author of
 * the thread's newest reply, or its starter when it has none. One search per scope that holds
 * some of the threads (Access.scopes), per LAST_CHUNK threads, however long the page: never one
 * per row. dmart's `posters` list is in no set order, so the newest reply is found by its time
 * (ThreadStats.lastReplyRaw) and thread path, as the board numbers find a category's last post.
 */

/** Threads per search: its `@subpath:` list stays short. */
const LAST_CHUNK = 100;

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);
export interface PostedItem {
	thread: Thread;
	stats: ThreadStats;
}

const pathOf = (t: Thread) => repliesSubpath(t.ref);

/**
 * The threads' last posters, keyed by thread path (repliesSubpath of its ref). A thread with no
 * replies has its starter; one whose newest reply can't be found (a reply deleted for good) has
 * no entry, so nothing wrong is named next to its time.
 */
export async function lastPosters(
	scopes: readonly string[],
	items: readonly PostedItem[]
): Promise<Map<string, string>> {
	const out = new Map<string, string>();
	const byScope = new Map<string, { path: string; at: string }[]>();
	for (const { thread, stats } of items) {
		const path = pathOf(thread);
		if (stats.replies === 0) {
			out.set(path, thread.owner);
			continue;
		}
		const at = stamp(stats.lastReplyRaw);
		if (!at) continue;
		const scope = scopeOf(thread.ref.subpath, scopes) ?? slash(thread.ref.subpath);
		byScope.set(scope, [...(byScope.get(scope) ?? []), { path, at }]);
	}
	await Promise.all(
		[...byScope].map(async ([scope, rows]) => {
			for (let i = 0; i < rows.length; i += LAST_CHUNK) {
				const chunk = rows.slice(i, i + LAST_CHUNK);
				const authors = await replyAuthors(scope, chunk, false);
				for (const r of chunk) {
					const who = authors.get(replyAtKey(r));
					if (who) out.set(r.path, who);
				}
			}
		})
	);
	return out;
}

/*
 * The answer for a thread at a given newest-reply time never changes, so it is remembered by
 * 'path@time' for the session (bounded), and a longer or changed page asks only for the threads
 * it doesn't know.
 */
const KNOWN_MAX = 5000;
const known = new Map<string, string>();
const keyOf = ({ thread, stats }: PostedItem) =>
	`${pathOf(thread)}@${stats.replies === 0 ? '' : (stamp(stats.lastReplyRaw) ?? '?')}`;

/** What is known now about `items`' last posters (no query), keyed by thread path. */
export function knownPosters(items: readonly PostedItem[]): Map<string, string> {
	const out = new Map<string, string>();
	for (const it of items) {
		const who = it.stats.replies === 0 ? it.thread.owner : known.get(keyOf(it));
		if (who) out.set(pathOf(it.thread), who);
	}
	return out;
}

/** knownPosters after asking (one search per scope) for the threads not yet known. */
export async function loadPosters(
	scopes: readonly string[],
	items: readonly PostedItem[]
): Promise<Map<string, string>> {
	const missing = items.filter((it) => it.stats.replies > 0 && !known.has(keyOf(it)));
	if (missing.length) {
		const found = await lastPosters(scopes, missing);
		for (const it of missing) {
			const who = found.get(pathOf(it.thread));
			if (!who) continue;
			if (known.size >= KNOWN_MAX) known.delete(known.keys().next().value!);
			known.set(keyOf(it), who);
		}
	}
	return knownPosters(items);
}
