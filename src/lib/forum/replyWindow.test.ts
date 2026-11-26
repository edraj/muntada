import { describe, expect, it } from 'vitest';
import {
	FIRST_WINDOW,
	earlierCount,
	hasLater,
	jumpStep,
	laterCount,
	laterThanShown,
	loadEarlier,
	loadLater,
	pageFailed,
	pagesToRetry,
	placeWindow,
	windowPages,
	type JumpInput
} from './replyWindow';

describe('reply window', () => {
	it('starts at the first page and grows contiguously both ways', () => {
		expect(windowPages(FIRST_WINDOW)).toEqual([0]);
		const w = loadLater(loadLater(FIRST_WINDOW));
		expect(windowPages(w)).toEqual([0, 1, 2]);
		expect(windowPages(loadEarlier({ start: 7, end: 9 }))).toEqual([6, 7, 8]);
		expect(loadEarlier(FIRST_WINDOW)).toEqual(FIRST_WINDOW);
	});

	it('jumping to a deep page mounts a window that starts AT that page, not pages 0..p', () => {
		const w = placeWindow(FIRST_WINDOW, 150);
		expect(windowPages(w)).toEqual([150, 151]);
		expect(earlierCount(w, 20)).toBe(3000);
	});

	it('keeps a loaded window that already covers the target page and the next one', () => {
		expect(placeWindow({ start: 0, end: 4 }, 2)).toEqual({ start: 0, end: 4 });
		expect(placeWindow({ start: 0, end: 3 }, 2)).toEqual({ start: 2, end: 4 });
		expect(placeWindow({ start: 5, end: 8 }, 3)).toEqual({ start: 3, end: 5 });
	});

	it('knows what lies beyond the window', () => {
		const w = { start: 2, end: 4 };
		expect(hasLater(w, 100, 20)).toBe(true);
		expect(laterCount(w, 100, 20)).toBe(20);
		expect(hasLater(w, 80, 20)).toBe(false);
		expect(laterCount(w, 70, 20)).toBe(0);
		expect(earlierCount(w, 20)).toBe(40);
	});
});

describe('jumpStep', () => {
	const base: JumpInput = {
		phase: null,
		found: false,
		firstLoaded: true,
		windowLoading: false
	};

	it('scrolls once the target is on screen, then stays put', () => {
		expect(jumpStep({ ...base, found: true })).toBe('scroll');
		expect(jumpStep({ ...base, found: true, phase: 'loading' })).toBe('scroll');
		expect(jumpStep({ ...base, found: true, phase: 'done' })).toBe('idle');
	});

	it('waits for the first page before locating (the target may be on it)', () => {
		expect(jumpStep({ ...base, firstLoaded: false })).toBe('wait');
		expect(jumpStep(base)).toBe('locate');
		expect(jumpStep({ ...base, phase: 'locating' })).toBe('idle');
	});

	it('only gives up after the placed window finished loading without the target', () => {
		expect(jumpStep({ ...base, phase: 'loading', windowLoading: true })).toBe('wait');
		expect(jumpStep({ ...base, phase: 'loading', windowLoading: false })).toBe('missing');
		expect(jumpStep({ ...base, phase: 'missing' })).toBe('idle');
	});

	it('a deep but existing reply is placed, never reported missing up front', () => {
		// locateReply found it on page 400: the window moves there and loads; nothing caps p.
		const w = placeWindow(FIRST_WINDOW, 400);
		expect(windowPages(w)).toEqual([400, 401]);
		expect(jumpStep({ ...base, phase: 'loading', windowLoading: true })).toBe('wait');
		expect(jumpStep({ ...base, phase: 'loading', found: true })).toBe('scroll');
	});
});

describe('"Load more" over a window with a missing page', () => {
	const ok = { data: ['r'], error: null, loading: false };
	const failed = { data: undefined, error: new Error('down'), loading: false };
	const retrying = { data: undefined, error: new Error('down'), loading: true };
	const loading = { data: undefined, error: null, loading: true };

	it('pagesToRetry: the missing pages after the shown ones that are not loading already', () => {
		expect(pagesToRetry([ok, failed], 1)).toEqual([failed]);
		expect(pagesToRetry([ok, retrying], 1)).toEqual([]);
		expect(pagesToRetry([ok, loading, failed], 1)).toEqual([failed]);
		// no gap: nothing to retry (Load more grows the window instead)
		expect(pagesToRetry([ok, ok], 2)).toEqual([]);
	});

	it('laterThanShown: "N left" counts from the last shown page, not from the window\'s end', () => {
		// pages 2..4 in the window, only 2 and 3 shown (4 failed); 120 replies: page 4's 20 and
		// page 5's 20 are left, where the window's end would say 20
		expect(laterThanShown({ start: 2, end: 5 }, 2, 120, 20)).toBe(40);
		expect(laterCount({ start: 2, end: 5 }, 120, 20)).toBe(20);
		// nothing missing: the same as laterCount
		expect(laterThanShown({ start: 2, end: 4 }, 2, 100, 20)).toBe(
			laterCount({ start: 2, end: 4 }, 100, 20)
		);
	});

	it('pageFailed: failed and not loading again (a retry in flight is still a wait)', () => {
		expect(pageFailed(failed)).toBe(true);
		expect(pageFailed(retrying)).toBe(false);
		expect(pageFailed(loading)).toBe(false);
		expect(pageFailed(ok)).toBe(false);
		// stale data with a failed refresh still shows: not failed
		expect(pageFailed({ data: ['r'], error: new Error('down'), loading: false })).toBe(false);
	});
});
