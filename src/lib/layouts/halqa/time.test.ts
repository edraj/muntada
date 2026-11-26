import { describe, expect, it } from 'vitest';
import { clockTime, dayLabel, daysBetween, sameDay, shortWhen } from './time';

const now = new Date(2026, 11, 3, 14, 30); // Thursday 3 December 2026, 14:30 local
const ago = (ms: number) => new Date(now.getTime() - ms);
const MIN = 60_000;
const HOUR = 60 * MIN;

describe('shortWhen', () => {
	it('says "now" under a minute, then minutes and hours the same day', () => {
		expect(shortWhen(ago(20_000), 'en', now, 'now')).toBe('now');
		expect(shortWhen(ago(4 * MIN), 'en', now, 'now')).toBe('4m');
		expect(shortWhen(ago(59 * MIN), 'en', now, 'now')).toBe('59m');
		expect(shortWhen(ago(2 * HOUR), 'en', now, 'now')).toBe('2h');
	});

	it('says Yesterday, then the weekday within the week, then the date', () => {
		expect(shortWhen(new Date(2026, 11, 2, 23, 0), 'en', now, 'now')).toBe('Yesterday');
		expect(shortWhen(new Date(2026, 10, 30, 9, 0), 'en', now, 'now')).toBe('Mon');
		expect(shortWhen(new Date(2026, 10, 10, 9, 0), 'en', now, 'now')).toBe('Nov 10');
		expect(shortWhen(new Date(2025, 10, 10, 9, 0), 'en', now, 'now')).toMatch(/2025/);
	});

	it('keeps Western digits in Arabic', () => {
		const s = shortWhen(ago(4 * MIN), 'ar', now, 'الآن');
		expect(s).toContain('4');
		expect(s).not.toMatch(/[٠-٩]/);
		expect(shortWhen(ago(10_000), 'ar', now, 'الآن')).toBe('الآن');
		expect(shortWhen(new Date(2026, 11, 2, 9, 0), 'ar', now, 'الآن')).toBe('أمس');
	});

	it('never goes negative for a time a little ahead of the clock', () => {
		expect(shortWhen(new Date(now.getTime() + 5_000), 'en', now, 'now')).toBe('now');
	});
});

describe('days', () => {
	it('counts local days, not 24-hour spans', () => {
		expect(daysBetween(new Date(2026, 11, 2, 23, 59), new Date(2026, 11, 3, 0, 1))).toBe(1);
		expect(daysBetween(new Date(2026, 11, 3, 0, 1), new Date(2026, 11, 3, 23, 59))).toBe(0);
		expect(sameDay(new Date(2026, 11, 3, 1), new Date(2026, 11, 3, 22))).toBe(true);
		expect(sameDay(new Date(2026, 11, 2, 22), new Date(2026, 11, 3, 1))).toBe(false);
	});

	it('labels the separators Today, Yesterday, else the date', () => {
		expect(dayLabel(ago(HOUR), 'en', now)).toBe('Today');
		expect(dayLabel(new Date(2026, 11, 2, 9), 'en', now)).toBe('Yesterday');
		expect(dayLabel(new Date(2026, 10, 30, 9), 'en', now)).toBe('Monday, November 30');
		expect(dayLabel(new Date(2025, 10, 30, 9), 'en', now)).toContain('2025');
		expect(dayLabel(ago(HOUR), 'ar', now)).toBe('اليوم');
	});

	it("writes a message's clock time", () => {
		expect(clockTime(new Date(2026, 11, 3, 9, 40), 'en')).toMatch(/09:40/);
		expect(clockTime(new Date(2026, 11, 3, 9, 40), 'ar')).toMatch(/09:40/);
	});
});
