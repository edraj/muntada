import { describe, it, expect } from 'vitest';
import {
	dateTimeFormat,
	formatDateTime,
	formatNumber,
	formatRelative,
	formatShortDate,
	numberFormat,
	pickText
} from './format';

describe('format', () => {
	it('formatNumber uses Western digits in ar', () => {
		expect(formatNumber(1234, 'ar')).toMatch(/^[0-9,٬.]+$/);
		expect(formatNumber(1234, 'en')).toBe('1,234');
	});
	it('pickText falls back to the other language then empty', () => {
		expect(pickText({ ar: 'عام' }, 'en')).toBe('عام');
		expect(pickText({ en: 'a', ar: 'b' }, 'ar')).toBe('b');
		expect(pickText({}, 'en')).toBe('');
	});
	it('formatRelative renders minutes ago', () => {
		const now = new Date('2026-01-01T12:00:00');
		const d = new Date(now.getTime() - 5 * 60_000);
		expect(formatRelative(d, 'en', now)).toMatch(/5 minutes ago/);
		expect(formatRelative(d, 'ar', now)).toMatch(/^[^٠-٩]*5[^٠-٩]*$/);
	});
	it('formatShortDate gives month and day, with the year only for another year', () => {
		const d = new Date(2026, 10, 10);
		expect(formatShortDate(d, 'en', new Date(2026, 10, 21))).toBe('Nov 10');
		expect(formatShortDate(d, 'en', new Date(2027, 0, 5))).toBe('Nov 10, 2026');
		expect(formatShortDate(d, 'ar', new Date(2026, 10, 21))).toBe(
			new Intl.DateTimeFormat('ar-u-nu-latn', { month: 'short', day: 'numeric' }).format(d)
		);
	});
});

describe('formatter reuse', () => {
	it('hands out one Intl formatter per locale and style', () => {
		expect(numberFormat('ar')).toBe(numberFormat('ar'));
		expect(numberFormat('ar')).not.toBe(numberFormat('en'));
		expect(dateTimeFormat('en')).toBe(dateTimeFormat('en'));
	});
	it('formats as a fresh formatter would', () => {
		const now = new Date('2026-11-17T12:00:00');
		expect(formatDateTime(now, 'en')).toBe(
			new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(now)
		);
		expect(formatNumber(12345, 'ar')).toBe(new Intl.NumberFormat('ar-u-nu-latn').format(12345));
		expect(formatShortDate(new Date('2025-03-01T00:00:00'), 'en', now)).toBe('Mar 1, 2025');
		expect(formatShortDate(new Date('2026-03-01T00:00:00'), 'en', now)).toBe('Mar 1');
	});
});
