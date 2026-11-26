/*
 * "Similar threads" under the new-thread form's title: while the author types, up to
 * SIMILAR_SHOWN threads the reader can open whose title or text holds the title's words, the
 * chosen category's first, then the rest of the forum. It looks for any of the title's longest
 * words (the same words and search as Jawab's related questions: related.ts), because a typed
 * title rarely shares every word with the thread it repeats; dmart returns the matches unranked,
 * so they are ranked here by how many of the words their title holds. One query for the chosen
 * category and one per scope (Access.scopes), each a short page; no new data.
 */
import { query } from '$lib/dmart/client';
import { relatedSearch, relatedWords } from '$lib/layouts/jawab/related';
import { toThread } from '$lib/model/mappers';
import { categoryPath, repliesSubpath } from '$lib/model/paths';
import type { Category, Thread } from '$lib/model/types';

/** How many similar threads the box shows at most. */
export const SIMILAR_SHOWN = 5;
/** Threads read from the chosen category, and from each scope. */
export const SIMILAR_PER_QUERY = 10;
/** Typing pauses this long before the search runs. */
export const SIMILAR_DELAY_MS = 400;
/** A title is looked up from this many words, or this many characters. */
const MIN_WORDS = 3;
const MIN_CHARS = 12;

/** Whether a title is long enough to look for similar threads: 3 words or 12 characters. */
export function titleWorthSearching(title: string): boolean {
	const t = title.trim();
	if (t.length >= MIN_CHARS) return true;
	return t.split(/\s+/).filter(Boolean).length >= MIN_WORDS;
}

/** The words the search looks for (relatedWords); none when the title is too short. */
export function similarWords(title: string): string[] {
	return titleWorthSearching(title) ? relatedWords(title) : [];
}

/** How many of `words` (lower-cased) the thread's title holds, as whole words or word starts. */
export function titleScore(title: string, words: readonly string[]): number {
	const t = title.toLowerCase();
	return words.filter((w) => t.includes(w)).length;
}

/**
 * The threads to show out of the chosen category's matches and the rest's: each list ranked by
 * titleScore (then newest first), the category's first, one entry per thread, at most
 * SIMILAR_SHOWN.
 */
export function pickSimilar(
	inCategory: readonly Thread[],
	elsewhere: readonly Thread[],
	words: readonly string[]
): Thread[] {
	const rank = (list: readonly Thread[]) =>
		[...list].sort(
			(a, b) =>
				titleScore(b.body.title, words) - titleScore(a.body.title, words) ||
				b.createdAt.getTime() - a.createdAt.getTime()
		);
	const seen = new Set<string>();
	const out: Thread[] = [];
	for (const t of [...rank(inCategory), ...rank(elsewhere)]) {
		const key = repliesSubpath(t.ref);
		if (seen.has(key) || t.body.deleted) continue;
		seen.add(key);
		out.push(t);
		if (out.length === SIMILAR_SHOWN) break;
	}
	return out;
}

/**
 * The threads similar to `title`: the chosen category's (when one is chosen) and every scope's,
 * read at once. Empty when the title is too short or has no word worth looking for.
 */
export async function findSimilar(
	title: string,
	o: { category?: Pick<Category, 'key' | 'tier'> | null; scopes: readonly string[] }
): Promise<Thread[]> {
	const words = similarWords(title);
	if (!words.length || (!o.category && !o.scopes.length)) return [];
	const search = relatedSearch(words);
	const page = (subpath: string, exact: boolean) =>
		query({
			subpath,
			...(exact ? { exact_subpath: true } : {}),
			filter_types: ['content'],
			search,
			retrieve_json_payload: true,
			sort_by: 'created_at',
			sort_type: 'descending',
			limit: SIMILAR_PER_QUERY,
			offset: 0
		}).then((p) => p.records.map(toThread));
	const [mine, ...rest] = await Promise.all([
		o.category ? page(categoryPath(o.category.tier, o.category.key), true) : Promise.resolve([]),
		...o.scopes.map((s) => page(s, false))
	]);
	return pickSimilar(mine, rest.flat(), words);
}
