import { describe, expect, it } from 'vitest';
import {
	LOOKBACK_DAYS,
	WEEKS,
	buildCalendar,
	calendarStart,
	dayNumber,
	dayOfKey,
	firstDayOfWeek,
	keyOf,
	levelOf,
	levelRanges,
	localDate,
	weekdayOf
} from './activity';

const day = (key: string) => dayOfKey(key)!;
const counts = (m: Record<string, number>) => new Map(Object.entries(m));

describe('day numbers and keys', () => {
	it('round-trip a date, and refuse what is not one', () => {
		expect(keyOf(day('2026-03-12'))).toBe('2026-03-12');
		expect(day('1970-01-01')).toBe(0);
		expect(dayOfKey('2026-02-30')).toBeNull();
		expect(dayOfKey('2026-3-12')).toBeNull();
		expect(dayOfKey('2026-03-12T00:00:00')).toBeNull();
		expect(dayOfKey('')).toBeNull();
	});

	it('take the local calendar date, whatever the hour', () => {
		expect(keyOf(dayNumber(new Date(2026, 2, 12, 0, 0, 1)))).toBe('2026-03-12');
		expect(keyOf(dayNumber(new Date(2026, 2, 12, 23, 59, 59)))).toBe('2026-03-12');
		expect(localDate(day('2026-03-12'))).toEqual(new Date(2026, 2, 12));
	});

	it('count whole days across a daylight-saving change', () => {
		// Europe and the US change their clocks in March and October/November
		expect(day('2026-03-30') - day('2026-03-28')).toBe(2);
		expect(day('2026-11-02') - day('2026-10-31')).toBe(2);
	});

	it('know the weekday', () => {
		expect(weekdayOf(day('2026-12-10'))).toBe(4); // a Thursday
		expect(weekdayOf(day('2026-12-12'))).toBe(6); // a Saturday
		expect(weekdayOf(day('2026-12-13'))).toBe(0); // a Sunday
	});
});

describe('firstDayOfWeek', () => {
	it('Saturday for Arabic, Sunday for English', () => {
		expect(firstDayOfWeek('ar')).toBe(6);
		expect(firstDayOfWeek('en')).toBe(0);
	});

	it('follows Intl for the reader’s own regional form of the app’s language', () => {
		expect(firstDayOfWeek('en', ['en-GB', 'ar-IQ'])).toBe(1); // Monday
		expect(firstDayOfWeek('ar', ['en-GB', 'ar-MA'])).toBe(1);
		expect(firstDayOfWeek('ar', ['ar-IQ'])).toBe(6);
		// a language the app isn't in says nothing
		expect(firstDayOfWeek('en', ['fr-FR'])).toBe(0);
	});

	it('falls back when the tag is refused', () => {
		expect(firstDayOfWeek('ar', ['ar-!!'])).toBe(6);
	});
});

describe('calendarStart', () => {
	it('is the week start 52 weeks before today’s week', () => {
		const today = day('2026-12-10'); // Thursday
		// Sunday weeks: today's week began Sunday 2026-12-06
		expect(keyOf(calendarStart(today, 0))).toBe(keyOf(day('2026-12-06') - 52 * 7));
		// Saturday weeks: Saturday 2026-12-05
		expect(keyOf(calendarStart(today, 6))).toBe(keyOf(day('2026-12-05') - 52 * 7));
		// a Saturday is its own week's start when weeks start on Saturday
		expect(calendarStart(day('2026-12-12'), 6)).toBe(day('2026-12-12') - 52 * 7);
	});

	it('is within the days the posts are read for', () => {
		for (let first = 0; first < 7; first++)
			for (let t = 0; t < 7; t++) {
				const today = day('2026-12-06') + t;
				expect(today - calendarStart(today, first)).toBeLessThan(LOOKBACK_DAYS);
			}
	});
});

describe('levels', () => {
	it('gives each count its own shade up to 4 a day', () => {
		expect([0, 1, 2, 3].map((n) => levelOf(n, 3))).toEqual([0, 1, 2, 3]);
		expect(levelOf(4, 4)).toBe(4);
	});

	it('scales to the busiest day above that', () => {
		expect([1, 2, 3, 4, 5, 6].map((n) => levelOf(n, 6))).toEqual([1, 2, 2, 3, 4, 4]);
		expect(levelOf(1, 100)).toBe(1);
		expect(levelOf(100, 100)).toBe(4);
		expect(levelOf(0, 100)).toBe(0);
	});

	it('names the counts of each shade, matching levelOf', () => {
		expect(levelRanges(2)).toEqual([
			{ level: 1, from: 1, to: 1 },
			{ level: 2, from: 2, to: 2 },
			{ level: 3, from: 3, to: 3 },
			{ level: 4, from: 4, to: null }
		]);
		for (const max of [5, 6, 7, 9, 13, 40]) {
			const ranges = levelRanges(max);
			expect(ranges[0].from).toBe(1);
			expect(ranges[3].to).toBe(max);
			for (const r of ranges)
				for (let n = r.from; n <= r.to!; n++) expect(levelOf(n, max), `${n}/${max}`).toBe(r.level);
			for (let i = 1; i < 4; i++) expect(ranges[i].from).toBe(ranges[i - 1].to! + 1);
		}
	});
});

describe('buildCalendar', () => {
	const today = day('2026-12-10'); // Thursday

	it('is 53 weeks of 7 days, oldest first, the days after today left empty', () => {
		const cal = buildCalendar(new Map(), today, 0);
		expect(cal.weeks).toHaveLength(WEEKS);
		for (const w of cal.weeks) expect(w).toHaveLength(7);
		expect(cal.weeks[0][0]!.key).toBe(keyOf(calendarStart(today, 0)));
		const last = cal.weeks[WEEKS - 1];
		// Sunday 6 … Thursday 10, then Friday and Saturday to come
		expect(last.map((d) => d?.key ?? null)).toEqual([
			'2026-12-06',
			'2026-12-07',
			'2026-12-08',
			'2026-12-09',
			'2026-12-10',
			null,
			null
		]);
		expect(cal.total).toBe(0);
		expect(cal.longest).toBe(0);
		expect(cal.current).toBe(0);
	});

	it('starts each week on the given day', () => {
		const cal = buildCalendar(new Map(), today, 6);
		expect(cal.weeks.every((w) => weekdayOf(w[0]!.day) === 6)).toBe(true);
		expect(cal.weeks[WEEKS - 1].map((d) => d?.key ?? null)).toEqual([
			'2026-12-05',
			'2026-12-06',
			'2026-12-07',
			'2026-12-08',
			'2026-12-09',
			'2026-12-10',
			null
		]);
	});

	it('counts and shades each day, and totals the days shown', () => {
		const cal = buildCalendar(
			counts({ '2026-12-10': 2, '2026-12-01': 8, '2026-03-12': 3, '2026-02-30': 9 }),
			today,
			0
		);
		const all = cal.weeks.flat();
		const at = (k: string) => all.find((d) => d?.key === k)!;
		expect(at('2026-12-10')).toMatchObject({ count: 2, level: 1 });
		expect(at('2026-12-01')).toMatchObject({ count: 8, level: 4 });
		expect(at('2026-03-12')).toMatchObject({ count: 3, level: 2 });
		expect(at('2026-03-13')).toMatchObject({ count: 0, level: 0 });
		expect(cal.total).toBe(13);
		expect(cal.max).toBe(8);
	});

	it('leaves out days before the first shown, and counts days after today on today', () => {
		const first = keyOf(calendarStart(today, 0));
		const before = keyOf(calendarStart(today, 0) - 1);
		const cal = buildCalendar(counts({ [before]: 5, [first]: 1, '2026-12-11': 2 }), today, 0);
		expect(cal.total).toBe(3);
		expect(cal.weeks[0][0]!.count).toBe(1);
		expect(cal.weeks[WEEKS - 1][4]).toMatchObject({ key: '2026-12-10', count: 2 });
	});

	it('finds the longest streak and the current one', () => {
		const cal = buildCalendar(
			counts({
				// 4 days in a row in March
				'2026-03-01': 1,
				'2026-03-02': 1,
				'2026-03-03': 2,
				'2026-03-04': 1,
				// then up to today: 8, 9, 10
				'2026-12-08': 1,
				'2026-12-09': 1,
				'2026-12-10': 1
			}),
			today,
			0
		);
		expect(cal.longest).toBe(4);
		expect(cal.current).toBe(3);
	});

	it('keeps the current streak through a today without posts yet, and ends it after a day without', () => {
		const yesterday = buildCalendar(counts({ '2026-12-08': 1, '2026-12-09': 4 }), today, 0);
		expect(yesterday.current).toBe(2);
		expect(yesterday.longest).toBe(2);
		const gap = buildCalendar(counts({ '2026-12-07': 1, '2026-12-08': 1 }), today, 0);
		expect(gap.current).toBe(0);
		expect(gap.longest).toBe(2);
	});

	it('names a month over the weeks that hold it, starting where its 1st is', () => {
		const cal = buildCalendar(new Map(), today, 0);
		expect(cal.months.reduce((n, m) => n + m.span, 0)).toBe(WEEKS);
		for (const [i, m] of cal.months.entries()) {
			expect(m.start).toBe(i ? cal.months[i - 1].start + cal.months[i - 1].span : 0);
			// the 1st of each month after the first is in the week the label starts on
			if (i) {
				const week = cal.weeks[m.start].map((d, r) => d?.day ?? cal.weeks[m.start][0]!.day + r);
				expect(week).toContain(m.first);
			}
		}
		expect(keyOf(cal.months.at(-1)!.first)).toBe('2026-12-01');
		// a year of months (the first only partly shown)
		expect(cal.months.length).toBeGreaterThanOrEqual(12);
		expect(cal.months.length).toBeLessThanOrEqual(14);
	});
});
