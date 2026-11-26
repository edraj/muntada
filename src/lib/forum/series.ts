// Thread series (round 3, model/series.ts): whether the forum has them, the one query a thread page
// finds its series with, the parts a reader sees, and the author's writes.
import { DmartError, create, getEntry, query, remove, update } from '$lib/dmart/client';
import { toThread } from '$lib/model/mappers';
import { SERIES_READY, SUB, isShortname, seriesPath, threadKey } from '$lib/model/paths';
import {
	SERIES_SCHEMA,
	cleanTitle,
	hasPart,
	partKey,
	partOf,
	seriesTag,
	seriesTags,
	toSeries,
	withPart,
	type Series,
	type SeriesBody,
	type SeriesPart
} from '$lib/model/series';
import type { Thread } from '$lib/model/types';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { THREAD_ONLY, entryRecord } from './threads';
import { memberTagsState, type MemberTagsState } from './upgrade';

/** The "Add to series" picker lists at most this many of the member's series. */
export const MY_SERIES_MAX = 100;
/** A namesake elsewhere in a scope comes back too: each scope's query reads at most this many. */
const FIND_MAX = 1000;
/** The pauses before a read a busy server failed is tried again (the box has no Retry). */
const RETRY_MS = [400, 1500];

/** A server or network failure, worth one more try; a refusal or a bad request is not. */
function transient(e: unknown): boolean {
	if (!(e instanceof DmartError)) return false;
	return e.type === 'network' || e.type === 'db' || (e.status !== null && e.status >= 500);
}

/** `read`, tried again after each of RETRY_MS while it fails for a transient reason. */
async function patiently<T>(read: () => Promise<T>): Promise<T> {
	for (let i = 0; ; i++) {
		try {
			return await read();
		} catch (e) {
			if (i >= RETRY_MS.length || !transient(e)) throw e;
			await new Promise((r) => setTimeout(r, RETRY_MS[i]));
		}
	}
}

/* ------------------------------------------------------------------ readiness */

/**
 * Whether "Update forum" has brought thread series (the folder, the schema, the grants): one read
 * of the marker its `series` step writes (as probeWiki). Only "Add to series" waits for it.
 */
export async function probeSeries(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, SERIES_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeSeries through the shared cache (tagged with /settings, where the marker is written). */
export function cachedSeriesState(): Cached<MemberTagsState> {
	return cached('series:state', [SUB.settings], probeSeries);
}

/* ------------------------------------------------------------------ reads */

/**
 * The series `t` is in, with one query: the `series` entries tagged with its key in the folder of
 * its own author (a series elsewhere naming it never counts), the first that really names it.
 * Null when there is none, and on a forum not updated since series came (no folder, no grant:
 * dmart answers an empty list).
 */
export async function findSeries(t: Pick<Thread, 'owner' | 'uuid'>): Promise<Series | null> {
	const key = threadKey(t);
	if (!key || !isShortname(t.owner)) return null;
	const { records } = await patiently(() =>
		query({
			subpath: seriesPath(t.owner),
			exact_subpath: true,
			filter_types: ['content'],
			filter_schema_names: [SERIES_SCHEMA],
			search: `@tags:${seriesTag(key)}`,
			retrieve_json_payload: true,
			// a thread is in one series; should two name it (two tabs at once), the older one counts
			sort_by: 'created_at',
			sort_type: 'ascending',
			limit: 5
		})
	);
	for (const rec of records) {
		const s = toSeries(rec);
		if (s && s.author === t.owner && hasPart(s, t)) return s;
	}
	return null;
}

/** findSeries through the shared cache: the thread page's box and its menu read this one entry. */
export function cachedThreadSeries(t: Pick<Thread, 'owner' | 'uuid'>): Cached<Series | null> {
	return cached(`series:of:${threadKey(t)}`, [seriesPath(t.owner)], () => findSeries(t));
}

/**
 * The threads of a series' parts that `scopes` (Access.scopes: what the reader reads) hold, by key.
 * Each scope is asked once for the parts' shortnames, and a record counts only by its uuid, so a
 * thread moved to another category is still found, and one the reader can't read is not. A scope
 * a busy server failed is asked again (patiently): one missing scope would misnumber the parts.
 */
export async function resolveParts(
	s: Pick<Series, 'parts'>,
	scopes: readonly string[]
): Promise<Map<string, Thread>> {
	const out = new Map<string, Thread>();
	const names = [...new Set(s.parts.map((p) => p.shortname).filter(isShortname))];
	if (!names.length || !scopes.length) return out;
	const wanted = new Set(s.parts.map(partKey));
	const pages = await Promise.all(
		scopes.map((subpath) =>
			patiently(() =>
				query({
					subpath,
					filter_types: ['content'],
					filter_shortnames: names,
					search: THREAD_ONLY,
					retrieve_json_payload: true,
					limit: Math.min(FIND_MAX, names.length * 2)
				})
			)
		)
	);
	for (const rec of pages.flatMap((p) => p.records)) {
		const t = toThread(rec);
		const key = threadKey(t);
		if (key && wanted.has(key)) out.set(key, t);
	}
	return out;
}

/** resolveParts through the shared cache, keyed by the series, its parts and the reader's scopes. */
export function cachedSeriesParts(
	s: Series,
	scopes: readonly string[]
): Cached<Map<string, Thread>> {
	const key = `series:parts:${s.author}/${s.shortname}:${s.parts.map(partKey).join(',')}:${scopes.join(',')}`;
	return cached(key, [seriesPath(s.author)], () => resolveParts(s, scopes));
}

/** The member's series, most recently changed first (the "Add to series" picker). */
export async function listMySeries(user: string): Promise<Series[]> {
	const { records } = await query({
		subpath: seriesPath(user),
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: [SERIES_SCHEMA],
		retrieve_json_payload: true,
		sort_by: 'updated_at',
		sort_type: 'descending',
		limit: MY_SERIES_MAX
	});
	return records.map(toSeries).filter((s): s is Series => s !== null && s.author === user);
}

/** One series of `user`'s as it is stored now, or null when it is gone. */
async function readSeries(user: string, shortname: string): Promise<Series | null> {
	const e = await getEntry('content', seriesPath(user), shortname);
	return e ? toSeries(entryRecord(e, seriesPath(user))) : null;
}

/* ------------------------------------------------------------------ writes */

const payload = (body: SeriesBody) => ({
	content_type: 'json',
	schema_shortname: SERIES_SCHEMA,
	body
});

/**
 * Writes a series' title and parts, with the parts' tags (member_series_edit), as one update: the
 * stored parts and tags are replaced, not merged (dmart replaces a list a patch sends).
 */
export async function saveSeries(
	user: string,
	shortname: string,
	title: string,
	parts: readonly SeriesPart[]
): Promise<void> {
	await update('content', seriesPath(user), shortname, {
		is_active: true,
		tags: seriesTags(parts),
		payload: payload({ title: cleanTitle(title), parts: [...parts] })
	});
	invalidate(seriesPath(user));
}

/**
 * Starts a series named `title` with `thread` as its first part. A member's create may not carry
 * tags (member_series), so it is made untagged, then saved with them; should that second write
 * fail, the series still lists in the picker, and adding the thread again tags it.
 */
export async function createSeries(user: string, title: string, thread: Thread): Promise<Series> {
	const body: SeriesBody = { title: cleanTitle(title), parts: [partOf(thread)] };
	const rec = await create('content', seriesPath(user), 'auto', {
		is_active: true,
		payload: payload(body)
	});
	const shortname = rec?.shortname;
	if (!shortname) throw new Error('dmart did not return the new series');
	try {
		await saveSeries(user, shortname, body.title, body.parts);
	} catch (e) {
		invalidate(seriesPath(user)); // the picker lists it, untagged
		throw e;
	}
	return { author: user, shortname, title: body.title, parts: body.parts, updatedAt: new Date() };
}

/**
 * Adds `thread` at the end of the series (as stored now, so another tab's change is kept). Resolves
 * with false when the series is gone or full.
 */
export async function addToSeries(
	user: string,
	shortname: string,
	thread: Thread
): Promise<boolean> {
	const s = await readSeries(user, shortname);
	if (!s) return false;
	const parts = withPart(s.parts, partOf(thread));
	if (!parts.some((p) => partKey(p) === threadKey(thread))) return false;
	await saveSeries(user, shortname, s.title, parts);
	return true;
}

/** Deletes a series: its author's own (member_series), or any as a forum admin (admin_series). */
export async function deleteSeries(author: string, shortname: string): Promise<void> {
	await remove('content', seriesPath(author), shortname);
	invalidate(seriesPath(author));
}
