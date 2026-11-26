import { create, DmartError, query, remove, removeOnUnload, update } from '$lib/dmart/client';
import { dateRange } from '$lib/dmart/dates';
import { profilePath } from '$lib/model/paths';

/** Who counts as online: touched within this window. */
export const ONLINE_WINDOW_MS = 5 * 60_000;
/** How often a visible tab touches its presence entry. */
export const HEARTBEAT_MS = 2 * 60_000;
/** A tab regaining focus touches at once only if the last touch is older than this. */
export const REFOCUS_MIN_MS = 60_000;
/** Most users the online list returns. */
export const ONLINE_LIMIT = 100;

/**
 * Each signed-in tab touches the payload-less content entry `profiles/<me>/presence`; readers list
 * those entries by `updated_at`. An update with unchanged attributes still moves `updated_at` and
 * writes no history row, so the heartbeat leaves no trail.
 */
export const PRESENCE_SHORTNAME = 'presence';

/** The cache key of the online list (OnlineMembers): the controller re-reads it after its writes. */
export const ONLINE_KEY = 'online';

/**
 * OBJECT_NOT_FOUND (220) or SHORTNAME_DOES_NOT_EXIST (404): the record isn't there (as in
 * reactions.ts).
 */
const isGone = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

/** SHORTNAME_ALREADY_EXIST (400, "entry exists") on a create, as in reactions.ts. */
const isTaken = (e: unknown) =>
	e instanceof DmartError && e.code === 400 && /exist/i.test(e.message);

const ATTRS = { is_active: true };

/**
 * Touches my presence entry, creating it when it's missing (update first: it usually exists).
 * `'updated'`: it was there. `'created'`: it was missing, so any delete sent before has landed;
 * when another tab created it at the same moment, this one updates it instead.
 */
export async function startPresence(user: string): Promise<'created' | 'updated'> {
	const subpath = profilePath(user);
	try {
		await update('content', subpath, PRESENCE_SHORTNAME, ATTRS);
		return 'updated';
	} catch (e) {
		if (!isGone(e)) throw e;
	}
	try {
		await create('content', subpath, PRESENCE_SHORTNAME, ATTRS);
	} catch (e) {
		if (!isTaken(e)) throw e;
		await update('content', subpath, PRESENCE_SHORTNAME, ATTRS);
	}
	return 'created';
}

/**
 * Touches my presence entry; `false` when it's gone (the member hid themself or signed out on
 * another device). It never re-creates it: the caller stops and re-reads the profile to know
 * whether the member is still shown, and only then starts again.
 */
export async function touchPresence(user: string): Promise<boolean> {
	try {
		await update('content', profilePath(user), PRESENCE_SHORTNAME, ATTRS);
		return true;
	} catch (e) {
		if (isGone(e)) return false;
		throw e;
	}
}

/** Deletes my presence entry; already gone counts as done. */
export async function removePresence(user: string): Promise<void> {
	try {
		await remove('content', profilePath(user), PRESENCE_SHORTNAME);
	} catch (e) {
		if (!isGone(e)) throw e;
	}
}

/**
 * Deletes my presence entry as the tab closes (`pagehide`), so a closed tab leaves no "last seen"
 * time behind; fire and forget, it outlives the page.
 */
export function removePresenceOnUnload(user: string): void {
	removeOnUnload('content', profilePath(user), PRESENCE_SHORTNAME);
}

/** Usernames touched within the online window, most recent first. */
export async function fetchOnline(now: Date = new Date()): Promise<string[]> {
	const { records } = await query({
		subpath: '/profiles',
		filter_types: ['content'],
		filter_shortnames: [PRESENCE_SHORTNAME],
		search: dateRange('updated_at', new Date(now.getTime() - ONLINE_WINDOW_MS)),
		sort_by: 'updated_at',
		sort_type: 'descending',
		limit: ONLINE_LIMIT
	});
	return records.flatMap((r) => {
		const m = /^\/?profiles\/([^/]+)$/.exec(r.subpath);
		return m ? [m[1]] : [];
	});
}
