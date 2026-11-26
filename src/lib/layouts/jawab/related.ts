/*
 * Jawab's "Related questions" (spec §7.3, §7.6): threads that share a significant word with the
 * thread's title, in the reader's scopes, best match first. One query per scope (any of the
 * title's longest words: `(w1 or w2 …)`, threads only, live ones), merged, without the thread
 * itself. Its own query (not search.ts, the search page's module: importing it here split it into
 * a chunk of its own, one more request for Default's search page). The answer counts come from
 * qaCounts (cachedMainReplyCounts), read by the panel.
 */
import { query } from '$lib/dmart/client';
import { COUNTS_MAX_AGE_MS, COUNTS_MIN_INTERVAL_MS } from '$lib/forum/lists';
import { NOT_DELETED, THREAD_ONLY } from '$lib/forum/threads';
import { toThread } from '$lib/model/mappers';
import { repliesSubpath } from '$lib/model/paths';
import type { Thread } from '$lib/model/types';
import { cached, type Cached } from '$lib/state/cache.svelte';

/** How many related questions the panel shows. */
export const RELATED_SHOWN = 4;
/** Threads read per scope (the thread itself is usually among them). */
export const RELATED_PER_SCOPE = 8;
/** How many of the title's words the search looks for. */
export const RELATED_WORDS = 4;
/** The shortest word looked for, in letters. */
const MIN_LETTERS = 3;
/**
 * No order of our own, so dmart returns the best match first. tsdmart fills an empty `sort_by`
 * with `created_at`; dmart reads a blank one as none.
 */
export const BEST_MATCH = ' ';

/** What separates words in a title: spaces and the punctuation that sits next to words. */
const SEPARATORS = /[\s.,;:!?¿¡()[\]{}"'«»“”‘’…،؛؟]+/u;
/** A word of letters only (any script; Arabic diacritics and other marks allowed). */
const LETTERS_ONLY = /^[\p{L}\p{M}]+$/u;
/** dmart's search keywords: never looked for as words. */
const KEYWORDS = new Set(['and', 'or']);

const letters = (w: string) => w.match(/\p{L}/gu)?.length ?? 0;

/**
 * The title's words a related search looks for: up to RELATED_WORDS distinct words (any case) of
 * at least three letters and nothing but letters (a word with a digit or a symbol is left out, so
 * no search syntax gets in), longest first, in title order among equals; lower-cased.
 */
export function relatedWords(title: string): string[] {
	const seen = new Set<string>();
	const words: string[] = [];
	for (const raw of title.split(SEPARATORS)) {
		const w = raw.toLowerCase();
		if (!LETTERS_ONLY.test(w) || letters(w) < MIN_LETTERS || KEYWORDS.has(w) || seen.has(w))
			continue;
		seen.add(w);
		words.push(w);
	}
	// a stable sort keeps the title's order among words of one length
	return words.sort((a, b) => letters(b) - letters(a)).slice(0, RELATED_WORDS);
}

/** The search for threads holding any of `words`: live threads only. */
export function relatedSearch(words: readonly string[]): string {
	return `(${words.join(' or ')}) ${THREAD_ONLY} ${NOT_DELETED}`;
}

/**
 * The related threads out of each scope's best-first list: taken in turns across the scopes,
 * one per thread, without `t`, at most RELATED_SHOWN.
 */
export function pickRelated(perScope: readonly (readonly Thread[])[], t: Thread): Thread[] {
	const self = repliesSubpath(t.ref);
	const lists = perScope.map((p) => p.filter((x) => repliesSubpath(x.ref) !== self));
	const seen = new Set<string>();
	const out: Thread[] = [];
	const longest = Math.max(0, ...lists.map((p) => p.length));
	for (let i = 0; i < longest && out.length < RELATED_SHOWN; i++) {
		for (const list of lists) {
			const x = list[i];
			if (!x || seen.has(repliesSubpath(x.ref))) continue;
			seen.add(repliesSubpath(x.ref));
			out.push(x);
			if (out.length === RELATED_SHOWN) break;
		}
	}
	return out;
}

/** The threads related to `t` over `scopes` (Access.scopes): one query per scope. */
export async function findRelated(t: Thread, scopes: readonly string[]): Promise<Thread[]> {
	const words = relatedWords(t.body.title);
	if (!words.length || !scopes.length) return [];
	const search = relatedSearch(words);
	const pages = await Promise.all(
		scopes.map((subpath) =>
			query({
				subpath,
				filter_types: ['content'],
				search,
				retrieve_json_payload: true,
				sort_by: BEST_MATCH,
				limit: RELATED_PER_SCOPE,
				offset: 0
			})
		)
	);
	return pickRelated(
		pages.map((p) => p.records.map(toThread)),
		t
	);
}

/**
 * findRelated, cached per thread; a write in the scopes refreshes it, at most once a minute.
 * Null (no entry, no query) when the title has no word worth looking for.
 */
export function relatedQuestions(t: Thread, scopes: readonly string[]): Cached<Thread[]> | null {
	if (!relatedWords(t.body.title).length) return null;
	return cached(
		`jawab:related:${t.ref.subpath}/${t.ref.shortname}`,
		[...scopes],
		() => findRelated(t, scopes),
		{ maxAgeMs: COUNTS_MAX_AGE_MS, minIntervalMs: COUNTS_MIN_INTERVAL_MS }
	);
}
