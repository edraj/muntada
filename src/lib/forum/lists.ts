import { patch, query } from '$lib/dmart/client';
import { dateRange } from '$lib/dmart/dates';
import { scopeOf } from '$lib/model/access';
import { parseDmartDate, toThread } from '$lib/model/mappers';
import { categoryPath, followsPath, parsePostSubpath, threadKey } from '$lib/model/paths';
import { isSafeTag } from '$lib/model/tags';
import type { Category, FollowRecord, PostRef, Thread, TopicFollow } from '$lib/model/types';
import { listFollowing } from './follows';
import {
	NO_LIST_MUTES,
	hidesThread,
	unmutedScopes,
	withMuteClauses,
	type ListMutes
} from './mutes';
import {
	NOT_DELETED,
	THREAD_ONLY,
	latestPage,
	statsByScope,
	threadsByRef,
	type LatestItem,
	type LatestPage
} from './threads';
import { recentByUser } from './userPosts';

/*
 * The lists of the rail (Daftar spec §6.2) and Active today's counts (§6.1). Reads only;
 * every number is computed from dmart on the spot (no stored counters), and a count is exact or
 * not shown as a number at all (review I1). Each takes the person's scopes (Access.scopes: a
 * folder per readable tier, plus one per category a custom role reads outside them) and queries
 * each scope on its own.
 */

export type ListKey = 'latest' | 'following' | 'top';

/** "Top this week" ranks replies posted in this many days. */
export const TOP_WINDOW_DAYS = 7;
const TOP_MAX = 30;
const DAY_MS = 86_400_000;
const GROUPS_MAX = 1000;
const OWNED_MAX = 100;
/** Active today: refetched by age after this long (review I2). */
export const COUNTS_MAX_AGE_MS = 3 * 60_000;
/**
 * Active today and the categories' thread counts: writes and live events
 * refetch them at most this often (one refetch at the end of the interval), whatever the rate.
 */
export const COUNTS_MIN_INTERVAL_MS = 60_000;

/** Counts show at most "99+" (only ever for an exact count of 100 or more). */
export function formatCount(n: number): string {
	return n > 99 ? '99+' : String(n);
}

/**
 * What a list shows at its foot (review I2): 'more' (a Load more button under its items) or
 * 'none' (the end; no Load more under an empty state).
 */
export function listFoot(o: { items: number; next: boolean }): 'more' | 'none' {
	return o.next && o.items > 0 ? 'more' : 'none';
}

/** Pinned threads first, each group keeping its order. */
export function pinnedFirst<T extends { thread: Thread }>(items: T[]): T[] {
	return [
		...items.filter((i) => i.thread.body.pinned),
		...items.filter((i) => !i.thread.body.pinned)
	];
}

const pathOf = (ref: PostRef) => `${ref.subpath}/${ref.shortname}`;
const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);

/** The threads with their reply stats (one aggregation per scope, see statsByScope). */
async function withStats(threads: Thread[], scopes: readonly string[]): Promise<LatestItem[]> {
	const stats = await statsByScope(scopes, threads);
	return threads.map((thread) => ({
		thread,
		stats: stats.get(pathOf(thread.ref)) ?? { replies: 0, lastActivity: thread.createdAt }
	}));
}

/** Live threads by their paths ('/c/<tier>/<cat>/<thread>'), one query per scope (threadsByRef). */
async function threadsByPath(paths: string[], scopes: readonly string[]): Promise<Thread[]> {
	const refs = paths.map((p): PostRef => {
		const i = p.lastIndexOf('/');
		return { subpath: p.slice(0, i), shortname: p.slice(i + 1) };
	});
	return (await threadsByRef(refs, scopes)).filter((t) => !t.body.deleted);
}

/** Per thread path: its replies created in [from, now] (count and newest), one query per scope. */
async function replyCounts(
	scopes: readonly string[],
	from: Date
): Promise<Map<string, { n: number; last: Date }>> {
	const out = new Map<string, { n: number; last: Date }>();
	const pages = await Promise.all(
		scopes.map((subpath) =>
			query({
				type: 'aggregation',
				subpath,
				filter_types: ['content'],
				filter_schema_names: ['reply'],
				search: dateRange('created_at', from),
				// Busiest first, so a cut at GROUPS_MAX keeps the threads that matter.
				sort_by: 'n',
				sort_type: 'descending',
				aggregation_data: {
					group_by: ['subpath'],
					reducers: [
						{ reducer_name: 'count', alias: 'n' },
						{ reducer_name: 'max', args: ['created_at'], alias: 'last' }
					]
				},
				limit: GROUPS_MAX
			})
		)
	);
	for (const { records } of pages) {
		if (records.length >= GROUPS_MAX) console.warn('montada: reply groups cut at', GROUPS_MAX);
		for (const r of records) {
			const a = (r.attributes ?? {}) as Record<string, unknown>;
			if (typeof a.subpath !== 'string') continue;
			const n = Number(a.n ?? 0);
			if (!(n > 0)) continue;
			const last = typeof a.last === 'string' && a.last ? parseDmartDate(a.last) : new Date(0);
			out.set(slash(a.subpath), { n, last });
		}
	}
	return out;
}

/**
 * Top this week: at most 30 threads ranked by the replies posted in the last TOP_WINDOW_DAYS,
 * then by last activity. Threads without a reply in the window don't rank. `mutes` leaves out
 * muted categories (by their threads' paths, before the cut) and ignored members' threads (once
 * read: the ranking reads twice as many then).
 */
export async function topWeekPage(
	scopes: readonly string[],
	now = new Date(),
	mutes: ListMutes = NO_LIST_MUTES
): Promise<LatestItem[]> {
	const from = new Date(now.getTime() - TOP_WINDOW_DAYS * DAY_MS);
	scopes = unmutedScopes(mutes, scopes);
	const counts = await replyCounts(scopes, from);
	const muted = new Set(mutes.categories.map((c) => c.key));
	const ranked = [...counts]
		.filter(([p]) => {
			const at = parsePostSubpath(p);
			return !!at?.thread && !muted.has(at.category);
		})
		.sort((a, b) => b[1].n - a[1].n || b[1].last.getTime() - a[1].last.getTime())
		.slice(0, mutes.members.length ? TOP_MAX * 2 : TOP_MAX);
	if (!ranked.length) return [];
	const threads = (
		await threadsByPath(
			ranked.map(([p]) => p),
			scopes
		)
	).filter((t) => !hidesThread(mutes, t));
	const items = await withStats(threads, scopes);
	const rank = (i: LatestItem) => counts.get(pathOf(i.thread.ref))?.n ?? 0;
	return items
		.sort(
			(a, b) => rank(b) - rank(a) || b.stats.lastActivity.getTime() - a.stats.lastActivity.getTime()
		)
		.slice(0, TOP_MAX);
}

/** Pinned threads Latest shows at most (per scope). */
const PINNED_MAX = 100;

/**
 * Every pinned, non-deleted thread of the scopes (one query per scope), with its reply stats, by
 * last activity: Latest shows them first, however old they are. `mutes` leaves out ignored
 * members' threads and muted categories.
 */
export async function pinnedLatest(
	scopes: readonly string[],
	mutes: ListMutes = NO_LIST_MUTES
): Promise<LatestItem[]> {
	scopes = unmutedScopes(mutes, scopes);
	const pages = await Promise.all(
		scopes.map((subpath) =>
			query({
				subpath,
				filter_types: ['content'],
				search: withMuteClauses(`@payload.body.pinned:true ${THREAD_ONLY} ${NOT_DELETED}`, mutes),
				retrieve_json_payload: true,
				sort_by: 'created_at',
				sort_type: 'descending',
				limit: PINNED_MAX
			})
		)
	);
	for (const { records } of pages) {
		if (records.length >= PINNED_MAX) console.warn('montada: pinned threads cut at', PINNED_MAX);
	}
	const threads = pages
		.flatMap((p) => p.records.map(toThread))
		.filter((t) => t.body.pinned && !t.body.deleted && !hidesThread(mutes, t));
	const items = await withStats(threads, scopes);
	return items.sort((a, b) => b.stats.lastActivity.getTime() - a.stats.lastActivity.getTime());
}

/**
 * Latest with every pinned thread first (spec §6.2): the first page (no `before`) is
 * pinnedLatest followed by the page's other threads; later pages leave pinned threads out, since
 * the first page already shows them all. `next` is latestPage's. `mutes` applies to both.
 */
export async function latestPinnedFirst(
	scopes: readonly string[],
	o: { before?: Date; mutes?: ListMutes } = {}
): Promise<LatestPage> {
	const [page, pinned] = await Promise.all([
		latestPage(scopes, {
			...(o.before ? { before: o.before } : {}),
			...(o.mutes ? { mutes: o.mutes } : {})
		}),
		o.before ? [] : pinnedLatest(scopes, o.mutes)
	]);
	const rest = page.items.filter((i) => !i.thread.body.pinned);
	return { items: [...pinned, ...rest], next: page.next };
}

/** Threads read at most per followed category, and per scope for the followed tags. */
export const TOPIC_THREADS_MAX = 100;
/** Followed tags looked up at most (one search per scope carries them all). */
export const TOPIC_TAGS_MAX = 50;

/** What the Following list adds for a member's category and tag follows (round 2). */
export interface FollowingTopics {
	/** The member's category and tag follows (followTopics.ts). */
	topics: readonly TopicFollow[];
	/** A category by key as the forum has it now (its tier may have changed since). */
	categoryOf: (key: string) => Pick<Category, 'key' | 'tier'> | null | undefined;
	/** The member's mutes: they apply to these threads (never to threads followed one by one). */
	mutes?: ListMutes;
}

/**
 * The threads started in the member's followed categories and with their followed tags since
 * they followed each (round 2): per followed category one query at its folder (where the forum
 * has it now, when the member may read it and hasn't muted it), and per readable scope one search
 * for the followed tags; the newest TOPIC_THREADS_MAX of each. The member's mutes apply.
 */
export async function topicThreads(
	scopes: readonly string[],
	t: FollowingTopics
): Promise<Thread[]> {
	const mutes = t.mutes ?? NO_LIST_MUTES;
	const mutedCat = new Set(mutes.categories.map((c) => c.key));
	const live = `${THREAD_ONLY} ${NOT_DELETED}`;
	const read = (subpath: string, search: string, exact: boolean) =>
		query({
			subpath,
			...(exact ? { exact_subpath: true } : {}),
			filter_types: ['content'],
			search: withMuteClauses(search, mutes),
			retrieve_json_payload: true,
			sort_by: 'created_at',
			sort_type: 'descending',
			limit: TOPIC_THREADS_MAX
		}).then(({ records }) => {
			if (records.length >= TOPIC_THREADS_MAX)
				console.warn('montada: followed threads cut at', TOPIC_THREADS_MAX, subpath);
			return records.map(toThread);
		});

	const jobs: Promise<Thread[]>[] = [];
	const seenCat = new Set<string>();
	for (const f of t.topics) {
		if (f.kind !== 'category' || seenCat.has(f.target) || mutedCat.has(f.target)) continue;
		seenCat.add(f.target);
		const c = t.categoryOf(f.target);
		if (!c || c.key !== f.target) continue;
		const path = categoryPath(c.tier, c.key);
		if (!scopeOf(path, scopes)) continue; // not readable (any more)
		jobs.push(read(path, `${live} ${dateRange('created_at', f.since)}`, true));
	}

	// the earliest follow of each tag counts
	const tagSince = new Map<string, Date>();
	for (const f of t.topics) {
		if (f.kind !== 'tag' || !isSafeTag(f.target)) continue;
		const at = tagSince.get(f.target);
		if (!at || f.since < at) tagSince.set(f.target, f.since);
	}
	const tags = [...tagSince.keys()].slice(0, TOPIC_TAGS_MAX);
	if (tags.length) {
		const from = new Date(Math.min(...tags.map((x) => tagSince.get(x)!.getTime())));
		const search = `${live} @payload.body.tags:${tags.join('|')} ${dateRange('created_at', from)}`;
		for (const subpath of unmutedScopes(mutes, scopes))
			jobs.push(
				read(subpath, search, false).then((ts) =>
					// started after the member followed one of its tags (not only the earliest one)
					ts.filter((x) =>
						(x.body.tags ?? []).some((g) => {
							const since = tagSince.get(g);
							return !!since && x.createdAt.getTime() >= since.getTime();
						})
					)
				)
			);
	}
	const found = new Map<string, Thread>();
	for (const x of (await Promise.all(jobs)).flat()) {
		if (x.body.deleted || hidesThread(mutes, x)) continue;
		found.set(pathOf(x.ref), x);
	}
	return [...found.values()];
}

/**
 * Following: the threads the member follows plus the ones they own and haven't muted (the owner
 * follows implicitly), and (round 2) the threads started in the categories and with the tags
 * they follow since they followed them (topicThreads), by last activity. Threads they can no
 * longer read or that were deleted (or moved since the record was written) are left out.
 */
export async function followingPage(
	user: string,
	scopes: readonly string[],
	topics?: FollowingTopics
): Promise<LatestItem[]> {
	const [recs, owned, fromTopics] = await Promise.all([
		listFollowing(user),
		recentByUser(user, scopes, OWNED_MAX, { replies: false }).then((r) => r.threads),
		topics?.topics.length ? topicThreads(scopes, topics) : Promise.resolve([])
	]);
	const found = new Map<string, Thread>(); // key -> thread
	const followed = new Map<string, FollowRecord>();
	for (const r of recs) followed.set(r.key, r);

	// A followed thread is found by its shortname (a move keeps it) in the readable scopes, and
	// confirmed by its uuid.
	const names = [
		...new Set(recs.map((r) => r.threadSubpath.split('/').pop() ?? '').filter(Boolean))
	];
	if (names.length && scopes.length) {
		const pages = await Promise.all(
			scopes.map((subpath) =>
				query({
					subpath,
					filter_types: ['content'],
					filter_shortnames: names,
					search: `${THREAD_ONLY} ${NOT_DELETED}`,
					retrieve_json_payload: true,
					limit: Math.min(GROUPS_MAX, names.length * 2)
				})
			)
		);
		for (const t of pages.flatMap((p) => p.records.map(toThread))) {
			const key = threadKey(t);
			if (t.uuid && followed.has(key) && !t.body.deleted) found.set(key, t);
		}
	}

	const ownedFresh = owned.filter((t) => !t.body.deleted && t.uuid && !found.has(threadKey(t)));
	if (ownedFresh.length) {
		const keys = ownedFresh.map(threadKey);
		const { records } = await query({
			subpath: followsPath(user),
			exact_subpath: true,
			filter_types: ['content'],
			filter_shortnames: keys,
			retrieve_json_payload: true,
			limit: keys.length
		});
		const muted = new Set(
			records
				.filter(
					(r) =>
						(r.attributes as { payload?: { body?: { state?: unknown } } } | undefined)?.payload
							?.body?.state === 'muted'
				)
				.map((r) => r.shortname)
		);
		for (const t of ownedFresh) if (!muted.has(threadKey(t))) found.set(threadKey(t), t);
	}
	const extra = new Map<string, Thread>(); // path -> a thread of a followed category or tag
	const shown = new Set([...found.values()].map((t) => pathOf(t.ref)));
	for (const t of fromTopics) if (!shown.has(pathOf(t.ref))) extra.set(pathOf(t.ref), t);
	if (!found.size && !extra.size) return [];

	// Records of moved threads learn the new address; a failure never breaks the list.
	for (const [key, t] of found) {
		const rec = followed.get(key);
		if (rec && slash(rec.threadSubpath) !== pathOf(t.ref)) {
			void Promise.resolve()
				.then(() =>
					patch('content', followsPath(user), key, {
						payload: { content_type: 'json', body: { thread_subpath: pathOf(t.ref) } }
					})
				)
				.catch(() => {});
		}
	}
	const items = await withStats([...found.values(), ...extra.values()], scopes);
	return items.sort((a, b) => b.stats.lastActivity.getTime() - a.stats.lastActivity.getTime());
}

/** Rows of Following per page. */
export const FOLLOWING_PAGE = 30;

/** The last whole Following list read, by who asked and how: its later pages slice it. */
let followingMemo: { id: string; list: Promise<LatestItem[]> } | null = null;

/**
 * One page of Following (followingPage), FOLLOWING_PAGE rows from `offset`. The first page reads
 * the list afresh; a later page slices the list the first page read (one read for the whole
 * list: its threads come from many sources and are ordered by activity), or reads it when there
 * is none for `id`. `next`: the offset of the page after it, null at the end.
 */
export async function followingSlice(
	id: string,
	offset: number,
	read: () => Promise<LatestItem[]>
): Promise<{ items: LatestItem[]; next: number | null }> {
	if (offset === 0 || followingMemo?.id !== id) {
		const list = read();
		followingMemo = { id, list };
		list.catch(() => {
			if (followingMemo?.list === list) followingMemo = null;
		});
	}
	const all = await followingMemo.list;
	const end = offset + FOLLOWING_PAGE;
	return { items: all.slice(offset, end), next: end < all.length ? end : null };
}

const LIVE_THREAD = `${THREAD_ONLY} ${NOT_DELETED}`;
/** dmart's `tolist`: a comma-separated string or a list. */
function listOf(v: unknown): string[] {
	const xs = typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v.map(String) : [];
	return xs.map((x) => x.trim()).filter(Boolean);
}

/**
 * Per category key, how many threads had a post or a reply since local midnight (the thread's
 * own creation or any reply counts once). Aggregations only: the threads created today grouped
 * by category (their names, no payloads) and today's replies grouped by thread.
 */
export async function activeToday(
	scopes: readonly string[],
	now = new Date()
): Promise<Map<string, number>> {
	const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	const active = new Map<string, Set<string>>(); // category -> thread paths
	const add = (category: string, path: string) =>
		active.set(category, (active.get(category) ?? new Set<string>()).add(path));

	const [created, replied] = await Promise.all([
		Promise.all(
			scopes.map((subpath) =>
				query({
					type: 'aggregation',
					subpath,
					filter_types: ['content'],
					search: `${LIVE_THREAD} ${dateRange('created_at', midnight)}`,
					sort_by: 'subpath',
					sort_type: 'ascending',
					aggregation_data: {
						group_by: ['subpath'],
						reducers: [{ reducer_name: 'tolist', args: ['shortname'], alias: 'names' }]
					},
					limit: GROUPS_MAX
				})
			)
		),
		replyCounts(scopes, midnight)
	]);
	for (const { records } of created) {
		for (const r of records) {
			const a = (r.attributes ?? {}) as Record<string, unknown>;
			if (typeof a.subpath !== 'string') continue;
			const cat = slash(a.subpath);
			const x = parsePostSubpath(cat);
			if (!x || x.thread) continue;
			for (const name of listOf(a.names)) add(x.category, `${cat}/${name}`);
		}
	}
	for (const path of replied.keys()) {
		const x = parsePostSubpath(path);
		if (x?.thread) add(x.category, path);
	}
	return new Map([...active].map(([k, v]) => [k, v.size]));
}
