import { query } from '$lib/dmart/client';
import { isShortname } from '$lib/model/paths';
import { countCache } from './countCache';
import { NOT_DELETED, THREAD_ONLY } from './threads';

/*
 * Posts per author (Classic's author cards, spec §6.6): their live threads plus live replies in
 * the reader's scopes, one aggregation per scope grouped by owner, for every author a page
 * shows at once. Held per user like the profiles they sit beside.
 */

/** Authors per query: more than a page of posts shows. */
const USERS_CHUNK = 100;

/** A post: a thread or a reply, not deleted. */
export const LIVE_POST = `(${THREAD_ONLY} or @payload.schema_shortname:reply) ${NOT_DELETED}`;

/**
 * How many live threads and replies each of `users` has in `scopes` (Access.scopes), by user:
 * one aggregation per scope (per USERS_CHUNK users). Every user asked about is in the answer, 0
 * when they have none; a name that isn't a username is left out (it never reaches the search).
 */
export async function postCounts(
	users: readonly string[],
	scopes: readonly string[]
): Promise<Map<string, number>> {
	const asked = [...new Set(users)].filter(isShortname);
	const out = new Map(asked.map((u) => [u, 0]));
	const chunks: string[][] = [];
	for (let i = 0; i < asked.length; i += USERS_CHUNK) chunks.push(asked.slice(i, i + USERS_CHUNK));
	const pages = await Promise.all(
		scopes.flatMap((subpath) =>
			chunks.map((chunk) =>
				query({
					type: 'aggregation',
					subpath,
					filter_types: ['content'],
					search: `@owner_shortname:${chunk.join('|')} ${LIVE_POST}`,
					aggregation_data: {
						group_by: ['owner_shortname'],
						reducers: [{ reducer_name: 'count', alias: 'n' }]
					},
					limit: chunk.length
				})
			)
		)
	);
	for (const { records } of pages) {
		for (const r of records) {
			const a = (r.attributes ?? {}) as Record<string, unknown>;
			const n = Number(a.n);
			const had = typeof a.owner_shortname === 'string' ? out.get(a.owner_shortname) : undefined;
			if (had !== undefined && Number.isFinite(n)) out.set(a.owner_shortname as string, had + n);
		}
	}
	return out;
}

/** The counts read so far (countCache), reactive: a card shows its author's as soon as it arrives. */
const held = countCache('count the posts');

const scopesKey = (scopes: readonly string[]) => scopes.join('|');

/**
 * Reads the post counts of the listed users that aren't held for these scopes (or have expired),
 * all at once (postCounts): a page calls it with the authors it is about to show. The counts it
 * held stay readable until the new ones arrive. Never rejects: a failure is logged, and the next
 * call asks again.
 */
export function primePostCounts(users: string[], scopes: readonly string[]): void {
	held.prime(users, scopesKey(scopes), (due) => postCounts(due, scopes));
}

/** The user's post count as last read by primePostCounts, or undefined (not read yet). */
export function cachedPostCount(user: string): number | undefined {
	return held.get(user);
}

/** Drops every held count, so the next primePostCounts reads them all again. */
export function forgetPostCounts(): void {
	held.forget();
}

/** Who held counts are read for: the person (null for a visitor) and their scopes. */
export function countsFor(user: string | null, scopes: readonly string[]): string {
	return `${user ?? ''}#${scopesKey(scopes)}`;
}

/**
 * Whether the held counts must be forgotten before reading for `who` (countsFor): they were read
 * for someone else, another person or other scopes (`prev`; null: none read yet). Counts read in
 * a member's scopes must never show to the visitor they become on signing out.
 */
export function shouldForget(prev: string | null, who: string): boolean {
	return prev !== null && prev !== who;
}
