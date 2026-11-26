import { DmartError, create, getEntry, query, remove } from '$lib/dmart/client';
import { SEARCH_ALERTS_READY, SUB, followsPath, isShortname } from '$lib/model/paths';
import {
	SEARCH_ALERT_SLOTS,
	alertRefusal,
	searchAlertBody,
	searchAlertKey,
	searchAlertMatch,
	toSearchAlert,
	type SearchAlertInput
} from '$lib/model/searchAlerts';
import type { SearchAlert } from '$lib/model/types';
import { cached, invalidateEveryTab, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

/*
 * Search alerts (round 3; model/searchAlerts.ts has the record). A member saves the search they
 * ran from the search page ("Alert me about new matches"), sees and removes their saved searches
 * on the Following page, and with Montada's follow plugin each new thread a saved search matches
 * alerts them. Everything waits for the forum's marker (/settings/search_alerts_ready, written by
 * the install and "Update forum"): before it, follow records take no search and notifications no
 * `follow_search`.
 */

const SCHEMA = 'follow_record';
/** Saved searches read at most (one query; a member keeps SEARCH_ALERTS_MAX). */
const READ_MAX = 50;
/** A member's saved searches, whatever their names (forgetSearchAlerts), at most. */
const FORGET_MAX = 100;

/** Whether "Update forum" brought search alerts (one read of its marker). */
export async function probeSearchAlerts(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, SEARCH_ALERTS_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeSearchAlerts through the shared cache (the settings folder holds the marker). */
export function cachedSearchAlertsState(): Cached<MemberTagsState> {
	return cached('search-alerts:state', [SUB.settings], probeSearchAlerts, {
		maxAgeMs: 10 * 60_000
	});
}

/** The member's saved searches (their slots: what the plugin reads), newest first. */
export async function listSearchAlerts(user: string): Promise<SearchAlert[]> {
	if (!isShortname(user)) return [];
	const { records } = await query({
		type: 'search',
		subpath: followsPath(user),
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: [SCHEMA],
		filter_shortnames: [...SEARCH_ALERT_SLOTS],
		search: '@payload.body.kind:search',
		retrieve_json_payload: true,
		limit: READ_MAX
	});
	return records
		.map(toSearchAlert)
		.filter((a): a is SearchAlert => a !== null)
		.sort((a, b) => b.since.getTime() - a.since.getTime());
}

/** listSearchAlerts through the shared cache, tagged with the member's follows folder. */
export function cachedSearchAlerts(user: string): Cached<SearchAlert[]> {
	return cached(`search-alerts:${user}`, [followsPath(user)], () => listSearchAlerts(user));
}

/** The saved search that finds what `i` finds (same words, category and tag), if any. */
export function savedAlertFor(
	alerts: readonly SearchAlert[] | undefined,
	i: SearchAlertInput
): SearchAlert | null {
	const match = searchAlertMatch(i);
	return alerts?.find((a) => searchAlertMatch(a) === match) ?? null;
}

/** SHORTNAME_ALREADY_EXIST on a create: saved already (another tab). */
const isTaken = (e: unknown) =>
	e instanceof DmartError && e.code === 400 && /exist/i.test(e.message);
/** Not there (any more) on a delete. */
const isGone = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

/**
 * Saves a search for alerts, in the member's first free slot; saving it again changes nothing.
 * Refused (an Error) for a search with no words or too long words, and once every slot is taken
 * (SEARCH_ALERTS_MAX saved searches; `saved`: the member's, as read). A slot another tab took
 * meanwhile: the next one, unless that tab saved this very search.
 */
export async function saveSearchAlert(
	user: string,
	i: SearchAlertInput,
	saved: readonly SearchAlert[]
): Promise<void> {
	if (!isShortname(user) || alertRefusal(i)) throw new Error('nothing to save');
	if (savedAlertFor(saved, i)) return;
	const taken = new Set(saved.map((a) => a.key));
	try {
		for (;;) {
			const key = searchAlertKey(taken);
			if (!key) throw new Error('too many search alerts');
			try {
				await create('content', followsPath(user), key, {
					is_active: true,
					payload: { content_type: 'json', schema_shortname: SCHEMA, body: searchAlertBody(i) }
				});
				return;
			} catch (e) {
				if (!isTaken(e)) throw e;
				taken.add(key);
				if (savedAlertFor(await listSearchAlerts(user), i)) return;
			}
		}
	} finally {
		invalidateEveryTab(followsPath(user));
	}
}

/** Removes a saved search (its record goes); one already gone is fine. */
export async function removeSearchAlert(user: string, key: string): Promise<void> {
	if (!isShortname(user) || !isShortname(key)) return;
	try {
		await remove('content', followsPath(user), key);
	} catch (e) {
		if (!isGone(e)) throw e;
	} finally {
		invalidateEveryTab(followsPath(user));
	}
}

/**
 * Removes every saved search of `user` (whatever its name), before their account is deleted: a
 * deleted account's searches would go on matching. Best effort, like their phones (push.ts).
 */
export async function forgetSearchAlerts(user: string): Promise<void> {
	if (!isShortname(user)) return;
	try {
		const { records } = await query({
			type: 'search',
			subpath: followsPath(user),
			exact_subpath: true,
			filter_types: ['content'],
			filter_schema_names: [SCHEMA],
			search: '@payload.body.kind:search',
			limit: FORGET_MAX
		});
		for (const r of records) {
			if (!isShortname(r.shortname)) continue;
			try {
				await remove('content', followsPath(user), r.shortname);
			} catch (e) {
				if (!isGone(e)) throw e;
			}
		}
	} finally {
		invalidateEveryTab(followsPath(user));
	}
}
