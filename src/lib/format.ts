import type { I18nText, Locale } from './model/types';

const tag = (l: Locale) => (l === 'ar' ? 'ar-u-nu-latn' : 'en');

// Building an Intl formatter costs 10–40 µs, using one about 1 µs: list rows and posts format
// several values each, so every formatter is built once per locale and style and kept.
const formatters = new Map<string, unknown>();
function kept<T>(key: string, make: () => T): T {
	let f = formatters.get(key) as T | undefined;
	if (!f) {
		f = make();
		formatters.set(key, f);
	}
	return f;
}

export const numberFormat = (l: Locale) => kept(`n|${l}`, () => new Intl.NumberFormat(tag(l)));

/** Date and time, medium date and short time ("Nov 17, 2026, 12:00 PM"). */
export const dateTimeFormat = (l: Locale) =>
	kept(
		`dt|${l}`,
		() => new Intl.DateTimeFormat(tag(l), { dateStyle: 'medium', timeStyle: 'short' })
	);

export function formatNumber(n: number, locale: Locale): string {
	return numberFormat(locale).format(n);
}

export function formatDateTime(d: Date, locale: Locale): string {
	return dateTimeFormat(locale).format(d);
}

export function pickText(t: I18nText, locale: Locale): string {
	const other: Locale = locale === 'ar' ? 'en' : 'ar';
	return t[locale] || t[other] || '';
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
	['year', 365 * 86400],
	['month', 30 * 86400],
	['week', 7 * 86400],
	['day', 86400],
	['hour', 3600],
	['minute', 60],
	['second', 1]
];

export function formatRelative(d: Date, locale: Locale, now: Date = new Date()): string {
	const rtf = kept(
		`rt|${locale}`,
		() => new Intl.RelativeTimeFormat(tag(locale), { numeric: 'auto' })
	);
	const diff = Math.round((d.getTime() - now.getTime()) / 1000);
	const abs = Math.abs(diff);
	for (const [unit, secs] of UNITS) {
		if (abs >= secs) return rtf.format(Math.trunc(diff / secs), unit);
	}
	return rtf.format(0, 'second');
}

/** "Nov 10": month and day, with the year added when `d` is not in `now`'s year. */
export function formatShortDate(d: Date, locale: Locale, now: Date = new Date()): string {
	const sameYear = d.getFullYear() === now.getFullYear();
	return kept(
		`sd|${locale}|${sameYear}`,
		() =>
			new Intl.DateTimeFormat(tag(locale), {
				month: 'short',
				day: 'numeric',
				...(sameYear ? {} : { year: 'numeric' as const })
			})
	).format(d);
}
