import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layoutReplies } from '$lib/forum/conversations';
import { at, r } from '$lib/forum/conversations.testkit';
import { FIRST_WINDOW } from '$lib/forum/replyWindow';
import type { ReadRecord } from '$lib/model/types';
import {
	fitWindow,
	halfVisible,
	hiddenBefore,
	jkMove,
	jumpPlace,
	leftThroughTop,
	locateReply,
	openingFor,
	openingWindow,
	passWatch,
	SEEN_AFTER_MS,
	windowView
} from './opening';

describe('openingWindow', () => {
	it('opens at the top with nothing folded when there is no first unread reply', () => {
		expect(openingWindow(null, 20)).toEqual({ window: FIRST_WINDOW, folded: 0, anchor: null });
	});

	it('opens on the page of the first unread reply, folding the replies before it', () => {
		const o = openingWindow(9, 20);
		expect(o.window).toEqual({ start: 0, end: 2 });
		expect(o.folded).toBe(9);
		expect(o.anchor).toBe(9);
	});

	it('starts the window at a later page when the first unread reply is on it', () => {
		const o = openingWindow(45, 20);
		expect(o.window).toEqual({ start: 2, end: 4 });
		expect(o.folded).toBe(45);
		expect(o.anchor).toBe(45);
	});

	it('anchors on the first reply when none was read, with nothing to fold', () => {
		expect(openingWindow(0, 20)).toEqual({ window: { start: 0, end: 2 }, folded: 0, anchor: 0 });
	});

	it('anchors on the first reply of a page at that page', () => {
		expect(openingWindow(40, 20).window).toEqual({ start: 2, end: 4 });
	});
});

describe('fitWindow', () => {
	it('drops pages past the last reply', () => {
		expect(fitWindow({ start: 0, end: 2 }, 12, 20)).toEqual({ start: 0, end: 1 });
		expect(fitWindow({ start: 2, end: 4 }, 46, 20)).toEqual({ start: 2, end: 3 });
	});

	it('keeps pages that hold replies', () => {
		expect(fitWindow({ start: 0, end: 2 }, 21, 20)).toEqual({ start: 0, end: 2 });
		expect(fitWindow({ start: 2, end: 4 }, 100, 20)).toEqual({ start: 2, end: 4 });
	});

	it('always keeps the first page of the window', () => {
		expect(fitWindow({ start: 0, end: 2 }, 0, 20)).toEqual({ start: 0, end: 1 });
		expect(fitWindow({ start: 3, end: 5 }, 40, 20)).toEqual({ start: 3, end: 4 });
	});
});

describe('hiddenBefore', () => {
	it('counts the folded replies until they are shown', () => {
		expect(hiddenBefore({ start: 2, end: 4 }, 45, false, 20)).toBe(45);
		expect(hiddenBefore({ start: 0, end: 2 }, 9, false, 20)).toBe(9);
	});

	it('counts only the replies before the loaded window once unfolded', () => {
		expect(hiddenBefore({ start: 2, end: 4 }, 45, true, 20)).toBe(40);
		expect(hiddenBefore({ start: 1, end: 4 }, 45, true, 20)).toBe(20);
		expect(hiddenBefore({ start: 0, end: 2 }, 9, true, 20)).toBe(0);
	});

	it('counts the replies before the window when nothing was folded (a jump to a post)', () => {
		expect(hiddenBefore({ start: 3, end: 5 }, null, false, 20)).toBe(60);
		expect(hiddenBefore(FIRST_WINDOW, null, false, 20)).toBe(0);
	});
});

describe('halfVisible', () => {
	const entry = (ratio: number, visible: number, root: number | null = 800) => ({
		isIntersecting: ratio > 0,
		intersectionRatio: ratio,
		intersectionRect: { height: visible },
		rootBounds: root === null ? null : { height: root }
	});

	it('is true when at least half of the post is visible', () => {
		expect(halfVisible(entry(0.5, 100), 800)).toBe(true);
		expect(halfVisible(entry(1, 200), 800)).toBe(true);
	});

	it('is false when less than half of a short post is visible', () => {
		expect(halfVisible(entry(0.49, 98), 800)).toBe(false);
		expect(halfVisible(entry(0, 0), 800)).toBe(false);
	});

	it('is true for a post taller than the screen once it fills half of it', () => {
		expect(halfVisible(entry(0.2, 400), 800)).toBe(true);
		expect(halfVisible(entry(0.15, 300), 800)).toBe(false);
	});

	it('falls back to the window height without root bounds', () => {
		expect(halfVisible(entry(0.2, 400, null), 800)).toBe(true);
		expect(halfVisible(entry(0.2, 400, null), 1000)).toBe(false);
	});
});

describe('leftThroughTop', () => {
	const exit = (intersecting: boolean, bottom: number, height = 100, top: number | null = 0) => ({
		isIntersecting: intersecting,
		boundingClientRect: { bottom, height },
		rootBounds: top === null ? null : { top }
	});

	it('is true once a post is off screen above the viewport', () => {
		expect(leftThroughTop(exit(false, -10))).toBe(true);
		expect(leftThroughTop(exit(false, 0))).toBe(true);
		expect(leftThroughTop(exit(false, -10, 100, null))).toBe(true);
	});

	it('is false on screen, and off screen below (it left through the bottom: scrolling up)', () => {
		expect(leftThroughTop(exit(true, 50))).toBe(false);
		expect(leftThroughTop(exit(false, 900))).toBe(false);
	});

	it('is false for a hidden post (Hide replies leaves a zero box at the origin)', () => {
		expect(leftThroughTop(exit(false, 0, 0))).toBe(false);
	});
});

describe('passWatch', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	type Box = { ratio: number; visible: number; bottom: number; height?: number };
	const entry = ({ ratio, visible, bottom, height = 100 }: Box) => ({
		isIntersecting: ratio > 0,
		intersectionRatio: ratio,
		intersectionRect: { height: visible },
		boundingClientRect: { bottom, height },
		rootBounds: { top: 0, height: 800 }
	});
	const half = entry({ ratio: 1, visible: 100, bottom: 300 });
	/** A sliver at the top edge: on screen, far from half visible. */
	const sliver = entry({ ratio: 0.1, visible: 10, bottom: 10 });
	const above = entry({ ratio: 0, visible: 0, bottom: -40 });
	const below = entry({ ratio: 0, visible: 0, bottom: 1300 });
	const hidden = entry({ ratio: 0, visible: 0, bottom: 0, height: 0 });

	function watch(o: { settling?: () => boolean; pageVisible?: () => boolean } = {}) {
		const onpass = vi.fn();
		const w = passWatch({ onpass, viewportHeight: () => 800, ...o });
		return { w, onpass };
	}

	it('half visible for a second passes, once', () => {
		const { w, onpass } = watch();
		w.sight(half);
		vi.advanceTimersByTime(SEEN_AFTER_MS - 1);
		expect(onpass).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(onpass).toHaveBeenCalledOnce();
		w.sight(above);
		w.sight(half);
		vi.advanceTimersByTime(2 * SEEN_AFTER_MS);
		expect(onpass).toHaveBeenCalledOnce();
	});

	it('on screen under a second: leaving through the top passes at once, through the bottom does not', () => {
		const down = watch();
		down.w.sight(half);
		vi.advanceTimersByTime(300);
		down.w.sight(above);
		expect(down.onpass).toHaveBeenCalledOnce();

		const up = watch();
		up.w.sight(half);
		vi.advanceTimersByTime(300);
		up.w.sight(below);
		vi.advanceTimersByTime(2 * SEEN_AFTER_MS);
		expect(up.onpass).not.toHaveBeenCalled();
	});

	it('a sliver on screen is enough when it then leaves through the top (a fling)', () => {
		const { w, onpass } = watch();
		w.sight(sliver);
		w.sight(above);
		expect(onpass).toHaveBeenCalledOnce();
	});

	it('never on screen passes nothing: a post already above (a link landed below it), or one jumped over', () => {
		const { w, onpass } = watch();
		w.sight(above); // the first sighting: it starts above the screen
		w.sight(below);
		w.sight(above); // from below to above in one frame
		vi.advanceTimersByTime(2 * SEEN_AFTER_MS);
		expect(onpass).not.toHaveBeenCalled();
	});

	it('an exit while the page lands (settling) does not count: the post must come on screen again', () => {
		let settling = true;
		const { w, onpass } = watch({ settling: () => settling });
		w.sight(sliver);
		w.sight(above); // the page scrolled itself to a link below it
		settling = false;
		w.sight(above);
		expect(onpass).not.toHaveBeenCalled();
		w.sight(sliver); // the member scrolls back to it, then past it
		w.sight(above);
		expect(onpass).toHaveBeenCalledOnce();
	});

	it('a post hidden on screen (Hide replies) is not passed, and its second stops', () => {
		const { w, onpass } = watch();
		w.sight(half);
		vi.advanceTimersByTime(500);
		w.sight(hidden);
		vi.advanceTimersByTime(2 * SEEN_AFTER_MS);
		expect(onpass).not.toHaveBeenCalled();
	});

	it('the second waits while the page is hidden; stop() cancels it', () => {
		let visible = false;
		const a = watch({ pageVisible: () => visible });
		a.w.sight(half);
		vi.advanceTimersByTime(3 * SEEN_AFTER_MS);
		expect(a.onpass).not.toHaveBeenCalled();
		visible = true;
		vi.advanceTimersByTime(SEEN_AFTER_MS);
		expect(a.onpass).toHaveBeenCalledOnce();

		const b = watch();
		b.w.sight(half);
		b.w.stop();
		vi.advanceTimersByTime(2 * SEEN_AFTER_MS);
		expect(b.onpass).not.toHaveBeenCalled();
	});
});

describe('jkMove', () => {
	const nb = { prev: '/t/a/1', next: '/t/a/3' };

	it('moves between posts while one is focused, stopping at the ends', () => {
		expect(jkMove(2, 5, 1, nb)).toEqual({ kind: 'post', index: 3 });
		expect(jkMove(2, 5, -1, nb)).toEqual({ kind: 'post', index: 1 });
		expect(jkMove(4, 5, 1, nb)).toEqual({ kind: 'post', index: 4 });
		expect(jkMove(0, 5, -1, nb)).toEqual({ kind: 'post', index: 0 });
	});

	it('goes to the next or previous thread of the list when no post is focused', () => {
		expect(jkMove(null, 5, 1, nb)).toEqual({ kind: 'thread', url: '/t/a/3' });
		expect(jkMove(null, 5, -1, nb)).toEqual({ kind: 'thread', url: '/t/a/1' });
	});

	it('starts on the posts when the list has no thread that way', () => {
		expect(jkMove(null, 5, 1, { prev: '/t/a/1', next: null })).toEqual({ kind: 'enter' });
		expect(jkMove(null, 5, -1, { prev: null, next: null })).toEqual({ kind: 'enter' });
		expect(jkMove(null, 0, 1, { prev: null, next: null })).toEqual({ kind: 'none' });
	});
});

describe('windowView', () => {
	/** Page `p` of 20 replies, named r<index>; `count` shortens a last page. */
	const page = (p: number, count = 20) =>
		Array.from({ length: count }, (_, i) => ({ shortname: `r${p * 20 + i}` }));
	const names = (xs: { r: { shortname: string }; n: number }[]) =>
		xs.map((x) => `${x.n}:${x.r.shortname}`);

	it('shows nothing and has no anchor while only a later page of the window has loaded', () => {
		const v = windowView(
			{ start: 2, end: 4 },
			[undefined, page(3)],
			{ anchor: 45, unfolded: false },
			20
		);
		expect(v.loadedPages).toBe(0);
		expect(v.replies).toEqual([]);
		expect(v.shown).toEqual([]);
		expect(v.anchorReply).toBeUndefined();
	});

	it('numbers the replies of the loaded prefix only, never past a page still loading', () => {
		const v = windowView(
			{ start: 0, end: 3 },
			[page(0), undefined, page(2)],
			{ anchor: null, unfolded: false },
			20
		);
		expect(v.loadedPages).toBe(1);
		expect(v.shown).toHaveLength(20);
		expect(names(v.shown).at(-1)).toBe('20:r19');
	});

	it('folds the replies before the anchor and starts the shown ones at it', () => {
		const v = windowView(
			{ start: 2, end: 4 },
			[page(2), page(3)],
			{ anchor: 45, unfolded: false },
			20
		);
		expect(v.before).toBe(45);
		expect(v.folded.map((r) => r.shortname)).toEqual(['r40', 'r41', 'r42', 'r43', 'r44']);
		expect(names(v.shown).slice(0, 2)).toEqual(['46:r45', '47:r46']);
		expect(v.anchorReply).toEqual({ shortname: 'r45' });
	});

	it('finds the anchor once its own page is in, even before the next page', () => {
		const v = windowView(
			{ start: 2, end: 4 },
			[page(2), undefined],
			{ anchor: 45, unfolded: false },
			20
		);
		expect(v.anchorReply).toEqual({ shortname: 'r45' });
		expect(names(v.shown).at(-1)).toBe('60:r59');
	});

	it('has no anchor when its page loaded without it (removed meanwhile)', () => {
		const v = windowView({ start: 2, end: 3 }, [page(2, 3)], { anchor: 45, unfolded: false }, 20);
		expect(v.anchorReply).toBeNull();
		expect(v.shown).toEqual([]);
	});

	it('keeps the numbering when "Show earlier replies" adds the page before', () => {
		const v = windowView(
			{ start: 1, end: 4 },
			[page(1), page(2), page(3)],
			{ anchor: 45, unfolded: true },
			20
		);
		expect(v.before).toBe(20);
		expect(v.folded).toEqual([]);
		expect(names(v.shown).slice(0, 1)).toEqual(['21:r20']);
		expect(v.shown.find((x) => x.r.shortname === 'r45')?.n).toBe(46);
	});

	it('numbers a jump window from its first page', () => {
		const v = windowView(
			{ start: 3, end: 5 },
			[page(3), page(4, 5)],
			{ anchor: null, unfolded: false },
			20
		);
		expect(v.before).toBe(60);
		expect(names(v.shown)[0]).toBe('61:r60');
		expect(names(v.shown).at(-1)).toBe('85:r84');
		expect(v.anchorReply).toBeNull();
	});

	it('lists a reply that a refresh moved into the next page once', () => {
		const p0 = page(0);
		const p1 = [{ shortname: 'r19' }, ...page(1).slice(0, 5)];
		const v = windowView({ start: 0, end: 2 }, [p0, p1], { anchor: null, unfolded: false }, 20);
		expect(v.replies.filter((r) => r.shortname === 'r19')).toHaveLength(1);
		expect(v.replies).toHaveLength(25);
	});

	it('has no anchor when the window no longer holds its page (a jump moved it)', () => {
		const v = windowView(
			{ start: 4, end: 6 },
			[page(4), page(5)],
			{ anchor: 45, unfolded: false },
			20
		);
		expect(v.anchorReply).toBeNull();
		expect(v.before).toBe(80);
	});
});

describe('the opening point and jumps with side conversations', () => {
	/** A read record whose `seen` covers the first `seen` replies (as in conversations.test.ts). */
	const rec = (seen: number): ReadRecord => ({
		key: 'k',
		threadSubpath: '/c/pub/general/t1',
		seen,
		readAt: at(0)
	});
	const big = layoutReplies([
		...Array.from({ length: 45 }, (_, i) => r(`m${i}`, null, i)),
		r('s', 'm44', 50)
	]);

	it('openingFor: no record, or nothing new → the top', () => {
		expect(openingFor(big, undefined, 20)).toEqual({
			window: { start: 0, end: 1 },
			anchor: null,
			side: null
		});
		expect(openingFor(big, rec(46), 20)).toEqual({
			window: { start: 0, end: 1 },
			anchor: null,
			side: null
		});
	});

	it('openingFor: the first new reply is a main reply on page 2', () => {
		expect(openingFor(big, rec(41), 20)).toEqual({
			window: { start: 2, end: 3 },
			anchor: 41,
			side: null
		});
	});

	it('openingFor: the first new reply sits in a side conversation → anchored on its host, the conversation opened at it', () => {
		expect(openingFor(big, rec(45), 20)).toEqual({
			window: { start: 2, end: 3 },
			anchor: 44,
			side: { host: 'm44', reply: 's' }
		});
	});

	it("jumpPlace: a main reply → its page; a side reply → its host's page and the host; unknown → null", () => {
		expect([jumpPlace(big, 'm21', 20), jumpPlace(big, 's', 20), jumpPlace(big, 'x', 20)]).toEqual([
			{ page: 1, host: null },
			{ page: 2, host: 'm44' },
			null
		]);
	});

	it('locateReply refreshes the index once when the name is unknown (a reply posted a moment ago)', async () => {
		let l = layoutReplies([r('a', null, 1)]);
		const refresh = vi.fn(async () => {
			l = layoutReplies([r('a', null, 1), r('s', 'a', 2)]);
		});
		await expect(locateReply(() => l, refresh, 's', 20)).resolves.toEqual({ page: 0, host: 'a' });
		expect(refresh).toHaveBeenCalledTimes(1);
	});

	it('locateReply: still unknown after the refresh → null; a known name never refreshes', async () => {
		const l = layoutReplies([r('a', null, 1), r('s', 'a', 2)]);
		const stillUnknown = vi.fn(async () => {});
		await expect(locateReply(() => l, stillUnknown, 'gone', 20)).resolves.toBeNull();
		expect(stillUnknown).toHaveBeenCalledTimes(1);

		const never = vi.fn(async () => {});
		await expect(locateReply(() => l, never, 's', 20)).resolves.toEqual({ page: 0, host: 'a' });
		await expect(locateReply(() => l, never, 'a', 20)).resolves.toEqual({ page: 0, host: null });
		expect(never).not.toHaveBeenCalled();
	});
});
