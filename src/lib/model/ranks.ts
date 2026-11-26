/*
 * Earned ranks (settings `ranks`): a ladder of up to RANKS_MAX named rungs, each with the points
 * it takes, shown as small muted text beside a member's name once the admin switches them on.
 * Points are the member's live posts (threads and replies) plus ACCEPTED_POINTS for each of their
 * answers someone else accepted. Pure rules here: what a stored value reads as, what a save
 * refuses, and which rung a number of points reaches.
 */
import type { I18nText, Locale } from './types';

/** One rung: its name in both languages and the points it takes (0 for everyone). */
export interface Rank {
	name: I18nText;
	min: number;
}

export interface Ranks {
	/** Shown beside names; off keeps the ladder without showing it. */
	on: boolean;
	/** The rungs, fewest points first. */
	ladder: Rank[];
}

/** The most rungs a ladder has (the settings schema's maxItems). */
export const RANKS_MAX = 10;
/** The longest rank name, per language. */
export const RANK_NAME_MAX = 40;
/** The most points a rung may ask for. */
export const RANK_MIN_MAX = 1_000_000_000;
/** What an accepted answer is worth; a thread or a reply is worth 1. */
export const ACCEPTED_POINTS = 10;

/** The ladder a forum starts from when ranks are first switched on. */
export function defaultLadder(): Rank[] {
	return [
		{ name: { en: 'Newcomer', ar: 'جديد' }, min: 0 },
		{ name: { en: 'Member', ar: 'عضو' }, min: 10 },
		{ name: { en: 'Regular', ar: 'نشيط' }, min: 50 },
		{ name: { en: 'Veteran', ar: 'مخضرم' }, min: 250 },
		{ name: { en: 'Pillar', ar: 'ركيزة' }, min: 1000 }
	];
}

/** A new setting: off, with the default ladder (what the admin's card starts from). */
export function blankRanks(): Ranks {
	return { on: false, ladder: defaultLadder() };
}

const isMin = (v: unknown): v is number =>
	typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= RANK_MIN_MAX;

/** Whether a name has text in some language. */
export const hasRankName = (n: I18nText | undefined): boolean => !!(n?.en?.trim() || n?.ar?.trim());

/** The rungs ordered by their points, fewest first (a stable sort: equal ones keep their order). */
export function sortLadder(ladder: readonly Rank[]): Rank[] {
	return ladder
		.map((r, i) => ({ r, i }))
		.sort((a, b) => a.r.min - b.r.min || a.i - b.i)
		.map((x) => x.r);
}

/**
 * A stored setting with every key the app reads, or null when there is none. dmart leaves stored
 * empty strings and lists out of what it returns: a missing ladder is none, a missing name part
 * is ''. What a save would refuse is dropped or cut (a rung without a name or a valid number,
 * a second rung at the same points, past RANKS_MAX rungs, a name past RANK_NAME_MAX), so one
 * hand-edited body never blocks every later settings save.
 */
export function normalizeRanks(raw: unknown): Ranks | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const o = raw as Record<string, unknown>;
	const rows: Rank[] = [];
	const seen = new Set<number>();
	for (const item of Array.isArray(o.ladder) ? o.ladder : []) {
		if (!item || typeof item !== 'object') continue;
		const { name, min } = item as { name?: unknown; min?: unknown };
		const n = (name && typeof name === 'object' ? name : {}) as Record<string, unknown>;
		const text: I18nText = {};
		for (const l of ['en', 'ar'] as const)
			if (typeof n[l] === 'string' && n[l].trim()) text[l] = n[l].trim().slice(0, RANK_NAME_MAX);
		if (!hasRankName(text) || !isMin(min) || seen.has(min)) continue;
		seen.add(min);
		rows.push({ name: text, min });
	}
	return { on: o.on === true, ladder: sortLadder(rows).slice(0, RANKS_MAX) };
}

/** The i18n keys (ranks area) of what makes a setting unsavable; none when fine. */
export function ranksErrors(r: Ranks | null | undefined): string[] {
	if (!r) return [];
	const errs = new Set<string>();
	const ladder = Array.isArray(r.ladder) ? r.ladder : [];
	if (ladder.length > RANKS_MAX) errs.add('ranks.err_too_many');
	if (r.on && !ladder.length) errs.add('ranks.err_empty');
	const mins = new Set<number>();
	for (const rung of ladder) {
		if (!hasRankName(rung?.name)) errs.add('ranks.err_name');
		if ((['en', 'ar'] as const).some((l) => (rung?.name?.[l]?.trim().length ?? 0) > RANK_NAME_MAX))
			errs.add('ranks.err_name_long');
		if (!isMin(rung?.min)) errs.add('ranks.err_min');
		else if (mins.has(rung.min)) errs.add('ranks.err_min_twice');
		else mins.add(rung.min);
	}
	return [...errs];
}

/**
 * What a save stores: the names trimmed (an empty language left out), the rungs fewest points
 * first. Check ranksErrors first.
 */
export function storedRanks(r: Ranks): Ranks {
	const ladder = r.ladder.map((rung) => {
		const name: I18nText = {};
		for (const l of ['en', 'ar'] as const) {
			const t = rung.name[l]?.trim();
			if (t) name[l] = t;
		}
		return { name, min: rung.min };
	});
	return { on: r.on, ladder: sortLadder(ladder) };
}

/** Whether ranks show beside names: switched on, with a rung to show. */
export function ranksShown(r: Ranks | null | undefined): r is Ranks {
	return !!r?.on && r.ladder.length > 0;
}

/** A member's points: 1 per live thread or reply, ACCEPTED_POINTS per accepted answer. */
export function pointsOf(posts: number, accepted: number): number {
	return posts + ACCEPTED_POINTS * accepted;
}

/** The highest rung `points` reach, or null below the lowest one. */
export function rankFor(points: number, ladder: readonly Rank[]): Rank | null {
	let best: Rank | null = null;
	for (const rung of ladder) if (rung.min <= points && (!best || rung.min >= best.min)) best = rung;
	return best;
}

/** A rung's name in `locale`, else in the other language. */
export function rankName(rank: Rank, locale: Locale): string {
	const other: Locale = locale === 'ar' ? 'en' : 'ar';
	return rank.name[locale]?.trim() || rank.name[other]?.trim() || '';
}
