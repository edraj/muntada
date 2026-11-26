import { CATEGORY_KEY } from '$lib/forum/admin/keys';
import { fnv64 } from './followTopics';
import { cleanSearchText, searchWords } from './searchText';
import { isSafeTag } from './tags';
import type { SearchAlert } from './types';

/*
 * Search alerts (round 3): a member saves a search from the search page, and with Montada's
 * follow plugin each new thread it matches alerts them (kind `follow_search`). A saved search is
 * one `follow_record` in the member's own folder, /follows/<member>/<key>, beside their thread,
 * category and tag follows: `kind: 'search'`, the words as typed (`query`), the search's category
 * (its key) and tag when it had them, and since when. The plugin reads every member's (as its
 * bot) and matches new threads itself (plugins/montada/lib/searches.mjs).
 *
 * A member has SEARCH_ALERTS_MAX slots, the shortnames fs_0 … fs_9: a saved search takes the first
 * free one, and the plugin reads those names only, so no member can crowd out the others with
 * more records written straight to dmart. What a search finds (its normalized words in any order,
 * its category and tag: searchAlertMatch) tells saved searches apart, so the same search typed
 * twice, in another case or with other diacritics, is saved once.
 */

/** Searches a member may save (the plugin reads no more of one member's). */
export const SEARCH_ALERTS_MAX = 10;

/** The shortnames a member's saved searches take, one each (plugins/montada/lib/searches.mjs). */
export const SEARCH_ALERT_SLOTS: readonly string[] = Object.freeze(
	Array.from({ length: SEARCH_ALERTS_MAX }, (_, i) => `fs_${i}`)
);
/** A saved search's words, as typed, at most this long (the schema says so too). */
export const SEARCH_QUERY_MAX = 100;

/** What a search alert is made of: the typed words and the search's filters it keeps. */
export interface SearchAlertInput {
	query: string;
	category?: string | null;
	tag?: string | null;
}

/** The typed words as a saved search keeps them: search syntax out, on one line. */
export function alertQuery(text: string): string {
	return cleanSearchText(text).replace(/\s+/g, ' ').trim();
}

/** A filter as kept: the value when its rule allows it, else null. */
const categoryOf = (v: unknown): string | null =>
	typeof v === 'string' && CATEGORY_KEY.test(v) ? v : null;
const tagOf = (v: unknown): string | null => (typeof v === 'string' && isSafeTag(v) ? v : null);

/**
 * Why a search can't be saved, or null when it can: no word to look for (`empty`), or words
 * longer than SEARCH_QUERY_MAX (`long`).
 */
export function alertRefusal(i: SearchAlertInput): 'empty' | 'long' | null {
	const q = alertQuery(i.query);
	if (!searchWords(q).length) return 'empty';
	return q.length > SEARCH_QUERY_MAX ? 'long' : null;
}

/** What a saved search finds, as one string: a hash of its words (any order) and filters. */
export function searchAlertMatch(i: SearchAlertInput): string {
	const words = searchWords(alertQuery(i.query)).sort();
	return fnv64(
		['search', words.join(' '), categoryOf(i.category) ?? '', tagOf(i.tag) ?? ''].join('\u001f')
	);
}

/**
 * The shortname for a member's next saved search: the first slot (SEARCH_ALERT_SLOTS) the names
 * `taken` leave free; null when every slot is taken.
 */
export function searchAlertKey(taken: Iterable<string>): string | null {
	const used = new Set(taken);
	return SEARCH_ALERT_SLOTS.find((k) => !used.has(k)) ?? null;
}

/** The body of a new saved search. */
export function searchAlertBody(i: SearchAlertInput, now = new Date()) {
	const category = categoryOf(i.category);
	const tag = tagOf(i.tag);
	return {
		kind: 'search' as const,
		query: alertQuery(i.query),
		...(category ? { category } : {}),
		...(tag ? { tag } : {}),
		state: 'following' as const,
		since: now.toISOString()
	};
}

/**
 * A stored follow record as a saved search; null for any other follow, or one that breaks the
 * rules (no words, words too long, a filter its rule refuses).
 */
export function toSearchAlert(rec: unknown): SearchAlert | null {
	const r = rec as {
		shortname?: string;
		attributes?: { payload?: { body?: Record<string, unknown> } };
	} | null;
	const b = r?.attributes?.payload?.body;
	if (!r?.shortname || !b || b.kind !== 'search' || b.state !== 'following') return null;
	if (typeof b.query !== 'string') return null;
	const empty = (v: unknown) => v === undefined || v === null || v === '';
	const category = categoryOf(b.category);
	const tag = tagOf(b.tag);
	if ((!empty(b.category) && !category) || (!empty(b.tag) && !tag)) return null;
	if (alertRefusal({ query: b.query })) return null;
	const since = new Date(typeof b.since === 'string' ? b.since : 0);
	return {
		key: r.shortname,
		query: alertQuery(b.query),
		category,
		tag,
		since: Number.isNaN(since.getTime()) ? new Date(0) : since
	};
}

/** The search page that runs a saved search again (`/search?q=…&category=…&tag=…`). */
export function searchAlertPath(a: Pick<SearchAlert, 'query' | 'category' | 'tag'>): string {
	const params: [string, string | null][] = [
		['q', a.query],
		['category', a.category],
		['tag', a.tag]
	];
	const qs = params
		.filter((p): p is [string, string] => !!p[1])
		.map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
		.join('&');
	return `/search?${qs}`;
}
