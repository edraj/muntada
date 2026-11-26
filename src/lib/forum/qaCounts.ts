import { query } from '$lib/dmart/client';
import { scopeOf } from '$lib/model/access';
import { isShortname, parsePostSubpath, repliesSubpath } from '$lib/model/paths';
import type { ForumSettings, Thread } from '$lib/model/types';
import { cached, type Cached, type CacheOptions } from '$lib/state/cache.svelte';
import { COUNTS_MAX_AGE_MS, COUNTS_MIN_INTERVAL_MS } from './lists';
import { NOT_DELETED } from './threads';

/*
 * Jawab's counts (spec §7.6): questions and solved questions per category, answers (main replies)
 * per thread, and a member's questions and answers. Aggregations only, a fixed number of queries
 * per scope (Access.scopes) however many categories, threads or authors: two per scope for the
 * categories, one per scope for the answers on a page (per ANSWERS_CHUNK threads), one per scope
 * for a member. Each is cached like the rail's counts.
 */

/** More category folders than any forum has in one tier. */
const GROUPS_MAX = 1000;
/** Threads per answers aggregation: its `@subpath:` list stays short (a page shows 30). */
const ANSWERS_CHUNK = 100;

/**
 * A thread with an accepted answer: the key is set to a reply's name. `acceptAnswer` writes a
 * shortname, or null to unaccept, which removes the key (dmart's `-@…:null`: present and not
 * null).
 */
const SOLVED = '-@payload.body.accepted_reply:null';
/** A main-list reply: no host (dmart's `@…:null`: missing or null), as `mainRepliesSearch`. */
const MAIN_REPLY = '@payload.schema_shortname:reply @payload.body.parent:null';

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);
const pathOf = (t: Thread) => repliesSubpath(t.ref);
/** One aggregation row's values. */
const attrs = (r: { attributes?: unknown }) => (r.attributes ?? {}) as Record<string, unknown>;

/** The cached counts' options: as fresh as the rail's counts, refetched at most once a minute. */
const COUNTS_OPTS: CacheOptions = {
	maxAgeMs: COUNTS_MAX_AGE_MS,
	minIntervalMs: COUNTS_MIN_INTERVAL_MS
};

/** The thread schemas (`thread_<key>`) of the forum's Q&A post types, in the settings' order. */
export function qaSchemas(settings: ForumSettings | null): string[] {
	return (settings?.post_types ?? [])
		.filter((pt) => pt.qa)
		.map((pt) => `thread_${pt.key}`)
		.filter(isShortname);
}

/** The solved questions as a whole percent of the questions; null when there are none. */
export function solvedShare(c: { questions: number; solved: number }): number | null {
	if (!(c.questions > 0)) return null;
	return Math.round((100 * c.solved) / c.questions);
}

export interface QaCategoryCount {
	questions: number;
	solved: number;
}

/** Per category folder of one scope, the count of the threads `search` matches. */
async function perFolder(
	subpath: string,
	schemas: readonly string[],
	search: string
): Promise<Map<string, number>> {
	const { records } = await query({
		type: 'aggregation',
		subpath,
		filter_types: ['content'],
		filter_schema_names: [...schemas],
		search,
		// dmart refuses to ORDER an aggregation by a column that isn't grouped
		sort_by: 'subpath',
		sort_type: 'ascending',
		aggregation_data: {
			group_by: ['subpath'],
			reducers: [{ reducer_name: 'count', alias: 'n' }]
		},
		limit: GROUPS_MAX
	});
	const out = new Map<string, number>();
	for (const r of records) {
		const a = attrs(r);
		if (typeof a.subpath !== 'string') continue;
		const at = parsePostSubpath(a.subpath);
		const n = Number(a.n);
		if (!at || at.thread !== null || !Number.isFinite(n)) continue;
		out.set(at.category, (out.get(at.category) ?? 0) + n);
	}
	return out;
}

/**
 * Per category key, its live questions (threads of the Q&A post types `schemas`, see qaSchemas)
 * and how many of them have an accepted answer, over the scopes: two aggregations per scope,
 * grouped by category folder. A category part-way through a tier move has questions in two
 * tiers' folders: those add up. A category without live questions has no entry; no Q&A type,
 * no entries (and no query).
 */
export async function qaCategoryCounts(
	scopes: readonly string[],
	schemas: readonly string[]
): Promise<Map<string, QaCategoryCount>> {
	const out = new Map<string, QaCategoryCount>();
	if (!schemas.length) return out;
	const pages = await Promise.all(
		scopes.map((s) =>
			Promise.all([
				perFolder(s, schemas, NOT_DELETED),
				perFolder(s, schemas, `${SOLVED} ${NOT_DELETED}`)
			])
		)
	);
	for (const [questions] of pages) {
		for (const [key, n] of questions) {
			const had = out.get(key);
			out.set(key, { questions: (had?.questions ?? 0) + n, solved: had?.solved ?? 0 });
		}
	}
	for (const [, solved] of pages) {
		for (const [key, n] of solved) {
			const had = out.get(key);
			if (had) had.solved += n;
		}
	}
	return out;
}

/** The live main replies of `threads`, all below `subpath`, keyed by thread path. */
async function answersAt(
	subpath: string,
	threads: readonly Thread[]
): Promise<Map<string, number>> {
	const paths = [...new Set(threads.map(pathOf))];
	const chunks: string[][] = [];
	for (let i = 0; i < paths.length; i += ANSWERS_CHUNK)
		chunks.push(paths.slice(i, i + ANSWERS_CHUNK));
	const pages = await Promise.all(
		chunks.map((chunk) =>
			query({
				type: 'aggregation',
				subpath,
				filter_types: ['content'],
				filter_schema_names: ['reply'],
				search: `@subpath:${chunk.join('|')} @payload.body.parent:null ${NOT_DELETED}`,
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
	);
	const out = new Map<string, number>();
	for (const { records } of pages) {
		for (const r of records) {
			const a = attrs(r);
			const n = Number(a.n);
			if (typeof a.subpath === 'string' && Number.isFinite(n)) out.set(slash(a.subpath), n);
		}
	}
	return out;
}

/**
 * The answers of each of `threads`: its live main-list replies (side replies and deleted ones
 * left out), keyed by thread path ('/c/<tier>/<cat>/<thread>'), 0 for a thread without any. One
 * aggregation per scope (Access.scopes) that holds some of the threads (a thread outside every
 * scope: over its own category), per ANSWERS_CHUNK threads, as statsByScope reads the reply
 * counts. The orphans the thread page adopts into its main list (mainRepliesSearch) aren't
 * counted.
 */
export async function mainReplyCounts(
	threads: readonly Thread[],
	scopes: readonly string[]
): Promise<Map<string, number>> {
	const byScope = new Map<string, Thread[]>();
	for (const t of threads) {
		const at = scopeOf(t.ref.subpath, scopes) ?? slash(t.ref.subpath);
		byScope.set(at, [...(byScope.get(at) ?? []), t]);
	}
	const maps = await Promise.all([...byScope].map(([subpath, ts]) => answersAt(subpath, ts)));
	const found = new Map(maps.flatMap((m) => [...m]));
	return new Map(threads.map((t) => [pathOf(t), found.get(pathOf(t)) ?? 0]));
}

/**
 * The member's live questions (threads of the Q&A post types `schemas`) and answers (live
 * main-list replies, on any thread) over the scopes: one aggregation per scope, by owner,
 * grouped by schema. A name that isn't a username counts nothing (it never reaches the search).
 */
export async function qaActivity(
	user: string,
	scopes: readonly string[],
	schemas: readonly string[]
): Promise<{ questions: number; answers: number }> {
	const out = { questions: 0, answers: 0 };
	if (!isShortname(user)) return out;
	const qa = schemas.filter(isShortname);
	const which = qa.length
		? `(@payload.schema_shortname:${qa.join('|')} or ${MAIN_REPLY})`
		: MAIN_REPLY;
	const pages = await Promise.all(
		scopes.map((subpath) =>
			query({
				type: 'aggregation',
				subpath,
				filter_types: ['content'],
				search: `@owner_shortname:${user} ${which} ${NOT_DELETED}`,
				// dmart refuses to ORDER an aggregation by a column that isn't grouped
				sort_by: 'payload.schema_shortname',
				sort_type: 'ascending',
				aggregation_data: {
					group_by: ['payload.schema_shortname'],
					reducers: [{ reducer_name: 'count', alias: 'n' }]
				},
				// a row per Q&A type, and the replies'
				limit: qa.length + 1
			})
		)
	);
	for (const { records } of pages) {
		for (const r of records) {
			const a = attrs(r);
			const schema = a.payload_schema_shortname;
			const n = Number(a.n);
			if (typeof schema !== 'string' || !Number.isFinite(n)) continue;
			if (schema === 'reply') out.answers += n;
			else if (qa.includes(schema)) out.questions += n;
		}
	}
	return out;
}

/** qaCategoryCounts, cached per scopes and Q&A types; a thread write in a scope refreshes it. */
export function cachedQaCategoryCounts(
	scopes: readonly string[],
	schemas: readonly string[]
): Cached<Map<string, QaCategoryCount>> {
	return cached(
		`qa:categories:${scopes.join(',')}:${schemas.join(',')}`,
		[...scopes],
		() => qaCategoryCounts(scopes, schemas),
		COUNTS_OPTS
	);
}

/**
 * mainReplyCounts, cached per set of threads (one entry for a page's rows, whatever their
 * order); a reply written on one of them refreshes it.
 */
export function cachedMainReplyCounts(
	threads: readonly Thread[],
	scopes: readonly string[]
): Cached<Map<string, number>> {
	const paths = [...new Set(threads.map(pathOf))].sort();
	return cached(
		`qa:answers:${paths.join(',')}`,
		paths,
		() => mainReplyCounts(threads, scopes),
		COUNTS_OPTS
	);
}

/** qaActivity, cached per member and scopes; a write in a scope refreshes it. */
export function cachedQaActivity(
	user: string,
	scopes: readonly string[],
	schemas: readonly string[]
): Cached<{ questions: number; answers: number }> {
	return cached(
		`qa:activity:${user}:${scopes.join(',')}`,
		[...scopes],
		() => qaActivity(user, scopes, schemas),
		COUNTS_OPTS
	);
}
