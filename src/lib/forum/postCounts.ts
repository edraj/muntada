import { SvelteMap } from 'svelte/reactivity';
import { query } from '$lib/dmart/client';
import { isShortname } from '$lib/model/paths';
import { PROFILE_MEMO_MAX, PROFILE_TTL_MS } from './profiles';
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

interface Slot {
	/** When the count was asked for (Date.now()); past PROFILE_TTL_MS it is read again. */
	at: number;
	/** The scopes it was counted in. */
	scopes: string;
}

/** Per user, oldest first (a new read moves the user last). */
const slots = new Map<string, Slot>();
/** The counts read so far, reactive: a card shows its author's as soon as it arrives. */
const counts = new SvelteMap<string, number>();

const scopesKey = (scopes: readonly string[]) => scopes.join('|');

function fresh(user: string, scopes: string): boolean {
	const s = slots.get(user);
	return !!s && s.scopes === scopes && Date.now() - s.at < PROFILE_TTL_MS;
}

function remember(user: string, slot: Slot): void {
	slots.delete(user);
	slots.set(user, slot);
	while (slots.size > PROFILE_MEMO_MAX) {
		const oldest = slots.keys().next().value as string;
		slots.delete(oldest);
		counts.delete(oldest);
	}
}

/**
 * Reads the post counts of the listed users that aren't held for these scopes (or have expired),
 * all at once (postCounts): a page calls it with the authors it is about to show. The counts it
 * held stay readable until the new ones arrive. Never rejects: a failure is logged, and the next
 * call asks again.
 */
export function primePostCounts(users: string[], scopes: readonly string[]): void {
	const key = scopesKey(scopes);
	const due = [...new Set(users)].filter((u) => isShortname(u) && !fresh(u, key));
	if (!due.length) return;
	const slot: Slot = { at: Date.now(), scopes: key };
	for (const u of due) remember(u, slot);
	void postCounts(due, scopes).then(
		(m) => {
			for (const [u, n] of m) if (slots.get(u) === slot) counts.set(u, n);
		},
		(e) => {
			console.warn('montada: could not count the posts', e);
			for (const u of due) if (slots.get(u) === slot) slots.delete(u);
		}
	);
}

/** The user's post count as last read by primePostCounts, or undefined (not read yet). */
export function cachedPostCount(user: string): number | undefined {
	return counts.get(user);
}

/** Drops every held count, so the next primePostCounts reads them all again. */
export function forgetPostCounts(): void {
	slots.clear();
	counts.clear();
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
