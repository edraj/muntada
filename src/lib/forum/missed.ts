import { query } from '$lib/dmart/client';
import { dateRange } from '$lib/dmart/dates';
import { scopeOf } from '$lib/model/access';
import { toThread } from '$lib/model/mappers';
import { categoryPath, isShortname } from '$lib/model/paths';
import { isSafeTag } from '$lib/model/tags';
import type { Category, Thread, TopicFollow } from '$lib/model/types';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { TOPIC_TAGS_MAX } from './lists';
import { hidesThread, listMutesKey, unmutedScopes, withMuteClauses, type ListMutes } from './mutes';
import { NOT_DELETED, THREAD_ONLY, statsByScope } from './threads';

/*
 * What you missed (round 3): a digest of what is new since the member's last visit (visits.ts),
 * never an Unread list: no per-thread marks, nothing to mark as read, no counts on the rows.
 * Two ranked sections, each read with one search per readable scope:
 * - New in what you follow: threads started since then in the categories and with the tags the
 *   member follows (round 2's follows). dmart's count of the same searches is the home banner's N.
 * - Popular since your visit: threads started since then anywhere the member reads.
 * The threads both sections found are then ranked by replies + reactions (the thread's own and its
 * replies'), with one reply aggregation and one reaction aggregation per scope (per
 * MISSED_SCAN threads); the newest first among equals. Every section leaves out the member's own
 * threads, deleted ones, ignored members' threads and muted categories. Popular leaves out the
 * threads the first section shows.
 */

/** Threads each section shows at most. */
export const MISSED_SHOWN = 10;
/** Threads each section reads per scope at most (the newest): the ranking ranks those. */
export const MISSED_SCAN = 100;
/** Followed categories one search names at most. */
const CATS_MAX = 100;
/** Posts with reactions one aggregation reads at most (a group per post). */
const REACTION_GROUPS_MAX = 5000;
/** The search clauses of a thread started since `from`, not deleted. */
const liveSince = (from: Date) => `${THREAD_ONLY} ${NOT_DELETED} ${dateRange('created_at', from)}`;

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);
const pathOf = (t: Pick<Thread, 'ref'>) => `${slash(t.ref.subpath)}/${t.ref.shortname}`;

/** What both sections read. */
export interface MissedInput {
	/** The signed-in member: their own threads are left out. */
	me: string;
	/** The scopes the member reads (Access.scopes). */
	scopes: readonly string[];
	/** The start of the window (visits.ts missedFrom). */
	from: Date;
	/** The member's category and tag follows; null when the forum has none (no first section). */
	topics: readonly TopicFollow[] | null;
	/** A category by key as the forum has it now. */
	categoryOf: (key: string) => Pick<Category, 'key' | 'tier'> | null | undefined;
	/** The member's mutes (muted categories included). */
	mutes: ListMutes;
}

/**
 * The search group that keeps `scope`'s threads to the followed ones: `(@subpath:<followed
 * categories in the scope> or @payload.body.tags:<followed tags>)`; null when nothing followed can
 * be in that scope (the scope is then not asked at all: an empty group would match everything).
 * Muted categories are never named.
 */
export function followClause(
	scope: string,
	i: Pick<MissedInput, 'scopes' | 'topics' | 'categoryOf' | 'mutes'>
): string | null {
	const muted = new Set(i.mutes.categories.map((c) => c.key));
	const cats = new Set<string>();
	const tags = new Set<string>();
	for (const f of i.topics ?? []) {
		if (f.kind === 'tag') {
			if (isSafeTag(f.target)) tags.add(f.target);
			continue;
		}
		if (muted.has(f.target) || !isShortname(f.target)) continue;
		const c = i.categoryOf(f.target);
		if (!c || c.key !== f.target) continue;
		const path = categoryPath(c.tier, c.key);
		if (scopeOf(path, i.scopes) === scope) cats.add(path);
	}
	const parts: string[] = [];
	if (cats.size) parts.push(`@subpath:${[...cats].slice(0, CATS_MAX).join('|')}`);
	if (tags.size) parts.push(`@payload.body.tags:${[...tags].slice(0, TOPIC_TAGS_MAX).join('|')}`);
	return parts.length ? `(${parts.join(' or ')})` : null;
}

/** `search` with the member's own threads, ignored members and muted categories left out. */
function excluding(search: string, i: Pick<MissedInput, 'me' | 'mutes'>): string {
	const own = isShortname(i.me) ? ` -@owner_shortname:${i.me}` : '';
	return withMuteClauses(`${search}${own}`, i.mutes);
}

/** One section's search in one scope: the newest MISSED_SCAN threads and the total. */
async function sinceIn(
	subpath: string,
	search: string,
	i: Pick<MissedInput, 'me' | 'mutes'>
): Promise<{ threads: Thread[]; total: number }> {
	const { records, total } = await query({
		subpath,
		filter_types: ['content'],
		search: excluding(search, i),
		retrieve_json_payload: true,
		retrieve_total: true,
		sort_by: 'created_at',
		sort_type: 'descending',
		limit: MISSED_SCAN
	});
	const threads = records
		.map(toThread)
		.filter((t) => !t.body.deleted && t.owner !== i.me && !hidesThread(i.mutes, t));
	return { threads, total: Math.max(total, threads.length) };
}

/** Threads started since `from` in what the member follows, and how many there are in all. */
export interface FollowedSince {
	threads: Thread[];
	total: number;
}

/** The searches of New in what you follow: one per readable scope where a follow can be. */
function followedSearches(i: MissedInput): { scope: string; search: string }[] {
	const out: { scope: string; search: string }[] = [];
	for (const scope of unmutedScopes(i.mutes, i.scopes)) {
		const clause = followClause(scope, i);
		if (clause) out.push({ scope, search: `${liveSince(i.from)} ${clause}` });
	}
	return out;
}

/**
 * New in what you follow: per readable scope that can hold a followed category or a followed tag,
 * one search (followClause). Nothing is read without follows.
 */
export async function followedSince(i: MissedInput): Promise<FollowedSince> {
	const pages = await Promise.all(
		followedSearches(i).map(({ scope, search }) => sinceIn(scope, search, i))
	);
	return {
		threads: pages.flatMap((p) => p.threads),
		total: pages.reduce((n, p) => n + p.total, 0)
	};
}

/**
 * The home banner's N: how many threads New in what you follow has, exactly (dmart's count of the
 * same searches, one per scope; no records read).
 */
export async function followedCount(i: MissedInput): Promise<number> {
	const totals = await Promise.all(
		followedSearches(i).map(({ scope, search }) =>
			query({
				type: 'counters',
				subpath: scope,
				filter_types: ['content'],
				search: excluding(search, i),
				retrieve_total: true,
				limit: 1
			}).then((r) => r.total)
		)
	);
	return totals.reduce((n, x) => n + x, 0);
}

/** A stable id of what the reads of `i` depend on, for their cache keys. */
export function followedKey(i: MissedInput): string {
	const topics = (i.topics ?? [])
		.map((f) => `${f.kind}:${f.target}`)
		.sort()
		.join(',');
	return `${i.me}:${i.from.getTime()}:${i.scopes.join(',')}:${topics}:${listMutesKey(i.mutes)}`;
}

/**
 * followedCount through the shared cache, for the home banner. A digest of the visit, so it is
 * not live: re-read after a few minutes.
 */
export function cachedFollowedCount(i: MissedInput): Cached<number> {
	return cached(`missed:count:${followedKey(i)}`, [], () => followedCount(i), {
		maxAgeMs: 5 * 60_000
	});
}

/** Popular since your visit: per readable scope, one search for the threads started since. */
export async function startedSince(i: MissedInput): Promise<Thread[]> {
	const pages = await Promise.all(
		unmutedScopes(i.mutes, i.scopes).map((scope) => sinceIn(scope, liveSince(i.from), i))
	);
	return pages.flatMap((p) => p.threads);
}

/** The thread a post's attachment subpath belongs to ('/c/<tier>/<cat>/<thread>[/<reply>]'). */
function threadPathOf(subpath: string): string | null {
	const parts = slash(subpath).split('/').filter(Boolean);
	if (parts[0] !== 'c' || parts.length < 4 || parts.length > 5) return null;
	return '/' + parts.slice(0, 4).join('/');
}

/**
 * Per thread path: the reactions on the thread and on its replies. One attachments aggregation
 * per scope per MISSED_SCAN threads, grouped by the post they are on.
 */
export async function reactionCounts(
	scopes: readonly string[],
	threads: readonly Thread[]
): Promise<Map<string, number>> {
	const byScope = new Map<string, string[]>();
	for (const t of threads) {
		const p = pathOf(t);
		const at = scopeOf(p, scopes) ?? slash(t.ref.subpath);
		const list = byScope.get(at) ?? [];
		if (!list.includes(p)) list.push(p);
		byScope.set(at, list);
	}
	const jobs: Promise<{ records: { attributes?: unknown }[] }>[] = [];
	for (const [subpath, paths] of byScope) {
		for (let k = 0; k < paths.length; k += MISSED_SCAN) {
			const chunk = paths.slice(k, k + MISSED_SCAN);
			jobs.push(
				query({
					type: 'attachments_aggregation',
					subpath,
					filter_types: ['reaction'],
					// the thread's own reactions, and its replies' (one level below it)
					search: `@subpath:${chunk.flatMap((p) => [p, `${p}/*`]).join('|')}`,
					sort_by: 'subpath',
					sort_type: 'ascending',
					aggregation_data: {
						group_by: ['subpath'],
						reducers: [{ reducer_name: 'count', alias: 'n' }]
					},
					limit: REACTION_GROUPS_MAX
				})
			);
		}
	}
	const wanted = new Set(threads.map(pathOf));
	const out = new Map<string, number>();
	for (const { records } of await Promise.all(jobs)) {
		if (records.length >= REACTION_GROUPS_MAX)
			console.warn('montada: reaction groups cut at', REACTION_GROUPS_MAX);
		for (const r of records) {
			const a = (r.attributes ?? {}) as Record<string, unknown>;
			const at = typeof a.subpath === 'string' ? threadPathOf(a.subpath) : null;
			const n = Number(a.n ?? 0);
			if (!at || !wanted.has(at) || !(n > 0)) continue;
			out.set(at, (out.get(at) ?? 0) + n);
		}
	}
	return out;
}

/** A thread of the digest and what ranked it (never shown on its row). */
export interface MissedItem {
	thread: Thread;
	score: number;
}

/**
 * Pure: the threads ranked by `score` (replies + reactions), the newest first among equals, each
 * once, at most `limit`, leaving out the paths in `skip`.
 */
export function rankMissed(
	threads: readonly Thread[],
	score: (t: Thread) => number,
	limit: number,
	skip: ReadonlySet<string> = new Set()
): MissedItem[] {
	const seen = new Set<string>(skip);
	const items: MissedItem[] = [];
	for (const t of threads) {
		const p = pathOf(t);
		if (seen.has(p)) continue;
		seen.add(p);
		items.push({ thread: t, score: score(t) });
	}
	return items
		.sort(
			(a, b) => b.score - a.score || b.thread.createdAt.getTime() - a.thread.createdAt.getTime()
		)
		.slice(0, Math.max(0, limit));
}

/** The page's two sections. */
export interface MissedDigest {
	/** New in what you follow; null when the forum has no category or tag follows. */
	followed: MissedItem[] | null;
	popular: MissedItem[];
}

/**
 * The digest: the followed threads (when the member follows anything) and the threads started
 * since, ranked together by replies + reactions.
 */
export async function missedDigest(i: MissedInput): Promise<MissedDigest> {
	const [followed, started] = await Promise.all([
		i.topics?.length ? followedSince(i) : null,
		startedSince(i)
	]);
	const all = [...(followed?.threads ?? []), ...started];
	const unique = [...new Map(all.map((t) => [pathOf(t), t])).values()];
	const [stats, reactions] = await Promise.all([
		statsByScope(i.scopes, unique),
		reactionCounts(i.scopes, unique)
	]);
	const score = (t: Thread) =>
		(stats.get(pathOf(t))?.replies ?? 0) + (reactions.get(pathOf(t)) ?? 0);
	const top = i.topics ? rankMissed(followed?.threads ?? [], score, MISSED_SHOWN) : null;
	const shown = new Set((top ?? []).map((x) => pathOf(x.thread)));
	return { followed: top, popular: rankMissed(started, score, MISSED_SHOWN, shown) };
}

/** missedDigest through the shared cache (not live: re-read after a few minutes). */
export function cachedMissedDigest(i: MissedInput): Cached<MissedDigest> {
	return cached(`missed:digest:${followedKey(i)}`, [], () => missedDigest(i), {
		maxAgeMs: 5 * 60_000
	});
}
