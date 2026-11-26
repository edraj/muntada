// The member's visits in this browser (round 3): the first sync starts a visit, a reload or
// another tab within the gap goes on with it, each tab in view ticks and refreshes the shared
// record (a hidden one doesn't), a tab shown again or woken after the gap starts a new one, the other tabs follow its writes,
// dismissing is for the visit and every tab, and visitors (or a sign-out) have none.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEEN_EVERY_MS, VISIT_GAP_MS, parseVisit, visitKey } from '$lib/forum/visits';
import { Visits } from './visits.svelte';

const T0 = new Date('2026-12-01T09:00:00Z').getTime();
const HOUR = 3_600_000;
const KEY = visitKey('bob');
const stored = () => parseVisit(localStorage.getItem(KEY));

let visibility = 'visible';
const setVisibility = (v: string) => {
	visibility = v;
	document.dispatchEvent(new Event('visibilitychange'));
};

let tabs: Visits[] = [];
const tab = () => {
	const v = new Visits();
	tabs.push(v);
	return v;
};

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(T0);
	localStorage.clear();
	visibility = 'visible';
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

afterEach(() => {
	for (const t of tabs) t.sync(null);
	tabs = [];
	vi.useRealTimers();
});

describe('Visits', () => {
	it('starts a first visit, with nothing to show', () => {
		const v = tab();
		v.sync('bob');
		expect(v.current).toEqual({ seenAt: T0, visitStart: T0, lastVisit: null, dismissed: false });
		expect(stored()?.seenAt).toBe(T0);
	});

	it('goes on with the same visit on a reload within the gap', () => {
		tab().sync('bob');
		vi.setSystemTime(T0 + 10 * 60_000);
		const reloaded = tab();
		reloaded.sync('bob');
		expect(reloaded.current?.visitStart).toBe(T0);
		expect(reloaded.current?.lastVisit).toBeNull();
	});

	it('starts a new visit after the gap, from the last seenAt the ticks kept', () => {
		const first = tab();
		first.sync('bob');
		vi.advanceTimersByTime(SEEN_EVERY_MS * 4);
		const lastSeen = T0 + SEEN_EVERY_MS * 4;
		expect(stored()?.seenAt).toBe(lastSeen);
		first.sync(null); // the tab closes
		vi.setSystemTime(lastSeen + 8 * HOUR);
		const next = tab();
		next.sync('bob');
		expect(next.current).toEqual({
			seenAt: lastSeen + 8 * HOUR,
			visitStart: lastSeen + 8 * HOUR,
			lastVisit: lastSeen,
			dismissed: false
		});
	});

	it('a tab shown again after the gap starts a new visit; the other tabs follow', () => {
		const a = tab();
		const b = tab();
		a.sync('bob');
		b.sync('bob');
		a.dismiss();
		expect(a.current?.dismissed).toBe(true);
		// b hears of a's write
		window.dispatchEvent(
			new StorageEvent('storage', { key: KEY, newValue: localStorage.getItem(KEY) })
		);
		expect(b.current?.dismissed).toBe(true);

		setVisibility('hidden');
		vi.setSystemTime(T0 + VISIT_GAP_MS + HOUR); // asleep: no tick ran
		setVisibility('visible');
		expect(a.current?.lastVisit).toBe(T0);
		expect(a.current?.dismissed).toBe(false);
		expect(stored()?.visitStart).toBe(T0 + VISIT_GAP_MS + HOUR);
	});

	it('a tab left in the background keeps nothing going: back in view after the gap, a new visit', () => {
		const v = tab();
		v.sync('bob');
		setVisibility('hidden');
		vi.advanceTimersByTime(VISIT_GAP_MS + SEEN_EVERY_MS * 2); // the ticks ran, hidden
		expect(stored()?.seenAt).toBe(T0);
		setVisibility('visible');
		expect(v.current?.lastVisit).toBe(T0);
		expect(v.current?.visitStart).toBe(T0 + VISIT_GAP_MS + SEEN_EVERY_MS * 2);
	});

	it('a tab in view keeps the visit going', () => {
		const v = tab();
		v.sync('bob');
		vi.advanceTimersByTime(VISIT_GAP_MS * 3);
		expect(v.current?.visitStart).toBe(T0);
		expect(v.current?.lastVisit).toBeNull();
	});

	it('moves current only when something shown changes', () => {
		const v = tab();
		v.sync('bob');
		const first = v.current;
		vi.advanceTimersByTime(SEEN_EVERY_MS);
		expect(v.current).toBe(first);
		expect(stored()?.seenAt).toBe(T0 + SEEN_EVERY_MS);
	});

	it('keeps each account apart, and has nothing for a visitor', () => {
		const v = tab();
		v.sync('bob');
		v.sync(null);
		expect(v.current).toBeNull();
		v.sync('ann');
		expect(localStorage.getItem(visitKey('ann'))).not.toBeNull();
		expect(v.current?.lastVisit).toBeNull();
		// a sign-out stops the ticks
		v.sync(null);
		const before = localStorage.getItem(visitKey('ann'));
		vi.advanceTimersByTime(SEEN_EVERY_MS * 3);
		expect(localStorage.getItem(visitKey('ann'))).toBe(before);
	});

	it('works without storage, as a first visit in each tab', () => {
		const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		try {
			const v = tab();
			v.sync('bob');
			expect(v.current?.lastVisit).toBeNull();
			vi.advanceTimersByTime(SEEN_EVERY_MS);
			v.dismiss();
			expect(v.current?.lastVisit).toBeNull();
		} finally {
			get.mockRestore();
			set.mockRestore();
		}
	});
});
