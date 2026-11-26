// Duplicate questions (round 3, feature 9): anyone who may moderate a thread's category marks it a
// duplicate of another thread. The thread then carries `duplicate_of` (the original's category,
// shortname and title, so readers need no extra read to link it), is locked, and remembers in
// `duplicate_locked` that the mark locked it, so "Not a duplicate" unlocks only a lock the mark
// made. Pure: the stored shape, the body a mark or its removal writes, which threads may be the
// original, and the picker's ranking.
//
// Enforced by dmart's grants (permissions.ts): every member grant that writes threads (its creates,
// its own updates, the queue's and the scheduled folders) refuses both keys, as it refuses `pinned`
// and `locked`, and the wiki editors' grant refuses every thread key but the text (wiki.ts derives
// it from buildThreadSchema, which holds these). Staff (mod_all, admin_space) and custom roles with
// Moderate (their `mod` grant) write them.
import { CATEGORY_KEY } from '$lib/forum/admin/keys';
import { isShortname, repliesSubpath } from './paths';
import { TIERS } from './tiers';
import type { Thread, TierKey } from './types';

/** Where a duplicate points: the original thread, as its link needs it, and its title then. */
export interface DuplicateOf {
	category: string;
	shortname: string;
	title: string;
}

/** The original's title is kept to this many characters (it is only the link's text). */
export const DUPLICATE_TITLE_MAX = 300;

/**
 * The thread schema's keys (buildThreadSchema), nullable: a staff write sends null to remove one
 * (dmart's update drops a key sent as null). "Update forum" adds them to an older forum's thread
 * schemas (its `duplicates` step).
 */
export const duplicateSchemaProps = {
	duplicate_of: {
		type: ['object', 'null'],
		properties: {
			category: { type: 'string', pattern: CATEGORY_KEY.source },
			shortname: { type: 'string', minLength: 1, maxLength: 64 },
			title: { type: 'string', maxLength: DUPLICATE_TITLE_MAX }
		},
		required: ['category', 'shortname', 'title'],
		additionalProperties: false
	},
	duplicate_locked: { type: ['boolean', 'null'] }
};

/** The fields no member grant may send (permissions.ts, customRoles.ts), whatever their value. */
export const DUPLICATE_FIELDS: readonly string[] = [
	'payload.body.duplicate_of',
	'payload.body.duplicate_locked'
];

/**
 * A stored `duplicate_of` as the app reads it: a category key, a shortname and a string title;
 * anything else (a body written around the app) is no mark.
 */
export function duplicateOf(v: unknown): DuplicateOf | null {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
	const o = v as Record<string, unknown>;
	if (typeof o.category !== 'string' || !CATEGORY_KEY.test(o.category)) return null;
	if (typeof o.shortname !== 'string' || !isShortname(o.shortname)) return null;
	const title = typeof o.title === 'string' ? o.title.slice(0, DUPLICATE_TITLE_MAX) : '';
	return { category: o.category, shortname: o.shortname, title };
}

/** What a mark stores of the original thread. */
export function markOf(original: Pick<Thread, 'category' | 'shortname' | 'body'>): DuplicateOf {
	return {
		category: original.category,
		shortname: original.shortname,
		title: original.body.title.slice(0, DUPLICATE_TITLE_MAX)
	};
}

type Stored = Record<string, unknown>;

/**
 * The keys a mark writes on the stored thread body `stored`: the original, and the lock. A thread
 * that isn't locked is locked by the mark (`duplicate_locked: true`); one already locked keeps its
 * lock as it is (a lock staff made stays theirs, a re-mark keeps the mark's own).
 */
export function markChanges(stored: Stored, of: DuplicateOf): Stored {
	const ownLock = stored.locked !== true || stored.duplicate_locked === true;
	return {
		duplicate_of: { ...of },
		locked: true,
		duplicate_locked: ownLock ? true : null
	};
}

/**
 * The keys "Not a duplicate" writes: the mark goes (null removes a key), and the thread is unlocked
 * only when the mark locked it.
 */
export function unmarkChanges(stored: Stored): Stored {
	return {
		duplicate_of: null,
		duplicate_locked: null,
		...(stored.duplicate_locked === true ? { locked: false } : {})
	};
}

const READ_RANK = { public: 0, members: 1, staff: 2, roles: 3 } as const;

/**
 * Whether a thread in category `original` (at tier `originalTier`) may be the original of a
 * duplicate in category `dup` (at `dupTier`): everyone who reads the duplicate must read the
 * original too, since its title shows in the duplicate's banner and its link must lead somewhere.
 * The same category, or a tier at least as open; a private category only within itself (each is
 * read through its own roles).
 */
export function mayPointTo(
	dup: { category: string; tier: TierKey },
	original: { category: string; tier: TierKey }
): boolean {
	if (dup.category === original.category) return true;
	if (dup.tier === 'priv' || original.tier === 'priv') return false;
	return READ_RANK[TIERS[original.tier].read] <= READ_RANK[TIERS[dup.tier].read];
}

/** How many threads the picker offers at most. */
export const PICKER_SHOWN = 8;

/** How many of `words` (lower-cased) the title holds. */
function score(title: string, words: readonly string[]): number {
	const t = title.toLowerCase();
	return words.filter((w) => t.includes(w)).length;
}

/**
 * The threads the picker offers out of the search's hits: one entry per thread, never `dup`
 * itself, a deleted thread or one already marked a duplicate (point at its original instead),
 * only those `allowed` (mayPointTo, a category the forum has); ranked by how many of `words` their
 * title holds, then newest first; at most PICKER_SHOWN.
 */
export function pickOriginals(
	hits: readonly Thread[],
	dup: Pick<Thread, 'ref'>,
	words: readonly string[],
	allowed: (t: Thread) => boolean
): Thread[] {
	const self = repliesSubpath(dup.ref);
	const seen = new Set<string>([self]);
	const out: Thread[] = [];
	const ranked = [...hits].sort(
		(a, b) =>
			score(b.body.title, words) - score(a.body.title, words) ||
			b.createdAt.getTime() - a.createdAt.getTime()
	);
	for (const t of ranked) {
		const key = repliesSubpath(t.ref);
		if (seen.has(key) || t.body.deleted || t.body.duplicate_of || !allowed(t)) continue;
		seen.add(key);
		out.push(t);
		if (out.length === PICKER_SHOWN) break;
	}
	return out;
}

/**
 * The thread a pasted link names (`…/t/<category>/<shortname>`, the forum's own thread URLs, with
 * or without the site and base path), or null.
 */
export function threadLinkOf(text: string): { category: string; shortname: string } | null {
	const m = /\/t\/([^/?#\s]+)\/([^/?#\s]+)/.exec(text.trim());
	if (!m) return null;
	let category: string;
	let shortname: string;
	try {
		category = decodeURIComponent(m[1]);
		shortname = decodeURIComponent(m[2]);
	} catch {
		return null;
	}
	return CATEGORY_KEY.test(category) && isShortname(shortname) ? { category, shortname } : null;
}
