import type { Locale } from './types';

/*
 * The activity calendar on profiles: a member's posts per day over the last year, as a grid of
 * 53 weeks (columns, oldest first) by 7 days (rows, from the locale's first day of the week).
 *
 * Days are calendar dates keyed `YYYY-MM-DD`. dmart stamps a post with its host's wall clock and
 * hands it back without a zone, and the app shows that wall clock as the reader's own time on
 * every post; dmart's `@created_at|day` groups by the same date, so a day here is the date the
 * app shows on the post. Date arithmetic counts whole days on UTC dates (never adding 24 hours to
 * a local time), so a daylight-saving change never skips or repeats a day.
 */

/** Weeks the calendar shows: the current week and the 52 before it. */
export const WEEKS = 53;

/** How many days before today the posts are read from: every day the grid can show, and one more. */
export const LOOKBACK_DAYS = WEEKS * 7 + 1;

const DAY_MS = 86_400_000;
const KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The day number (days since 1970-01-01) of a local date's calendar day. */
export function dayNumber(d: Date): number {
	return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
}

/** `YYYY-MM-DD` of a day number. */
export function keyOf(day: number): string {
	return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** The day number of a `YYYY-MM-DD` key, or null when it isn't a real date. */
export function dayOfKey(key: string): number | null {
	const m = KEY.exec(key);
	if (!m) return null;
	const day = Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS;
	return keyOf(day) === key ? day : null;
}

/** A day number as a local Date at midnight (to format it in the reader's language). */
export function localDate(day: number): Date {
	const u = new Date(day * DAY_MS);
	return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate());
}

/** The weekday of a day number, as Date.getDay counts it (0 Sunday … 6 Saturday). */
export function weekdayOf(day: number): number {
	return new Date(day * DAY_MS).getUTCDay();
}

type WeekInfo = { firstDay?: number };
type WithWeekInfo = Intl.Locale & { getWeekInfo?: () => WeekInfo; weekInfo?: WeekInfo };

/**
 * The first day of the week (0 Sunday … 6 Saturday) for the app's language: what Intl says for
 * the reader's own regional form of it (the first of `languages`, the browser's, in that
 * language: en-GB starts on Monday), else for the language alone; Saturday for Arabic and Sunday
 * for English where Intl doesn't say.
 */
export function firstDayOfWeek(locale: Locale, languages: readonly string[] = []): number {
	const own = languages.find((l) => l.split('-')[0].toLowerCase() === locale);
	for (const tag of own ? [own, locale] : [locale]) {
		try {
			const l = new Intl.Locale(tag) as WithWeekInfo;
			const first = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay;
			// Intl counts 1 Monday … 7 Sunday
			if (Number.isInteger(first) && first! >= 1 && first! <= 7) return first! % 7;
		} catch {
			// a tag Intl refuses: try the next
		}
	}
	return locale === 'ar' ? 6 : 0;
}

/** The day number the calendar starts on: the week start 52 weeks before today's week. */
export function calendarStart(today: number, firstDay: number): number {
	return today - ((weekdayOf(today) - firstDay + 7) % 7) - (WEEKS - 1) * 7;
}

/** A shade: 0 for no posts, 1 to 4 for more and more posts. */
export type Level = 0 | 1 | 2 | 3 | 4;

/**
 * A day's shade, relative to the member's busiest day (`max`): a member who posts 30 times a
 * day and one who posts once a week both use the whole scale. Up to 4 posts a day, each count
 * is its own shade.
 */
export function levelOf(n: number, max: number): Level {
	if (n <= 0 || max <= 0) return 0;
	if (max <= 4) return Math.min(n, 4) as Level;
	return Math.max(1, Math.min(4, Math.ceil((n * 4) / max))) as Level;
}

/** The posts a day counts to get each shade 1–4: `to` null means "and more". */
export function levelRanges(max: number): { level: Level; from: number; to: number | null }[] {
	if (max <= 4)
		return ([1, 2, 3, 4] as const).map((level) => ({
			level,
			from: level,
			to: level === 4 ? null : level
		}));
	return ([1, 2, 3, 4] as const).map((level) => ({
		level,
		from: Math.floor(((level - 1) * max) / 4) + 1,
		to: Math.floor((level * max) / 4)
	}));
}

export interface CalendarDay {
	/** `YYYY-MM-DD` */
	key: string;
	day: number;
	count: number;
	level: Level;
}

export interface MonthLabel {
	/** The month's first day (a day number), to name it. */
	first: number;
	/** The first week (column) it labels, and how many weeks it covers. */
	start: number;
	span: number;
}

export interface Calendar {
	/** WEEKS columns of 7 days, oldest first; days after today are null. */
	weeks: (CalendarDay | null)[][];
	/** Month names over the weeks: a month starts where a week holds its 1st. */
	months: MonthLabel[];
	/** Posts from the first day shown through today. */
	total: number;
	/** The most days in a row with posts, among the days shown. */
	longest: number;
	/**
	 * Days in a row with posts up to today; while today has none yet the run up to yesterday
	 * still counts (the day isn't over).
	 */
	current: number;
	/** The busiest day's posts. */
	max: number;
}

/**
 * The calendar for `today` (a day number) from posts per day (`counts`, by `YYYY-MM-DD`). Days
 * before the first shown are left out; a day after today (the server's date running ahead of
 * the reader's) counts on today.
 */
export function buildCalendar(
	counts: ReadonlyMap<string, number>,
	today: number,
	firstDay: number
): Calendar {
	const start = calendarStart(today, firstDay);
	const perDay = new Map<number, number>();
	for (const [key, n] of counts) {
		const day = dayOfKey(key);
		if (day === null || day < start || !(n > 0)) continue;
		const at = Math.min(day, today);
		perDay.set(at, (perDay.get(at) ?? 0) + n);
	}
	let max = 0;
	let total = 0;
	for (const n of perDay.values()) {
		max = Math.max(max, n);
		total += n;
	}
	let longest = 0;
	let run = 0;
	for (let d = start; d <= today; d++) {
		run = perDay.has(d) ? run + 1 : 0;
		longest = Math.max(longest, run);
	}
	let current = 0;
	for (let d = perDay.has(today) ? today : today - 1; d >= start && perDay.has(d); d--) current++;

	const weeks: (CalendarDay | null)[][] = [];
	const months: MonthLabel[] = [];
	for (let w = 0; w < WEEKS; w++) {
		const week: (CalendarDay | null)[] = [];
		for (let i = 0; i < 7; i++) {
			const day = start + w * 7 + i;
			const count = perDay.get(day) ?? 0;
			week.push(day > today ? null : { key: keyOf(day), day, count, level: levelOf(count, max) });
		}
		weeks.push(week);
		// the month of the week's last day: a new one when this week holds its 1st
		const last = new Date((start + w * 7 + 6) * DAY_MS);
		const first = Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), 1) / DAY_MS;
		const prev = months.at(-1);
		if (prev && prev.first === first) prev.span++;
		else months.push({ first, start: w, span: 1 });
	}
	return { weeks, months, total, longest, current, max };
}
