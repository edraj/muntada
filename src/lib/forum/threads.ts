import { getEntry, query } from '$lib/dmart/client';
import type { Q, ResponseEntry, ResponseRecord } from '$lib/dmart/client';
import { NAMES_CHUNK } from '$lib/dmart/limits';
import { scopeOf } from '$lib/model/access';
import { parseDmartDate, toReply, toThread } from '$lib/model/mappers';
import { categoryPath, repliesSubpath } from '$lib/model/paths';
import type { Category, PostRef, Reply, Thread } from '$lib/model/types';
import {
	NO_LIST_MUTES,
	hidesThread,
	replyMuteClauses,
	unmutedScopes,
	withMuteClauses,
	type ListMutes
} from './mutes';

/** Category pages list this many threads at a time. */
export const THREADS_PAGE = 30;
/** Home "Latest" shows this many threads at a time. */
export const LATEST_PAGE = 30;
const PINNED_MAX = 50;

/** Search clauses shared by the listings (dmart's negation also matches a missing field). */
export const NOT_DELETED = '-@payload.body.deleted:true';
/**
 * Only a record with a thread schema (`thread_<postType>`) is a thread: dmart accepts a record
 * with no schema in a category, and the forum ignores it. The prefix, not today's post types, so
 * a thread of a post type deleted later still shows. (A `*` in a selector is an ILIKE; payload
 * paths escape `_`.)
 */
export const THREAD_ONLY = '@payload.schema_shortname:thread_*';

export interface ThreadStats {
	replies: number;
	lastActivity: Date;
	/** Distinct reply authors, most recent first (at most 10); absent when dmart doesn't list them. */
	posters?: string[];
	/**
	 * dmart's own text for when the newest reply (deleted ones included, as `lastActivity` counts
	 * them) was posted, kept to the microsecond; absent when the thread has no replies. Classic's
	 * lastPosters reads it (`stamp`).
	 */
	lastReplyRaw?: string;
}

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);
/** A thread's full address ('/c/<tier>/<cat>/<thread>'), which is also its replies' subpath. */
const pathOf = (ref: PostRef) => repliesSubpath(ref);

/** A retrieved entry (which carries no subpath) as a query record at `subpath`. */
export function entryRecord(e: ResponseEntry, subpath: string): ResponseRecord {
	return {
		resource_type: 'content',
		uuid: e.uuid,
		shortname: e.shortname,
		subpath,
		attributes: e
	} as unknown as ResponseRecord;
}

/**
 * A date as a wall-clock string, the shape of dmart's created_at (which is in the dmart host's
 * zone, with no offset). Only for sending back a date read from dmart, such as Latest's paging
 * cursor: parsing and formatting both use the browser's zone, so the round trip keeps dmart's own
 * string. A window measured from "now" must use `dateRange` (`$lib/dmart/dates`) instead.
 */
export function toDmartDate(d: Date): string {
	const p = (n: number, w = 2) => String(n).padStart(w, '0');
	return (
		`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
		`T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
	);
}

const newestFirst: Pick<Q, 'sort_by' | 'sort_type' | 'retrieve_json_payload'> = {
	sort_by: 'created_at',
	sort_type: 'descending',
	retrieve_json_payload: true
};

/**
 * A category's threads, newest first, without deleted ones. Pinned threads come from a
 * separate first query and only with the first page (offset 0). `mutes` leaves out the threads
 * of the members the reader ignores (in the queries, so pages stay full; a category page passes
 * no muted categories: its own page lists a muted category).
 */
export async function listThreads(
	cat: Category,
	o: { offset?: number; limit?: number; mutes?: ListMutes } = {}
): Promise<{ pinned: Thread[]; threads: Thread[]; total: number }> {
	const offset = o.offset ?? 0;
	const limit = o.limit ?? THREADS_PAGE;
	const mutes = o.mutes ?? NO_LIST_MUTES;
	const base: Q = {
		subpath: categoryPath(cat.tier, cat.key),
		exact_subpath: true,
		filter_types: ['content'],
		...newestFirst
	};
	const pinned =
		offset === 0
			? query({
					...base,
					search: withMuteClauses(`@payload.body.pinned:true ${THREAD_ONLY} ${NOT_DELETED}`, mutes),
					limit: PINNED_MAX,
					offset: 0
				})
			: null;
	const rest = query({
		...base,
		search: withMuteClauses(`-@payload.body.pinned:true ${THREAD_ONLY} ${NOT_DELETED}`, mutes),
		limit,
		offset,
		retrieve_total: true
	});
	const [p, r] = await Promise.all([pinned, rest]);
	const shown = (t: Thread) => !hidesThread(mutes, t); // past what one search carries
	return {
		pinned: (p?.records ?? []).map(toThread).filter(shown),
		threads: r.records.map(toThread).filter(shown),
		total: r.total
	};
}

const THREAD_SCHEMA_PREFIX = 'thread_';

/** One thread (its first post), or null when it is missing or not readable. */
export async function getThread(cat: Category, shortname: string): Promise<Thread | null> {
	const subpath = categoryPath(cat.tier, cat.key);
	const e = await getEntry('content', subpath, shortname);
	if (!e || !e.payload?.schema_shortname?.startsWith(THREAD_SCHEMA_PREFIX)) return null;
	return toThread(entryRecord(e, subpath));
}

const MAX_POSTERS = 10;
/** Threads per stats aggregation: its `@subpath:` list stays short (widened windows reach 1,000). */
const STATS_CHUNK = 100;

/** dmart's `tolist` lists reply authors oldest first: keep the most recent distinct ones. */
function posterList(v: unknown): string[] | undefined {
	const list =
		typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v.map((x) => String(x)) : null;
	if (!list) return undefined;
	const recentFirst = list
		.map((s) => s.trim())
		.filter(Boolean)
		.reverse();
	return [...new Set(recentFirst)].slice(0, MAX_POSTERS);
}

/**
 * Reply count and last activity for `threads`, all below `subpath`, keyed by thread path: one
 * aggregation over the reply schema, grouped by subpath (a reply's subpath is its thread's
 * path), per STATS_CHUNK threads.
 */
async function statsAt(subpath: string, threads: Thread[]): Promise<Map<string, ThreadStats>> {
	const out = new Map<string, ThreadStats>();
	const paths = [...new Set(threads.map((t) => pathOf(t.ref)))];
	if (!paths.length) return out;
	const chunks: string[][] = [];
	for (let i = 0; i < paths.length; i += STATS_CHUNK) chunks.push(paths.slice(i, i + STATS_CHUNK));
	const pages = await Promise.all(
		chunks.map((chunk) =>
			query({
				type: 'aggregation',
				subpath,
				filter_types: ['content'],
				filter_schema_names: ['reply'],
				search: `@subpath:${chunk.join('|')}`,
				// tsdmart fills in sort_by=created_at when it's missing, and dmart refuses to ORDER an
				// aggregation by a column that isn't grouped: sort by the grouped subpath instead.
				sort_by: 'subpath',
				sort_type: 'ascending',
				aggregation_data: {
					group_by: ['subpath'],
					reducers: [
						{ reducer_name: 'count', alias: 'n' },
						{ reducer_name: 'max', args: ['created_at'], alias: 'last' },
						{ reducer_name: 'tolist', args: ['owner_shortname'], alias: 'posters' }
					]
				},
				limit: chunk.length
			})
		)
	);
	const rows = new Map<string, Record<string, unknown>>();
	for (const { records } of pages) {
		for (const r of records) {
			const a = (r.attributes ?? {}) as Record<string, unknown>;
			if (typeof a.subpath === 'string') rows.set(slash(a.subpath), a);
		}
	}
	for (const t of threads) {
		const row = rows.get(pathOf(t.ref));
		const n = Number(row?.n ?? 0);
		const last = typeof row?.last === 'string' && row.last ? parseDmartDate(row.last) : null;
		const stats: ThreadStats = {
			replies: Number.isFinite(n) ? n : 0,
			lastActivity: last && last > t.createdAt ? last : t.createdAt
		};
		const posters = posterList(row?.posters);
		if (posters) stats.posters = posters;
		if (typeof row?.last === 'string' && row.last && stats.replies > 0)
			stats.lastReplyRaw = row.last;
		out.set(pathOf(t.ref), stats);
	}
	return out;
}

/** Reply count and last activity of a category's threads, keyed by thread shortname. */
export async function threadStats(
	cat: Category,
	threads: Thread[]
): Promise<Map<string, ThreadStats>> {
	const byPath = await statsAt(categoryPath(cat.tier, cat.key), threads);
	const out = new Map<string, ThreadStats>();
	for (const t of threads) {
		const s = byPath.get(pathOf(t.ref));
		if (s) out.set(t.shortname, s);
	}
	return out;
}

/**
 * Reply count and last activity of threads of any category, keyed by thread path: one
 * aggregation per scope (Access.scopes) that holds some of them (a thread outside every scope:
 * over its own category), per 100 threads.
 */
export async function statsByScope(
	scopes: readonly string[],
	threads: Thread[]
): Promise<Map<string, ThreadStats>> {
	const byScope = new Map<string, Thread[]>();
	for (const t of threads) {
		const at = scopeOf(t.ref.subpath, scopes) ?? slash(t.ref.subpath);
		byScope.set(at, [...(byScope.get(at) ?? []), t]);
	}
	const maps = await Promise.all([...byScope].map(([subpath, ts]) => statsAt(subpath, ts)));
	return new Map(maps.flatMap((m) => [...m]));
}

/**
 * Pure: the threads ordered by last activity — the later of a thread's creation and its newest
 * reply among `recentReplies` — newest first, each thread once, at most `limit`.
 */
export function mergeLatest(threads: Thread[], recentReplies: Reply[], limit: number): Thread[] {
	const newest = new Map<string, number>();
	for (const r of recentReplies) {
		const k = pathOf(r.thread);
		newest.set(k, Math.max(newest.get(k) ?? 0, r.createdAt.getTime()));
	}
	const seen = new Set<string>();
	const items: { t: Thread; at: number }[] = [];
	for (const t of threads) {
		const k = pathOf(t.ref);
		if (seen.has(k)) continue;
		seen.add(k);
		items.push({ t, at: Math.max(t.createdAt.getTime(), newest.get(k) ?? 0) });
	}
	items.sort((a, b) => b.at - a.at);
	return items.slice(0, Math.max(0, limit)).map((x) => x.t);
}

/**
 * Threads by key (deleted ones too). One query by shortname per scope (Access.scopes) that holds
 * some of them, keeping only the records at the asked paths (a shortname can repeat across the
 * scope's categories); a thread outside every scope is read in its own category, exactly.
 */
export async function threadsByRef(
	refs: PostRef[],
	scopes: readonly string[] = []
): Promise<Thread[]> {
	const wanted = new Set(
		refs.map((r) => pathOf({ subpath: slash(r.subpath), shortname: r.shortname }))
	);
	const at = new Map<string, { exact: boolean; names: Set<string> }>();
	for (const r of refs) {
		const cat = slash(r.subpath);
		const scope = scopeOf(cat, scopes) ?? cat;
		const g = at.get(scope) ?? { exact: true, names: new Set<string>() };
		g.exact &&= scope === cat;
		g.names.add(r.shortname);
		at.set(scope, g);
	}
	const queries = [...at].flatMap(([subpath, { exact, names }]) => {
		const all = [...names];
		const chunks: string[][] = [];
		for (let i = 0; i < all.length; i += NAMES_CHUNK) chunks.push(all.slice(i, i + NAMES_CHUNK));
		return chunks.map((chunk) =>
			query({
				subpath,
				...(exact ? { exact_subpath: true } : {}),
				filter_types: ['content'],
				filter_shortnames: chunk,
				search: THREAD_ONLY,
				retrieve_json_payload: true,
				// a namesake in another category of the scope comes back too (and is dropped)
				limit: exact ? chunk.length : chunk.length * 2
			})
		);
	});
	const pages = await Promise.all(queries);
	return pages.flatMap((p) => p.records.map(toThread)).filter((t) => wanted.has(pathOf(t.ref)));
}

/**
 * Thread titles for `refs`, keyed by thread path ('/c/<tier>/<cat>/<thread>'); `scopes` lets
 * the threads of one scope be read in one query (see threadsByRef).
 */
export async function threadTitles(
	refs: PostRef[],
	scopes: readonly string[] = []
): Promise<Map<string, string>> {
	const threads = await threadsByRef(refs, scopes);
	return new Map(threads.map((t) => [pathOf(t.ref), t.body.title]));
}

/** Replies outnumber threads: each round reads this many times more replies than threads. */
const REPLY_WINDOW = 3;
/** "Load more" keeps reading rounds until it has a page's worth of threads, at most this often. */
const LATEST_ROUNDS = 5;
const MAX_WINDOW = 1000;

export interface LatestItem {
	thread: Thread;
	stats: ThreadStats;
}

/** One page of Latest; pass `next` back as `before` for the following page (null: the end). */
export interface LatestPage {
	items: LatestItem[];
	next: Date | null;
}

/** dmart's `to_date` is inclusive: this covers every post created before `before` (to the µs). */
function createdBefore(before: Date): string {
	return `${toDmartDate(new Date(before.getTime() - 1))}999`;
}

/**
 * One round of Latest below `before`. Per scope (a readable tier, or a category a custom role
 * reads), a window of the newest threads and one of the newest replies (both created before
 * `before`); threads seen only through a reply are read by key. The **watermark** W is the
 * latest "oldest item" among the windows that came back full: above W the windows saw every
 * post, so every thread whose real last activity lies in (W, before) is known and shown, and
 * nothing below W is. Threads active at or after `before` were shown on an earlier page and are
 * dropped. The next round starts at W + 1 ms (null when no window was full: everything is shown).
 */
async function latestRound(
	scopes: readonly string[],
	size: number,
	before: Date | null,
	mutes: ListMutes
): Promise<LatestPage> {
	const to = before ? { to_date: createdBefore(before) } : {};
	const perScope = await Promise.all(
		scopes.map(async (subpath) => {
			const base: Q = { subpath, filter_types: ['content'], ...newestFirst, ...to };
			const replyLimit = size * REPLY_WINDOW;
			const [threads, replies] = await Promise.all([
				query({
					...base,
					search: withMuteClauses(`${THREAD_ONLY} ${NOT_DELETED}`, mutes),
					limit: size
				}),
				// only each reply's thread (its subpath) and date are used: no bodies; the muted
				// categories' replies are left out (they would only take room in the window)
				query({
					...base,
					filter_schema_names: ['reply'],
					search: replyMuteClauses(mutes),
					limit: replyLimit,
					retrieve_json_payload: false
				})
			]);
			const t = threads.records.map(toThread);
			const r = replies.records.map(toReply);
			const oldest = (xs: { createdAt: Date }[]) =>
				Math.min(...xs.map((x) => x.createdAt.getTime()));
			const marks: number[] = [];
			if (t.length >= size) marks.push(oldest(t));
			if (r.length >= replyLimit) marks.push(oldest(r));
			return { threads: t, replies: r, marks };
		})
	);
	const marks = perScope.flatMap((x) => x.marks);
	const watermark = marks.length ? Math.max(...marks) : null;
	const fetched = perScope.flatMap((x) => x.threads);
	const replies = perScope.flatMap((x) => x.replies);

	const known = new Set(fetched.map((t) => pathOf(t.ref)));
	const missing = new Map<string, PostRef>();
	for (const r of replies) {
		const k = pathOf(r.thread);
		if (!known.has(k)) missing.set(k, r.thread);
	}
	const resolved = missing.size ? await threadsByRef([...missing.values()], scopes) : [];
	// a muted thread still comes in through a reply to it: it is left out here
	const candidates = mergeLatest(
		[...fetched, ...resolved].filter((t) => !t.body.deleted && !hidesThread(mutes, t)),
		replies,
		Number.POSITIVE_INFINITY
	);

	const stats = await statsByScope(scopes, candidates);
	const newestReply = new Map<string, number>();
	for (const r of replies) {
		const k = pathOf(r.thread);
		newestReply.set(k, Math.max(newestReply.get(k) ?? 0, r.createdAt.getTime()));
	}

	const items = candidates
		.map((thread): LatestItem => {
			const k = pathOf(thread.ref);
			const s = stats.get(k) ?? { replies: 0, lastActivity: thread.createdAt };
			const seen = newestReply.get(k) ?? 0;
			const lastActivity = seen > s.lastActivity.getTime() ? new Date(seen) : s.lastActivity;
			return { thread, stats: { ...s, lastActivity } };
		})
		.filter(({ stats: { lastActivity } }) => {
			const at = lastActivity.getTime();
			return (!before || at < before.getTime()) && (watermark === null || at > watermark);
		})
		.sort((a, b) => b.stats.lastActivity.getTime() - a.stats.lastActivity.getTime());
	return { items, next: watermark === null ? null : new Date(watermark + 1) };
}

/**
 * Home "Latest": threads of the person's scopes (Access.scopes) by last activity, newest first.
 * Each scope is queried on its own (listing /c is empty for non-staff). Pages partition the
 * activity timeline, so paging never repeats or skips a thread; a page reads rounds (see
 * latestRound) until it holds `limit` threads or the timeline ends. `before` is the previous
 * page's `next`. `mutes` leaves out the threads of ignored members and muted categories.
 */
export async function latestPage(
	scopes: readonly string[],
	o: { limit?: number; before?: Date; mutes?: ListMutes } = {}
): Promise<LatestPage> {
	const limit = o.limit ?? LATEST_PAGE;
	const mutes = o.mutes ?? NO_LIST_MUTES;
	scopes = unmutedScopes(mutes, scopes);
	let before = o.before ?? null;
	const items: LatestItem[] = [];
	for (let round = 0; round < LATEST_ROUNDS && items.length < limit; round++) {
		let size = limit;
		let r = await latestRound(scopes, size, before, mutes);
		const stuck = (x: LatestPage) => !!x.next && !!before && x.next >= before;
		// A full window made of one timestamp can't move the watermark: widen it.
		while (stuck(r) && size < MAX_WINDOW) {
			size = Math.min(MAX_WINDOW, size * 4);
			r = await latestRound(scopes, size, before, mutes);
		}
		items.push(...r.items);
		// Still stuck (over MAX_WINDOW posts in one millisecond): step past it rather than loop.
		before = stuck(r) ? new Date(before!.getTime() - 1) : r.next;
		if (!before) break;
	}
	return { items, next: before };
}

/** The first page of Latest (or the page at `before`); see latestPage. */
export async function latestThreads(
	scopes: readonly string[],
	o: { limit?: number; before?: Date } = {}
): Promise<{ thread: Thread; stats: ThreadStats }[]> {
	return (await latestPage(scopes, o)).items;
}

/** When the post's content was last edited (body.edited_at, R21), or null if never. */
export function editedDate(post: Thread | Reply): Date | null {
	const raw = post.body.edited_at;
	if (!raw) return null;
	const d = new Date(raw);
	return Number.isNaN(d.getTime()) ? null : d;
}
