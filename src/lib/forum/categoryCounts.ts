import { query } from '$lib/dmart/client';
import { parsePostSubpath } from '$lib/model/paths';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { COUNTS_MIN_INTERVAL_MS } from './lists';
import { NOT_DELETED, THREAD_ONLY } from './threads';

/** More category folders than any forum has in one tier. */
const GROUPS_MAX = 1000;

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);

/**
 * The thread count of every category of the scopes (Access.scopes: readable tiers, and categories
 * a custom role reads; deleted threads left out), keyed by the category folder ('/c/<tier>/<cat>',
 * see categoryPath): one aggregation per scope, grouped by subpath. A category without threads
 * has no entry.
 */
export async function threadCounts(scopes: readonly string[]): Promise<Map<string, number>> {
	const pages = await Promise.all(
		scopes.map((subpath) =>
			query({
				type: 'aggregation',
				subpath,
				filter_types: ['content'],
				search: `${THREAD_ONLY} ${NOT_DELETED}`,
				// tsdmart fills in sort_by=created_at when it's missing, and dmart refuses to ORDER an
				// aggregation by a column that isn't grouped.
				sort_by: 'subpath',
				sort_type: 'ascending',
				aggregation_data: {
					group_by: ['subpath'],
					reducers: [{ reducer_name: 'count', alias: 'n' }]
				},
				limit: GROUPS_MAX
			})
		)
	);
	const out = new Map<string, number>();
	for (const { records } of pages) {
		for (const r of records) {
			const a = (r.attributes ?? {}) as Record<string, unknown>;
			if (typeof a.subpath !== 'string') continue;
			const at = parsePostSubpath(a.subpath);
			const n = Number(a.n);
			if (!at || at.thread !== null || !Number.isFinite(n)) continue;
			out.set(slash(a.subpath), n);
		}
	}
	return out;
}

/**
 * threadCounts as the one cache entry every reader of the scopes' thread counts shares (the
 * categories table, Saha's and Jawab's side columns): one key, tags and options, as `cached()`
 * resets an entry's tags and options on every call. Writes and live events refetch it at most
 * once a minute.
 */
export function cachedThreadCounts(scopes: readonly string[]): Cached<Map<string, number>> {
	return cached(`categories:threads:${scopes.join(',')}`, [...scopes], () => threadCounts(scopes), {
		minIntervalMs: COUNTS_MIN_INTERVAL_MS
	});
}
