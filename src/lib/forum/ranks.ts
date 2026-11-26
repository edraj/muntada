/*
 * Earned ranks' reads (model/ranks.ts has the rules). A member's points come from their post
 * count (postCounts, the same per-author aggregation Classic's author cards and /members read)
 * and their accepted answers: one search per scope for every author a page shows, their live
 * replies that a live question in that scope names as its accepted answer (an inner join on
 * `accepted_reply`). Both are held per user (countCache); a page primes them for its authors at
 * once, and only while ranks are switched on. Only the admin's card reads the marker "Update
 * forum" writes; readers need none: ranks are off until the admin saves them.
 */
import { getEntry, query, type ResponseRecord } from '$lib/dmart/client';
import { isShortname, RANKS_READY, SUB } from '$lib/model/paths';
import { pointsOf } from '$lib/model/ranks';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { countCache } from './countCache';
import {
	cachedPostCount,
	countsFor,
	forgetPostCounts,
	primePostCounts,
	shouldForget
} from './postCounts';
import { NOT_DELETED } from './threads';
import { memberTagsState, type MemberTagsState } from './upgrade';

/** Authors per search: more than a page of posts shows. */
const USERS_CHUNK = 100;
/** Accepted answers read per search page (each a reply with its question attached). */
export const ACCEPTED_PAGE = 200;
/**
 * Pages read per scope and chunk of authors at most: past ACCEPTED_PAGE × ACCEPTED_MAX_PAGES
 * (2000) accepted answers among one page's authors in one scope, the rest are left out, so the
 * counts are lower bounds.
 */
export const ACCEPTED_MAX_PAGES = 10;

/** A question with an accepted answer (qaCounts' SOLVED). */
const SOLVED = '-@payload.body.accepted_reply:null';
/** The alias the question lands under on each reply. */
const ALIAS = 'question';

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);
type Attrs = Record<string, unknown>;
const attrsOf = (r: { attributes?: unknown }) => (r.attributes ?? {}) as Attrs;

/**
 * The owner of an accepted answer that counts: a reply whose joined question sits right above it
 * (the join matches on the reply's name alone) and was asked by someone else (accepting your own
 * answer earns nothing). Null for anything else, a reply the join left bare included.
 */
export function acceptedOwner(r: ResponseRecord): string | null {
	const a = attrsOf(r);
	const owner = a.owner_shortname;
	if (typeof owner !== 'string') return null;
	const joined = (a.join as Attrs | undefined)?.[ALIAS];
	const questions = Array.isArray(joined) ? (joined as ResponseRecord[]) : [];
	const at = slash(r.subpath ?? '');
	const ok = questions.some((q) => {
		const qOwner = attrsOf(q).owner_shortname;
		return (
			`${slash(q.subpath ?? '')}/${q.shortname}` === at &&
			typeof qOwner === 'string' &&
			qOwner !== owner
		);
	});
	return ok ? owner : null;
}

/** The accepted answers of `chunk` in one scope, added to `out` (per user). */
async function acceptedIn(
	subpath: string,
	chunk: readonly string[],
	schemas: readonly string[],
	out: Map<string, number>
): Promise<void> {
	for (let page = 0; page < ACCEPTED_MAX_PAGES; page++) {
		const { records } = await query({
			type: 'search',
			subpath,
			filter_types: ['content'],
			filter_schema_names: ['reply'],
			search: `@owner_shortname:${chunk.join('|')} ${NOT_DELETED}`,
			// a near-unique column, so the pages neither skip nor repeat a reply
			sort_by: 'created_at',
			sort_type: 'ascending',
			limit: ACCEPTED_PAGE,
			offset: page * ACCEPTED_PAGE,
			retrieve_total: false,
			join: [
				{
					join_on: 'shortname:payload.body.accepted_reply',
					alias: ALIAS,
					type: 'inner',
					query: {
						type: 'search',
						subpath,
						filter_types: ['content'],
						filter_schema_names: [...schemas],
						search: `${SOLVED} ${NOT_DELETED}`,
						// one question names a reply; a few more only if names repeat across threads
						limit: 5
					}
				}
			]
		});
		for (const r of records) {
			const owner = acceptedOwner(r);
			const had = owner === null ? undefined : out.get(owner);
			if (had !== undefined) out.set(owner as string, had + 1);
		}
		if (records.length < ACCEPTED_PAGE) break;
	}
}

/**
 * How many accepted answers each of `users` has in `scopes` (Access.scopes): their live replies
 * that a live question of the Q&A post types `schemas` (qaSchemas) in the same scope accepted,
 * the question asked by someone else. One search per scope (per USERS_CHUNK users, and per
 * ACCEPTED_PAGE answers). Every user asked about is in the answer, 0 when they have none; a name
 * that isn't a username is left out (it never reaches the search); no Q&A type, no query.
 */
export async function acceptedCounts(
	users: readonly string[],
	scopes: readonly string[],
	schemas: readonly string[]
): Promise<Map<string, number>> {
	const asked = [...new Set(users)].filter(isShortname);
	const out = new Map(asked.map((u) => [u, 0]));
	const qa = schemas.filter(isShortname);
	if (!asked.length || !qa.length) return out;
	const chunks: string[][] = [];
	for (let i = 0; i < asked.length; i += USERS_CHUNK) chunks.push(asked.slice(i, i + USERS_CHUNK));
	await Promise.all(
		scopes.flatMap((subpath) => chunks.map((chunk) => acceptedIn(subpath, chunk, qa, out)))
	);
	return out;
}

/**
 * The accepted answers read so far. A failed read holds 0 meanwhile for its users with none read
 * before (their rank then comes from their posts alone; a count read earlier stays) and is asked
 * again by the next prime.
 */
const accepted = countCache('count the accepted answers', (due) => new Map(due.map((u) => [u, 0])));

/** Who the held counts were read for (countsFor); null: none yet. */
let rankedFor: string | null = null;

/**
 * Reads the points of the listed users that aren't held for this reader (`viewer`, null for a
 * visitor), their scopes and Q&A types: their post counts (primePostCounts) and their accepted
 * answers, one batch each. A page calls it with the authors it shows, only while ranks are on.
 * Counts read for another person or other scopes are dropped first, so a member's never show to
 * the visitor they become on signing out.
 */
export function primeRanks(
	users: string[],
	scopes: readonly string[],
	schemas: readonly string[],
	viewer: string | null
): void {
	if (!scopes.length) return; // the settings aren't in: no scopes yet
	const who = countsFor(viewer, scopes);
	if (shouldForget(rankedFor, who)) {
		forgetPostCounts();
		accepted.forget();
	}
	rankedFor = who;
	if (!users.length) return;
	primePostCounts(users, scopes);
	const key = `${scopes.join('|')}#${schemas.join('|')}`;
	accepted.prime(users, key, (due) => acceptedCounts(due, scopes, schemas));
}

/** The user's points once both their counts are in (primeRanks), else undefined. */
export function cachedPoints(user: string): number | undefined {
	const posts = cachedPostCount(user);
	const answers = accepted.get(user);
	return posts === undefined || answers === undefined ? undefined : pointsOf(posts, answers);
}

/** Drops every held accepted-answer count (tests; primeRanks forgets on its own). */
export function forgetAcceptedCounts(): void {
	accepted.forget();
	rankedFor = null;
}

/** Whether the forum is ready for ranks: their marker is there ("Update forum"). */
export async function probeRanks(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, RANKS_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeRanks through the shared cache (the settings folder holds the marker). */
export function cachedRanksState(): Cached<MemberTagsState> {
	return cached('admin:ranks-state', [SUB.settings], probeRanks);
}
