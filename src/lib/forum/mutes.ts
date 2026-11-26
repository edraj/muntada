import { DmartError, create, getEntry, patch } from '$lib/dmart/client';
import { MUTES, categoryPath, isShortname, parsePostSubpath, prefsPath } from '$lib/model/paths';
import { TIER_KEYS } from '$lib/model/tiers';
import type { Category, ForumNotification, MuteList, Thread, TierKey } from '$lib/model/types';
import { invalidateEveryTab } from '$lib/state/cache.svelte';
import { needsForumUpdate } from './upgrade';

/*
 * Mutes (quick wins §3): one `mute_list` content entry per member, `/prefs/<member>/mutes`,
 * holding the members they ignore (shortnames) and the categories they mute (keys). The folder
 * is private to its member (member_prefs; no staff grant reaches `/prefs`). On a forum not
 * updated since, dmart answers the read with nothing (or a refusal, read as nothing) and refuses
 * the write (needsForumUpdate).
 *
 * What they do (the lists apply them, the thread page and the bell read them):
 * - an ignored member's threads leave Latest, Top and the category pages; their replies fold on
 *   the thread page; their alerts leave the bell, except moderation alerts;
 * - a muted category leaves Latest and Top (its own page still lists it); its alerts leave the
 *   bell, except moderation alerts.
 * Search and Following are never filtered.
 */

const SCHEMA = 'mute_list';
/**
 * At most this many names of each kind go into one search string; the lists drop anything past
 * them on the client too (a page may then come out shorter).
 */
export const SEARCH_MAX = 100;

export const NO_MUTES: MuteList = Object.freeze({
	members: Object.freeze([]) as unknown as string[],
	categories: Object.freeze([]) as unknown as string[]
});

/** Distinct non-empty strings, in their stored order (anything else is dropped). */
function names(v: unknown): string[] {
	return Array.isArray(v)
		? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.trim() !== ''))]
		: [];
}

/** The stored body as a mute list (a missing or malformed list is empty). */
export function toMuteList(body: unknown): MuteList {
	const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
	return { members: names(b.members), categories: names(b.categories) };
}

export function isMuteEmpty(m: MuteList): boolean {
	return !m.members.length && !m.categories.length;
}

const toggled = (xs: readonly string[], x: string, on: boolean): string[] =>
	on ? (xs.includes(x) ? [...xs] : [...xs, x]) : xs.filter((y) => y !== x);

/** `m` with `user` ignored (on) or no longer ignored. */
export function setIgnored(m: MuteList, user: string, on: boolean): MuteList {
	return { members: toggled(m.members, user, on), categories: [...m.categories] };
}

/** `m` with the category `key` muted (on) or no longer muted. */
export function setMutedCategory(m: MuteList, key: string, on: boolean): MuteList {
	return { members: [...m.members], categories: toggled(m.categories, key, on) };
}

/** What a list of threads leaves out for the member. */
export interface ListMutes {
	/** Members whose threads are left out. */
	members: readonly string[];
	/** Categories whose threads are left out, by key and where they are now. */
	categories: readonly { tier: TierKey; key: string }[];
}

export const NO_LIST_MUTES: ListMutes = Object.freeze({ members: [], categories: [] });

/**
 * The part of `m` a list applies: the ignored members (never `me`), and, with `categories`, the
 * muted categories the forum still has (`categoryOf` finds one by key; its tier is today's).
 * Only names that are dmart shortnames are kept: they are the only ones a search may carry, and
 * nothing else can own a post or be a category key.
 */
export function listMutes(
	m: MuteList,
	categoryOf: (key: string) => Pick<Category, 'key' | 'tier'> | null | undefined,
	o: { me?: string | null; categories?: boolean } = {}
): ListMutes {
	const members = m.members.filter((u) => isShortname(u) && u !== o.me);
	const categories: { tier: TierKey; key: string }[] = [];
	if (o.categories !== false) {
		for (const key of m.categories) {
			const c = isShortname(key) ? categoryOf(key) : null;
			if (c && c.key === key && TIER_KEYS.includes(c.tier)) categories.push({ tier: c.tier, key });
		}
	}
	return members.length || categories.length ? { members, categories } : NO_LIST_MUTES;
}

export function isListMutesEmpty(lm: ListMutes): boolean {
	return !lm.members.length && !lm.categories.length;
}

/**
 * The search clauses that leave the mutes out, to add to a thread query: one
 * `-@owner_shortname:a|b` for the ignored members and one `-@subpath:/c/<tier>/<key>` per muted
 * category (dmart 1.8.2 keeps pages full with them). Only shortnames and known tiers reach it, at
 * most SEARCH_MAX of each; '' when there is nothing to leave out.
 */
export function muteClauses(lm: ListMutes): string {
	const out: string[] = [];
	const members = lm.members.filter(isShortname).slice(0, SEARCH_MAX);
	if (members.length) out.push(`-@owner_shortname:${members.join('|')}`);
	const cats = lm.categories
		.filter((c) => isShortname(c.key) && TIER_KEYS.includes(c.tier))
		.slice(0, SEARCH_MAX);
	for (const c of cats) out.push(`-@subpath:${categoryPath(c.tier, c.key)}`);
	return out.join(' ');
}

/**
 * The clauses that leave the muted categories' replies out of a reply query (Latest's reply
 * window): one `-@subpath:/c/<tier>/<key>/*` each, a reply's subpath being its thread's path.
 * dmart matches a `*` selector as ILIKE, where `_` matches any one character, so a key with `_`
 * is left to the client (its replies then only take room in the window). An ignored member's
 * thread can't be told from its replies: their replies stay. '' when there is nothing to leave out.
 */
export function replyMuteClauses(lm: ListMutes): string {
	return lm.categories
		.filter((c) => isShortname(c.key) && !c.key.includes('_') && TIER_KEYS.includes(c.tier))
		.slice(0, SEARCH_MAX)
		.map((c) => `-@subpath:${categoryPath(c.tier, c.key)}/*`)
		.join(' ');
}

/** `search` with the mute clauses added (unchanged when there are none). */
export function withMuteClauses(search: string, lm: ListMutes): string {
	const extra = muteClauses(lm);
	return extra ? `${search} ${extra}`.trim() : search;
}

/** Whether a list leaves `t` out: its owner is ignored, or its category is muted. */
export function hidesThread(lm: ListMutes, t: Pick<Thread, 'owner' | 'category' | 'ref'>): boolean {
	if (lm.members.includes(t.owner)) return true;
	if (!lm.categories.length) return false;
	const key = parsePostSubpath(t.ref.subpath)?.category ?? t.category;
	return lm.categories.some((c) => c.key === key);
}

/** Whether a scope (Access.scopes: a tier, or one category) is a muted category as a whole. */
export function mutedScope(lm: ListMutes, scope: string): boolean {
	const at = parsePostSubpath(scope);
	return !!at && at.thread === null && lm.categories.some((c) => c.key === at.category);
}

/** The scopes a list still reads: the muted categories among them left out. */
export function unmutedScopes(lm: ListMutes, scopes: readonly string[]): string[] {
	return lm.categories.length ? scopes.filter((s) => !mutedScope(lm, s)) : [...scopes];
}

/** A short, stable id of what a list leaves out, for its cache key ('' for nothing). */
export function listMutesKey(lm: ListMutes): string {
	if (isListMutesEmpty(lm)) return '';
	const cats = lm.categories.map((c) => c.key);
	return `m=${[...lm.members].sort().join('|')};c=${cats.sort().join('|')}`;
}

/**
 * Whether the bell leaves an alert out: its actor is ignored, or what it is about is in a muted
 * category. Never a moderation alert: what staff did to the member's own posts always shows.
 */
export function hidesAlert(
	m: MuteList,
	n: Pick<ForumNotification, 'kind' | 'actor' | 'target'>
): boolean {
	// moderation notices about the member's own posts (a duplicate mark among them)
	if (n.kind === 'moderation' || n.kind === 'duplicate') return false;
	if (m.members.includes(n.actor)) return true;
	const cat = parsePostSubpath(n.target.subpath)?.category;
	return !!cat && m.categories.includes(cat);
}

/** A member's mute list as read, and whether the record exists (the next write updates it). */
export interface StoredMutes {
	list: MuteList;
	exists: boolean;
}

const NONE: StoredMutes = Object.freeze({ list: NO_MUTES, exists: false });

/**
 * Reads `user`'s mute list. A missing record, and a read dmart refuses because the forum predates
 * mutes, are an empty list: the forum works without them.
 */
export async function fetchMutes(user: string): Promise<StoredMutes> {
	if (!isShortname(user)) return NONE;
	try {
		const e = await getEntry('content', prefsPath(user), MUTES);
		// the entry route returns a bare meta object (payload at the top level)
		return e ? { list: toMuteList(e.payload?.body), exists: true } : NONE;
	} catch (e) {
		if (needsForumUpdate(e)) return NONE;
		throw e;
	}
}

/** dmart's SHORTNAME_ALREADY_EXIST (400, "… exists") on a create: written already (another tab). */
const isTaken = (e: unknown) =>
	e instanceof DmartError && e.code === 400 && /exist/i.test(e.message);
/** OBJECT_NOT_FOUND (220) or SHORTNAME_DOES_NOT_EXIST (404) on an update: not there (yet). */
const isGone = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

/**
 * Stores `list` as `user`'s mute list: an update of the record when it `exists` (dmart replaces
 * arrays in an update, so both lists are sent whole), else a create; either falls back to the
 * other when the record turns out to be there, or not. Refreshes the member's cached list here
 * and in their other tabs.
 */
export async function saveMutes(user: string, list: MuteList, exists: boolean): Promise<void> {
	const body = { members: [...list.members], categories: [...list.categories] };
	const write = (asNew: boolean) =>
		asNew
			? create('content', prefsPath(user), MUTES, {
					is_active: true,
					payload: { content_type: 'json', schema_shortname: SCHEMA, body }
				})
			: patch('content', prefsPath(user), MUTES, { payload: { content_type: 'json', body } });
	try {
		await write(!exists);
	} catch (e) {
		if (exists ? isGone(e) : isTaken(e)) await write(exists);
		else throw e;
	}
	invalidateEveryTab(prefsPath(user));
}
