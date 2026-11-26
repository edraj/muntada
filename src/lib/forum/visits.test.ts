// What you missed's visits (round 3): a new visit starts after VISIT_GAP_MS without any tab, its
// last visit is the old seenAt, reloads and other tabs within the gap go on with the same visit,
// the window is capped at 30 days from the visit's start, and the banner waits six hours.
import { describe, expect, it } from 'vitest';
import {
	BANNER_AFTER_MS,
	SEEN_EVERY_MS,
	VISIT_GAP_MS,
	WINDOW_MAX_MS,
	arrive,
	bannerDue,
	missedFrom,
	parseVisit,
	visitKey,
	windowCapped,
	type Visit
} from './visits';

const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('the visit record', () => {
	it('is kept per account', () => {
		expect(visitKey('bob')).toBe('montada:visit:bob');
		expect(visitKey('سعيد_1')).toBe('montada:visit:سعيد_1');
	});

	it('refreshes well inside the gap', () => {
		expect(SEEN_EVERY_MS * 5).toBeLessThanOrEqual(VISIT_GAP_MS);
	});

	it('reads back what it wrote, and nothing from a malformed one', () => {
		const v: Visit = { seenAt: T0, visitStart: T0 - HOUR, lastVisit: T0 - DAY, dismissed: true };
		expect(parseVisit(JSON.stringify(v))).toEqual(v);
		expect(parseVisit(null)).toBeNull();
		expect(parseVisit('')).toBeNull();
		expect(parseVisit('{oops')).toBeNull();
		expect(parseVisit('42')).toBeNull();
		expect(parseVisit(JSON.stringify({ seenAt: 'x', visitStart: T0 }))).toBeNull();
		expect(parseVisit(JSON.stringify({ seenAt: T0 }))).toBeNull();
		// a last visit that isn't before the visit's start is none
		expect(
			parseVisit(JSON.stringify({ seenAt: T0, visitStart: T0, lastVisit: T0 + 1 }))?.lastVisit
		).toBeNull();
		expect(parseVisit(JSON.stringify({ seenAt: T0, visitStart: T0 }))).toEqual({
			seenAt: T0,
			visitStart: T0,
			lastVisit: null,
			dismissed: false
		});
	});
});

describe('arrive', () => {
	it('starts a first visit with no last visit', () => {
		expect(arrive(null, T0)).toEqual({
			seenAt: T0,
			visitStart: T0,
			lastVisit: null,
			dismissed: false
		});
	});

	it('goes on with the same visit within the gap (a reload, another tab, a tick)', () => {
		const v: Visit = { seenAt: T0, visitStart: T0 - HOUR, lastVisit: T0 - DAY, dismissed: true };
		const later = T0 + VISIT_GAP_MS - 1;
		expect(arrive(v, later)).toEqual({ ...v, seenAt: later });
	});

	it('starts a new visit after the gap: the old seenAt is its last visit', () => {
		const v: Visit = { seenAt: T0, visitStart: T0 - HOUR, lastVisit: T0 - DAY, dismissed: true };
		const next = T0 + VISIT_GAP_MS;
		expect(arrive(v, next)).toEqual({
			seenAt: next,
			visitStart: next,
			lastVisit: T0,
			dismissed: false
		});
		// the first visit's end is the second's last visit
		const second = arrive(arrive(null, T0), T0 + 2 * DAY);
		expect(second.lastVisit).toBe(T0);
	});

	it('a tab left open overnight starts a new visit when it ticks again', () => {
		let v = arrive(null, T0);
		for (let t = T0; t <= T0 + HOUR; t += SEEN_EVERY_MS) v = arrive(v, t);
		expect(v.lastVisit).toBeNull();
		const asleep = v.seenAt;
		v = arrive(v, asleep + 9 * HOUR);
		expect(v.lastVisit).toBe(asleep);
		expect(v.visitStart).toBe(asleep + 9 * HOUR);
	});

	it('takes a seenAt ahead of the clock as now (the clock was put back)', () => {
		const v: Visit = { seenAt: T0 + DAY, visitStart: T0, lastVisit: null, dismissed: false };
		expect(arrive(v, T0 + HOUR)).toEqual({ ...v, seenAt: T0 + HOUR });
	});
});

describe('the window and the banner', () => {
	const visit = (lastAgo: number, o: Partial<Visit> = {}): Visit => ({
		seenAt: T0,
		visitStart: T0,
		lastVisit: T0 - lastAgo,
		dismissed: false,
		...o
	});

	it('starts at the last visit, at most 30 days before the visit started', () => {
		expect(missedFrom(null)).toBeNull();
		expect(missedFrom(visit(0, { lastVisit: null }))).toBeNull();
		expect(missedFrom(visit(2 * DAY))?.getTime()).toBe(T0 - 2 * DAY);
		expect(missedFrom(visit(90 * DAY))?.getTime()).toBe(T0 - WINDOW_MAX_MS);
		expect(windowCapped(visit(2 * DAY))).toBe(false);
		expect(windowCapped(visit(90 * DAY))).toBe(true);
		expect(windowCapped(null)).toBe(false);
	});

	it('stays put for the whole visit (the start, not the clock, caps it)', () => {
		const v = visit(40 * DAY, { seenAt: T0 + 5 * HOUR });
		expect(missedFrom(arrive(v, T0 + 5 * HOUR + 10 * 60_000))?.getTime()).toBe(T0 - WINDOW_MAX_MS);
	});

	it('shows the banner only after six hours away, and not once hidden', () => {
		expect(BANNER_AFTER_MS).toBe(6 * HOUR);
		expect(bannerDue(null)).toBe(false);
		expect(bannerDue(visit(0, { lastVisit: null }))).toBe(false);
		expect(bannerDue(visit(6 * HOUR - 1))).toBe(false);
		expect(bannerDue(visit(6 * HOUR))).toBe(true);
		expect(bannerDue(visit(3 * DAY))).toBe(true);
		expect(bannerDue(visit(3 * DAY, { dismissed: true }))).toBe(false);
		// judged on the gap at the visit's start, not on a moving clock
		const short = visit(HOUR);
		expect(bannerDue(arrive(short, T0 + 10 * 60_000))).toBe(false);
	});
});
