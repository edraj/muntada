/*
 * Halqa's times, as a messenger writes them: a conversation row's "4m", "2h", "Yesterday"; a
 * message's clock time ("09:40"); the day separators between messages ("Today", "Yesterday", the
 * date). Western digits in Arabic (`ar-u-nu-latn`), as everywhere in the app. Pure.
 */
import { formatShortDate } from '$lib/format';
import type { Locale } from '$lib/model/types';

const tag = (l: Locale) => (l === 'ar' ? 'ar-u-nu-latn' : 'en');

/** Formatters are built once per locale and style (a list formats one time per row). */
const kept = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>();
function keep<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>(
	key: string,
	make: () => T
): T {
	let f = kept.get(key) as T | undefined;
	if (!f) {
		f = make();
		kept.set(key, f);
	}
	return f;
}

const unit = (l: Locale, u: 'minute' | 'hour') =>
	keep(
		`u|${l}|${u}`,
		() => new Intl.NumberFormat(tag(l), { style: 'unit', unit: u, unitDisplay: 'narrow' })
	);
const relative = (l: Locale) =>
	keep(`r|${l}`, () => new Intl.RelativeTimeFormat(tag(l), { numeric: 'auto' }));
const weekday = (l: Locale) =>
	keep(`w|${l}`, () => new Intl.DateTimeFormat(tag(l), { weekday: 'short' }));
const clock = (l: Locale) =>
	keep(`c|${l}`, () => new Intl.DateTimeFormat(tag(l), { hour: '2-digit', minute: '2-digit' }));
const longDay = (l: Locale, year: boolean) =>
	keep(
		`d|${l}|${year}`,
		() =>
			new Intl.DateTimeFormat(tag(l), {
				weekday: 'long',
				day: 'numeric',
				month: 'long',
				...(year ? { year: 'numeric' as const } : {})
			})
	);

/** Midnight (local) of `d`'s day. */
function dayStart(d: Date): number {
	return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Whole local days from `d`'s day to `now`'s (0: the same day, 1: yesterday). */
export function daysBetween(d: Date, now: Date): number {
	// rounded: a day across a daylight-saving change is 23 or 25 hours
	return Math.round((dayStart(now) - dayStart(d)) / 86_400_000);
}

/** Whether `a` and `b` fall on the same local day. */
export function sameDay(a: Date, b: Date): boolean {
	return daysBetween(a, b) === 0;
}

/** "Yesterday" / "today" with a capital where the language has one ("أمس" stays as it is). */
function capital(s: string, l: Locale): string {
	return l === 'en' ? s.charAt(0).toLocaleUpperCase('en') + s.slice(1) : s;
}

/**
 * A conversation row's time: under a minute `now` (the word passed in), then "4m", "2h" (the same
 * day), "Yesterday", the weekday within the week, else the short date ("Nov 10", with the year when
 * not this year's).
 */
export function shortWhen(d: Date, locale: Locale, now: Date, justNow: string): string {
	const secs = Math.max(0, Math.floor((now.getTime() - d.getTime()) / 1000));
	const days = daysBetween(d, now);
	if (secs < 60) return justNow;
	if (secs < 3600) return unit(locale, 'minute').format(Math.floor(secs / 60));
	if (days <= 0) return unit(locale, 'hour').format(Math.floor(secs / 3600));
	if (days === 1) return capital(relative(locale).format(-1, 'day'), locale);
	if (days < 7) return weekday(locale).format(d);
	return formatShortDate(d, locale, now);
}

/** A message's clock time ("09:40", or the locale's own form). */
export function clockTime(d: Date, locale: Locale): string {
	return clock(locale).format(d);
}

/**
 * A day separator: "Today", "Yesterday", else the date ("Monday, December 1"; with the year
 * when not this year's).
 */
export function dayLabel(d: Date, locale: Locale, now: Date): string {
	const days = daysBetween(d, now);
	if (days === 0) return capital(relative(locale).format(0, 'day'), locale);
	if (days === 1) return capital(relative(locale).format(-1, 'day'), locale);
	return longDay(locale, d.getFullYear() !== now.getFullYear()).format(d);
}
