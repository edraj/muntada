// Reads of the public tag lists (member tags spec, "Data"): `/badges/<user>` holds the tag keys
// a person shows, written only by the admin bookkeeping. Everyone who can read the forum may
// read them; a person without an entry shows no tags.
import { query, type ResponseRecord } from '$lib/dmart/client';
import { NAMES_CHUNK } from '$lib/dmart/limits';
import { SUB } from '$lib/model/paths';
import { cached, isCached, needsFetch, refetchNow, type Cached } from '$lib/state/cache.svelte';

/** The tag keys of a `/badges` record (strings only; anything malformed is no tags). */
export function badgeTagsOf(r: ResponseRecord): string[] {
	const tags = (r.attributes as { payload?: { body?: { tags?: unknown } } } | undefined)?.payload
		?.body?.tags;
	return Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : [];
}

/**
 * The `/badges` entries of `users` that exist, by user: one query per 500 names. Admin code
 * needs to tell "no entry" from "an empty list"; everyone else uses fetchBadges.
 */
export async function badgeEntries(users: string[]): Promise<Map<string, string[]>> {
	const names = [...new Set(users.filter((u) => typeof u === 'string' && u !== ''))];
	const out = new Map<string, string[]>();
	for (let i = 0; i < names.length; i += NAMES_CHUNK) {
		const chunk = names.slice(i, i + NAMES_CHUNK);
		const { records } = await query({
			subpath: SUB.badges,
			exact_subpath: true,
			filter_types: ['content'],
			filter_shortnames: chunk,
			retrieve_json_payload: true,
			limit: chunk.length
		});
		for (const r of records) if (chunk.includes(r.shortname)) out.set(r.shortname, badgeTagsOf(r));
	}
	return out;
}

/** Every listed user's stored tag keys; a user without an entry maps to []. */
export async function fetchBadges(users: string[]): Promise<Map<string, string[]>> {
	const found = await badgeEntries(users);
	const out = new Map<string, string[]>();
	for (const u of users) if (u && !out.has(u)) out.set(u, found.get(u) ?? []);
	return out;
}

const cacheKey = (user: string) => `badges:${user}`;

/**
 * How long a person's tags stay fresh: they change only through the admin pages, whose writes
 * invalidate `/badges` in that tab and in the forum's other open tabs (invalidateEveryTab).
 * Past this, a page that primes its authors refreshes them with one batched query, not one each.
 * Another browser or device still waits up to this long.
 */
export const BADGES_MAX_AGE_MS = 10 * 60_000;

/** Results of a primeBadges batch, each served to its user's next cache fetch only. */
const primed = new Map<string, Promise<string[]>>();

async function load(user: string): Promise<string[]> {
	const p = primed.get(user);
	if (p) {
		primed.delete(user);
		return p;
	}
	return (await fetchBadges([user])).get(user) ?? [];
}

/** One user's tag keys through the shared cache (key `badges:<user>`, tag `/badges`). */
export function cachedBadges(user: string): Cached<string[]> {
	return cached(cacheKey(user), [SUB.badges], () => load(user), { maxAgeMs: BADGES_MAX_AGE_MS });
}

const noop = () => undefined;

/**
 * Reads, with one batched query, every listed user whose entry is missing or due a refetch (past
 * its max age, invalidated, failed a while ago), and hands each its answer: a new entry takes it
 * as its first fetch, an existing one refetches now and takes it (a refetch the refocus had
 * scheduled for it is dropped). A thread page calls this for the authors of its posts, on load,
 * when more posts come in, and when the window regains focus, so each costs one query at most.
 * Never rejects: a failed batch leaves the error on those entries, which retry on their own.
 */
export async function primeBadges(users: string[]): Promise<void> {
	const due = [...new Set(users.filter((u) => u !== ''))].filter(
		(u) => !primed.has(u) && needsFetch(cacheKey(u))
	);
	if (!due.length) return;
	const batch = fetchBadges(due);
	const mine = new Map<string, Promise<string[]>>();
	for (const u of due) {
		const p = batch.then((m) => m.get(u) ?? []);
		p.catch(noop); // awaited by the entry's fetch; an answer no fetch took must not be unhandled
		mine.set(u, p);
		primed.set(u, p);
	}
	for (const u of due) {
		const known = isCached(cacheKey(u));
		cachedBadges(u); // a new entry starts its first fetch here
		if (known) refetchNow(cacheKey(u));
	}
	await batch.then(noop, noop);
	// An answer no fetch took (its entry was dropped meanwhile) must not serve a later fetch.
	for (const [u, p] of mine) if (primed.get(u) === p) primed.delete(u);
}
