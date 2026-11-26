/*
 * Thread series (round 3): an author groups their own threads, of any categories, into an ordered
 * series. Each series is the content entry /series/<author>/<series> (schema `series`): a title and
 * up to 50 parts, each a thread's category, shortname and uuid. dmart makes the author its owner.
 *
 * Every part's thread key (threadKey: its uuid, lowercase, no dashes) is also a tag of the entry,
 * `s_<key>`, so a thread page finds its series with one query (`@tags:s_<key>` in the folder of the
 * thread's author). A member's create grant may not carry `tags` (no member create may: dmart
 * judges a move's destination as a create of the stored record, tags included), so a new series is
 * written untagged, then its first update writes the parts and the tags together (forum/series.ts).
 *
 * dmart can't tell whose threads a series names, so readers check it: a series counts only from the
 * folder of the thread's own author, and only the parts written by that author show (a part whose
 * thread was deleted, is gone, or that the reader can't read drops out, and the rest are numbered
 * among themselves). Pure rules here.
 */
import { isShortname, threadKey } from './paths';
import type { Thread } from './types';

/** The schema of a series entry. */
export const SERIES_SCHEMA = 'series';
/** The longest title (the schema's maxLength). */
export const SERIES_TITLE_MAX = 120;
/** The most parts one series holds (the schema's maxItems). */
export const SERIES_PARTS_MAX = 50;
/** A part's tag on its series: `s_<thread key>`. */
export const SERIES_TAG_PREFIX = 's_';

/** One thread of a series, as stored: where it was put in, and its uuid (what identifies it). */
export interface SeriesPart {
	category: string;
	shortname: string;
	uuid: string;
}

/** A series entry's stored body. */
export interface SeriesBody {
	title: string;
	parts: SeriesPart[];
}

export interface Series {
	/** Whose series it is: the folder it is in (/series/<author>). */
	author: string;
	shortname: string;
	title: string;
	parts: SeriesPart[];
	updatedAt: Date;
}

/** The tag that names `key` (a thread key) on its series. */
export function seriesTag(key: string): string {
	return `${SERIES_TAG_PREFIX}${key}`;
}

/** A part's thread key ('' for a uuid that has none). */
export function partKey(p: Pick<SeriesPart, 'uuid'>): string {
	return threadKey(p);
}

/** The tags a series with `parts` carries: one per part, in order, each once. */
export function seriesTags(parts: readonly SeriesPart[]): string[] {
	const out: string[] = [];
	for (const p of parts) {
		const key = partKey(p);
		if (key && !out.includes(seriesTag(key))) out.push(seriesTag(key));
	}
	return out;
}

/** The part a thread is in a series. */
export function partOf(t: Pick<Thread, 'category' | 'shortname' | 'uuid'>): SeriesPart {
	return { category: t.category, shortname: t.shortname, uuid: t.uuid };
}

/** A title as it is saved: trimmed, its runs of white space made one space. */
export function cleanTitle(s: string): string {
	return s.replace(/\s+/g, ' ').trim();
}

/** What is wrong with a title (after cleanTitle), or null. */
export function titleProblem(s: string): 'empty' | 'too_long' | null {
	const t = cleanTitle(s);
	if (!t) return 'empty';
	if ([...t].length > SERIES_TITLE_MAX) return 'too_long';
	return null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function partFrom(v: unknown): SeriesPart | null {
	if (!v || typeof v !== 'object') return null;
	const o = v as Record<string, unknown>;
	const part = { category: str(o.category), shortname: str(o.shortname), uuid: str(o.uuid) };
	if (!isShortname(part.category) || !isShortname(part.shortname) || !partKey(part)) return null;
	return part;
}

/**
 * A series from a query record or a retrieved entry at /series/<author>, or null when it isn't one
 * (another schema, no title, not directly in a member's folder). Unreadable parts are left out,
 * and a thread named twice counts once (its first place).
 */
export function toSeries(rec: unknown): Series | null {
	const r = rec as {
		shortname?: unknown;
		subpath?: unknown;
		attributes?: Record<string, unknown>;
	} | null;
	if (!r || typeof r.shortname !== 'string') return null;
	const parts = str(r.subpath)
		.split('/')
		.filter((s) => s !== '');
	if (parts.length !== 2 || parts[0] !== 'series' || !isShortname(parts[1])) return null;
	const a = r.attributes ?? {};
	const payload = (a.payload ?? {}) as { schema_shortname?: unknown; body?: unknown };
	if (payload.schema_shortname !== SERIES_SCHEMA) return null;
	const b = (payload.body ?? {}) as Record<string, unknown>;
	const title = cleanTitle(str(b.title));
	if (!title) return null;
	const seen = new Set<string>();
	const list: SeriesPart[] = [];
	for (const v of Array.isArray(b.parts) ? b.parts : []) {
		const p = partFrom(v);
		if (!p || seen.has(partKey(p))) continue;
		seen.add(partKey(p));
		list.push(p);
	}
	const updated = new Date(str(a.updated_at));
	return {
		author: parts[1],
		shortname: r.shortname,
		title,
		parts: list,
		updatedAt: Number.isNaN(updated.getTime()) ? new Date(0) : updated
	};
}

/** Whether the series names `t` (by uuid). */
export function hasPart(s: Pick<Series, 'parts'>, t: { uuid: string }): boolean {
	const key = threadKey(t);
	return key !== '' && s.parts.some((p) => partKey(p) === key);
}

/** The series has room for another part. */
export function hasRoom(s: Pick<Series, 'parts'>): boolean {
	return s.parts.length < SERIES_PARTS_MAX;
}

/** `parts` with `t` added at the end (unchanged when it is there already, or there is no room). */
export function withPart(parts: readonly SeriesPart[], t: SeriesPart): SeriesPart[] {
	if (parts.some((p) => partKey(p) === partKey(t))) return [...parts];
	if (parts.length >= SERIES_PARTS_MAX) return [...parts];
	return [...parts, t];
}

/** `parts` with the one at `i` moved by `by` places (kept within the list). */
export function movePart<T>(parts: readonly T[], i: number, by: number): T[] {
	const out = [...parts];
	const to = Math.max(0, Math.min(out.length - 1, i + by));
	if (i < 0 || i >= out.length || to === i) return out;
	const [p] = out.splice(i, 1);
	out.splice(to, 0, p);
	return out;
}

/** One part a reader sees: its thread, and its number among the parts shown (from 1). */
export interface ShownPart {
	thread: Thread;
	n: number;
}

/** What the series box shows. */
export interface SeriesView {
	title: string;
	/** The parts the reader sees, in the series' order. */
	parts: ShownPart[];
	/** The current thread's place among them (from 0); -1 when it isn't one of them. */
	at: number;
	prev: Thread | null;
	next: Thread | null;
}

/**
 * The series as a reader sees it from `current`: the parts whose thread `found` holds (by key) —
 * live (not deleted) and written by the series' author — numbered among themselves.
 */
export function seriesView(
	s: Series,
	found: ReadonlyMap<string, Thread>,
	current: { uuid: string }
): SeriesView {
	const shown: ShownPart[] = [];
	for (const p of s.parts) {
		const t = found.get(partKey(p));
		if (!t || t.body.deleted || t.owner !== s.author) continue;
		shown.push({ thread: t, n: shown.length + 1 });
	}
	const key = threadKey(current);
	const at = shown.findIndex((x) => threadKey(x.thread) === key);
	return {
		title: s.title,
		parts: shown,
		at,
		prev: at > 0 ? shown[at - 1].thread : null,
		next: at >= 0 && at < shown.length - 1 ? shown[at + 1].thread : null
	};
}

/**
 * The parts the author's next save keeps: those `found` holds as their live threads (each where it
 * is now, so a moved thread is healed), in order. Deleted and gone ones drop for good.
 */
export function liveParts(s: Series, found: ReadonlyMap<string, Thread>): SeriesPart[] {
	const out: SeriesPart[] = [];
	for (const p of s.parts) {
		const t = found.get(partKey(p));
		if (t && !t.body.deleted && t.owner === s.author) out.push(partOf(t));
	}
	return out;
}
