// Duplicate questions (round 3, model/duplicates.ts): marking a thread a duplicate of another, and
// "Not a duplicate", by anyone who moderates its category; the picker's search for the original;
// and whether the forum has them yet.
// A mark is one staff write of the full stored body (as pin and lock: re-read just before, `force`
// for a member's dmart lock), carrying the original, the lock and whether the mark made it. The
// author is told (a `duplicate` alert) and the moderation log gets an entry; both best effort.
import { DmartError, getEntry, query, update } from '$lib/dmart/client';
import { relatedSearch, relatedWords, BEST_MATCH } from '$lib/layouts/jawab/related';
import { logAction } from '$lib/forum/modlog';
import { notifyDuplicate } from '$lib/forum/notifications';
import {
	duplicateOf,
	markChanges,
	markOf,
	mayPointTo,
	pickOriginals,
	threadLinkOf,
	unmarkChanges
} from '$lib/model/duplicates';
import { toThread } from '$lib/model/mappers';
import { threadSchemaName } from '$lib/model/names';
import { DUPLICATES_READY, SUB, parsePostSubpath } from '$lib/model/paths';
import { TIER_KEYS } from '$lib/model/tiers';
import type { Category, Thread, TierKey } from '$lib/model/types';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { getThread } from './threads';
import { memberTagsState, type MemberTagsState } from './upgrade';

/* ------------------------------------------------------------------ readiness */

/**
 * Whether "Update forum" has brought duplicate questions (the grants refusing members the mark,
 * the thread schemas' keys, the `duplicate` alert, the log's actions): one read of the marker its
 * `duplicates` step writes last.
 */
export async function probeDuplicates(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, DUPLICATES_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeDuplicates through the shared cache (tagged with /settings, where the marker is written). */
export function cachedDuplicatesState(): Cached<MemberTagsState> {
	return cached('duplicates:state', [SUB.settings], probeDuplicates, { maxAgeMs: 10 * 60_000 });
}

/**
 * What decides whether the duplicate marks of `threads` show (their banner, their lists' chip):
 * the forum's marker (cachedDuplicatesState), and marks show while it reads 'ready'. Before
 * "Update forum" brought duplicate questions no grant refused the keys, so a member could have
 * written one on their own thread; the update's `duplicates` step clears those before it writes
 * the marker. Null (no read) when none of the threads carries a mark: a page without marks costs
 * no read, a visitor's neither. Hold it in a `$derived` of its own and read its `data` in another:
 * a derived doesn't track a state made while it runs (the cache's entry, the first time).
 */
export function duplicatesStateFor(
	threads: readonly Pick<Thread, 'body'>[]
): Cached<MemberTagsState> | null {
	return threads.some((t) => !!t.body.duplicate_of) ? cachedDuplicatesState() : null;
}

/* ------------------------------------------------------------------ writes */

type Stored = Record<string, unknown>;
type StoredEntry = { is_active?: boolean; payload?: { schema_shortname?: string; body?: unknown } };

/**
 * Writes `change(stored body)` over the thread's stored body: a staff `update` of the full body
 * read just before (stored nulls left out: dmart's update drops a key sent as null, which is how a
 * change removes one), `force` to break a member's dmart lock. Resolves with the body as it was.
 */
async function writeThread(t: Thread, change: (stored: Stored) => Stored): Promise<Stored> {
	const e = (await getEntry('content', t.ref.subpath, t.ref.shortname)) as StoredEntry | null;
	if (!e) throw new DmartError(`thread ${t.shortname} not found`, 404, 'not_found', 404);
	const stored =
		e.payload?.body && typeof e.payload.body === 'object' ? (e.payload.body as Stored) : {};
	const kept = Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== null));
	await update(
		'content',
		t.ref.subpath,
		t.ref.shortname,
		{
			is_active: e.is_active !== false,
			payload: {
				content_type: 'json',
				schema_shortname: e.payload?.schema_shortname ?? threadSchemaName(t.postType),
				body: { fields: {}, ...kept, ...change(stored) }
			}
		},
		{ force: true }
	);
	invalidate(t.ref.subpath);
	return stored;
}

/**
 * Marks `t` a duplicate of `original`, which must be another live thread that everyone who reads
 * `t` reads too (mayPointTo; the picker offers only those). Locks it when it isn't (and remembers
 * that the mark did), tells its author and logs it.
 */
export async function markDuplicate(t: Thread, original: Thread): Promise<void> {
	if (original.category === t.category && original.shortname === t.shortname)
		throw new DmartError('a thread cannot be a duplicate of itself', 400, 'self', null);
	if (!mayPointTo({ category: t.category, tier: t.tier }, original))
		throw new DmartError(
			`${original.category} is less open than ${t.category}`,
			400,
			'wider',
			null
		);
	const of = markOf(original);
	await writeThread(t, (stored) => markChanges(stored, of));
	await notifyDuplicate(t, original.ref);
	await logAction({
		action: 'duplicate',
		member: t.owner,
		target: t.ref,
		title: t.body.title,
		category: t.category,
		detail: { of }
	});
}

/** "Not a duplicate": takes the mark off `t`, unlocking it only when the mark locked it; logs it. */
export async function unmarkDuplicate(t: Thread): Promise<void> {
	const stored = await writeThread(t, unmarkChanges);
	const was = duplicateOf(stored.duplicate_of);
	await logAction({
		action: 'not_duplicate',
		member: t.owner,
		target: t.ref,
		title: t.body.title,
		category: t.category,
		detail: was ? { of: was } : {}
	});
}

/* ------------------------------------------------------------------ after a move */

/** The duplicates of a moved thread its move looks after, at most. */
export const MARKS_PER_MOVE = 100;

/** A category's access level, from its entry (null: gone or unreadable). */
async function tierOf(category: string): Promise<TierKey | null> {
	const e = (await getEntry('content', SUB.categories, category).catch(() => null)) as {
		payload?: { body?: { tier?: unknown } };
	} | null;
	const tier = e?.payload?.body?.tier;
	return typeof tier === 'string' && (TIER_KEYS as readonly string[]).includes(tier)
		? (tier as TierKey)
		: null;
}

/**
 * Keeps the duplicate marks a move touches true (moveThread calls it once the thread `moved`
 * stands in its new category; `from` is the category it left):
 * - its own mark stays while everyone who reads it where it is now reads the original too
 *   (mayPointTo); otherwise it is taken off, unlocking the thread when the mark locked it;
 * - the duplicates pointing at it (one query by its old category and shortname in each of
 *   `scopes`, the mover's readable scopes: session.access.scopes; MARKS_PER_MOVE at most) point at
 *   its new category while it may still be their original, and lose the mark (and the lock it
 *   made) when it may not: its title would reach readers who can't read it, and the link would
 *   lead nowhere.
 * Best effort, after the move: a write the mover may not make (a category they don't moderate)
 * is left as it is and never fails the move.
 */
export async function settleMarksAfterMove(
	moved: Thread,
	from: string,
	scopes: readonly string[]
): Promise<void> {
	const of = moved.body.duplicate_of;
	if (of && !moved.body.deleted) {
		const tier = await tierOf(of.category);
		const ok =
			tier !== null &&
			mayPointTo({ category: moved.category, tier: moved.tier }, { category: of.category, tier });
		if (!ok) await writeThread(moved, unmarkChanges).catch(() => {});
	}
	const pages = await Promise.all(
		scopes.map((subpath) =>
			query({
				type: 'search',
				subpath,
				filter_types: ['content'],
				search:
					`@payload.body.duplicate_of.category:${from} ` +
					`@payload.body.duplicate_of.shortname:${moved.shortname}`,
				retrieve_json_payload: true,
				limit: MARKS_PER_MOVE
			}).then(
				(p) => p.records,
				() => []
			)
		)
	);
	const seen = new Set<string>();
	const records = pages
		.flat()
		.filter((r) => {
			const at = `${r.subpath}/${r.shortname}`;
			if (seen.has(at)) return false;
			seen.add(at);
			return true;
		})
		.slice(0, MARKS_PER_MOVE);
	for (const r of records) {
		const at = parsePostSubpath(r.subpath);
		if (!at || at.thread !== null) continue;
		const dup = toThread(r);
		const was = duplicateOf(dup.body.duplicate_of);
		if (!was || was.category !== from || was.shortname !== moved.shortname) continue;
		const still = mayPointTo({ category: at.category, tier: at.tier }, moved);
		await writeThread(dup, (stored) => {
			const mark = duplicateOf(stored.duplicate_of);
			return still && mark
				? { duplicate_of: { ...mark, category: moved.category } }
				: unmarkChanges(stored);
		}).catch(() => {});
	}
}

/* ------------------------------------------------------------------ the picker */

/** Threads read per scope by the picker's search. */
export const PICKER_PER_SCOPE = 10;

/**
 * The threads the picker offers for `text`: the thread a pasted link names, else the threads
 * whose title or text holds the words of `text` (relatedWords: the longest four), one query per
 * scope (Access.scopes; never `/c`, which reads nothing below its grants), best match first. Never
 * `dup` itself, a deleted thread, a duplicate, or one in a category less open than `dup`'s
 * (pickOriginals, mayPointTo). `category(key)`: the forum's category of that key, if any.
 */
export async function findOriginals(
	text: string,
	dup: Thread,
	o: { scopes: readonly string[]; category: (key: string) => Category | undefined }
): Promise<Thread[]> {
	const allowed = (t: Thread) => {
		const c = o.category(t.category);
		return !!c && mayPointTo({ category: dup.category, tier: dup.tier }, { ...t, tier: c.tier });
	};
	const link = threadLinkOf(text);
	if (link) {
		const c = o.category(link.category);
		const t = c ? await getThread(c, link.shortname).catch(() => null) : null;
		return t ? pickOriginals([t], dup, [], allowed) : [];
	}
	const words = relatedWords(text);
	if (!words.length || !o.scopes.length) return [];
	const search = relatedSearch(words);
	const pages = await Promise.all(
		o.scopes.map((subpath) =>
			query({
				subpath,
				filter_types: ['content'],
				search,
				retrieve_json_payload: true,
				sort_by: BEST_MATCH,
				limit: PICKER_PER_SCOPE,
				offset: 0
			}).then(
				(p) => p.records.map(toThread),
				// one scope that fails leaves the others' hits
				() => [] as Thread[]
			)
		)
	);
	return pickOriginals(pages.flat(), dup, words, allowed);
}
