import { query } from '$lib/dmart/client';
import { dateRange } from '$lib/dmart/dates';
import { scopeOf } from '$lib/model/access';
import { toReply } from '$lib/model/mappers';
import { repliesSubpath } from '$lib/model/paths';
import type { Thread } from '$lib/model/types';
import { cached, type Cached, type CacheOptions } from '$lib/state/cache.svelte';
import { COUNTS_MAX_AGE_MS, COUNTS_MIN_INTERVAL_MS } from './lists';
import { replyAtKey, type ReplyAt } from './replyAuthors';
import { stamp } from './stamp';
import { NOT_DELETED, type ThreadStats } from './threads';

/*
 * What Halqa's conversation rows show beyond a list row (spec 2026-12-03 §4): the newest reply of
 * each thread ("Name: what they wrote") and how many replies each thread had today. Both take a
 * fixed number of queries for the rows read together, however many: one search per scope
 * (Access.scopes) that holds some of the threads, per ROWS_CHUNK threads, for the newest replies,
 * and one aggregation per scope for today's counts. Never one per row, and never again for rows
 * already read (each row is its own cache entry; what the rows ask for at once goes out together):
 * a visitor's /public reads are counted per minute.
 * The newest reply is found as Classic's last poster is (lastPosters): by its thread's path and its
 * time to the microsecond (ThreadStats.lastReplyRaw, `stamp`), here with its payload, so its author
 * and its text come from the one record.
 */

/** Threads per query: its `@subpath:` list stays short (a page shows 30). */
const ROWS_CHUNK = 100;

/** The cached rows' options: as fresh as the rail's counts, refetched at most once a minute. */
const COUNTS_OPTS: CacheOptions = {
	maxAgeMs: COUNTS_MAX_AGE_MS,
	minIntervalMs: COUNTS_MIN_INTERVAL_MS
};

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);
const pathOf = (t: Thread) => repliesSubpath(t.ref);

/** A thread of a list page and its stats, as the list rows hold them. */
export interface ActivityItem {
	thread: Thread;
	stats: ThreadStats;
}

/** A thread's newest reply, as a row shows it. */
export interface LastReply {
	/** Its author's shortname. */
	owner: string;
	/** Its markdown (empty for a deleted reply). */
	body: string;
	deleted: boolean;
}

/**
 * `items` grouped by the scope that holds each one's thread (a thread outside every scope: its own
 * category).
 */
function byScope<T>(
	items: readonly T[],
	threadOf: (x: T) => Thread,
	scopes: readonly string[]
): Map<string, T[]> {
	const out = new Map<string, T[]>();
	for (const x of items) {
		const t = threadOf(x);
		const at = scopeOf(t.ref.subpath, scopes) ?? slash(t.ref.subpath);
		out.set(at, [...(out.get(at) ?? []), x]);
	}
	return out;
}

/** `xs` in pieces of at most `n`. */
function chunks<T>(xs: readonly T[], n: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
	return out;
}

/**
 * The newest reply of each thread with replies, keyed by thread path (repliesSubpath of its ref).
 * A deleted one counts (the thread's activity time counts it too) and comes back marked deleted.
 * A thread whose newest reply can't be found (deleted for good, or a time dmart didn't give) has
 * no entry; a thread without replies has none either (its row shows the opening post).
 */
export async function lastReplies(
	scopes: readonly string[],
	items: readonly ActivityItem[]
): Promise<Map<string, LastReply>> {
	const out = new Map<string, LastReply>();
	const withReplies = items.filter((it) => it.stats.replies > 0 && stamp(it.stats.lastReplyRaw));
	const groups = byScope(withReplies, (it) => it.thread, scopes);
	await Promise.all(
		[...groups].flatMap(([scope, its]) =>
			chunks(its, ROWS_CHUNK).map(async (part) => {
				const chunk: ReplyAt[] = part.map((it) => ({
					path: pathOf(it.thread),
					at: stamp(it.stats.lastReplyRaw)!
				}));
				const paths = [...new Set(chunk.map((p) => p.path))];
				const times = [...new Set(chunk.map((p) => p.at))];
				const { records } = await query({
					subpath: scope,
					filter_types: ['content'],
					filter_schema_names: ['reply'],
					search: `@subpath:${paths.join('|')} @created_at:${times.join('|')}`,
					retrieve_json_payload: true,
					// a reply of another thread posted in the same microsecond comes back too (dropped)
					limit: chunk.length * 2
				});
				const wanted = new Set(chunk.map(replyAtKey));
				for (const rec of records) {
					const a = (rec.attributes ?? {}) as Record<string, unknown>;
					const at = stamp(a.created_at);
					if (!at) continue;
					const path = slash(rec.subpath);
					if (!wanted.has(replyAtKey({ path, at })) || out.has(path)) continue;
					const r = toReply(rec);
					if (!r.owner) continue;
					out.set(path, {
						owner: r.owner,
						body: r.body.deleted ? '' : r.body.body,
						deleted: r.body.deleted
					});
				}
			})
		)
	);
	return out;
}

/**
 * How many live replies each of `threads` had since `from` (the reader's local midnight), keyed by
 * thread path; a thread with none has no entry. One aggregation per scope that holds some of the
 * threads, per ROWS_CHUNK threads; the bound is an absolute instant (dateRange), whatever the
 * server's zone.
 */
export async function repliesSince(
	threads: readonly Thread[],
	scopes: readonly string[],
	from: Date
): Promise<Map<string, number>> {
	const groups = byScope(threads, (t) => t, scopes);
	const pages = await Promise.all(
		[...groups].flatMap(([scope, ts]) =>
			chunks(ts, ROWS_CHUNK).map((chunk) =>
				query({
					type: 'aggregation',
					subpath: scope,
					filter_types: ['content'],
					filter_schema_names: ['reply'],
					search: `@subpath:${[...new Set(chunk.map(pathOf))].join('|')} ${dateRange('created_at', from)} ${NOT_DELETED}`,
					// dmart refuses to ORDER an aggregation by a column that isn't grouped
					sort_by: 'subpath',
					sort_type: 'ascending',
					aggregation_data: {
						group_by: ['subpath'],
						reducers: [{ reducer_name: 'count', alias: 'n' }]
					},
					limit: chunk.length
				})
			)
		)
	);
	const out = new Map<string, number>();
	for (const { records } of pages) {
		for (const r of records) {
			const a = (r.attributes ?? {}) as Record<string, unknown>;
			const n = Number(a.n);
			if (typeof a.subpath === 'string' && Number.isFinite(n) && n > 0)
				out.set(slash(a.subpath), n);
		}
	}
	return out;
}

/**
 * A loader that gathers what the rows ask for within one turn of the event loop and asks for it
 * with one call of `run`: the cache starts its entries' fetches in microtasks, so a page's new
 * rows go out together, and a row refetched on its own (a reply event under its thread) alone.
 */
function gather<T, R>(
	run: (xs: T[]) => Promise<Map<string, R>>,
	keyOf: (x: T) => string
): (x: T) => Promise<R | undefined> {
	let queue: { x: T; resolve: (r: R | undefined) => void; reject: (e: unknown) => void }[] = [];
	return (x) =>
		new Promise((resolve, reject) => {
			queue.push({ x, resolve, reject });
			if (queue.length > 1) return;
			setTimeout(() => {
				const batch = queue;
				queue = [];
				run(batch.map((b) => b.x)).then(
					(found) => {
						for (const b of batch) b.resolve(found.get(keyOf(b.x)));
					},
					(e: unknown) => {
						for (const b of batch) b.reject(e);
					}
				);
			}, 0);
		});
}

/** One loader per group of rows that can share a query (the same scopes; the same day). */
const loaders = new Map<string, (x: never) => Promise<unknown>>();
function loaderFor<T, R>(group: string, make: () => (x: T) => Promise<R | undefined>) {
	let l = loaders.get(group) as ((x: T) => Promise<R | undefined>) | undefined;
	if (!l) {
		l = make();
		loaders.set(group, l as (x: never) => Promise<unknown>);
	}
	return l;
}

/**
 * A row's newest reply (null: none found), one cache entry per row: a page's rows are read in one
 * search per scope, "Load more" reads only the rows it adds, and a row whose thread changed
 * (its tag) is read again alone. The newest reply's time is in the key, so a new reply is a new
 * entry. As fresh as the rail's counts; an edit or a delete under the thread refreshes it.
 */
export function cachedLastReply(
	item: ActivityItem,
	scopes: readonly string[]
): Cached<LastReply | null> {
	const path = pathOf(item.thread);
	const group = scopes.join(',');
	const load = loaderFor(`last:${group}`, () =>
		gather<ActivityItem, LastReply>(
			(items) => lastReplies(scopes, items),
			(it) => pathOf(it.thread)
		)
	);
	return cached(
		`halqa:last:${group}:${path}@${stamp(item.stats.lastReplyRaw) ?? ''}`,
		[path],
		async () => (await load(item)) ?? null,
		{ maxAgeMs: COUNTS_MAX_AGE_MS }
	);
}

/** The reader's local midnight of `now`: "today" starts there. */
export function todayStart(now: Date): Date {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * How many live replies a row's thread had since the reader's local midnight of `now`, one cache
 * entry per row and day (the key changes only at midnight): read for a page's rows in one
 * aggregation per scope, for "Load more" only for the rows it adds; a reply under the thread
 * refreshes its row, at most once a minute.
 */
export function cachedRepliesToday(
	thread: Thread,
	scopes: readonly string[],
	now: Date
): Cached<number> {
	const path = pathOf(thread);
	const midnight = todayStart(now);
	const group = `${scopes.join(',')}:${midnight.getTime()}`;
	const load = loaderFor(`today:${group}`, () =>
		gather<Thread, number>((threads) => repliesSince(threads, scopes, midnight), pathOf)
	);
	return cached(
		`halqa:today:${group}:${path}`,
		[path],
		async () => (await load(thread)) ?? 0,
		COUNTS_OPTS
	);
}
