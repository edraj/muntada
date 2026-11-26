import { describe, expect, it } from 'vitest';
import {
	jkPage,
	landingOnPage,
	openingPage,
	pageCount,
	pageFromQuery,
	pageOf,
	pagedOpening,
	pageWindow,
	postNumber
} from './paging';

describe('numbered pages', () => {
	it('counts pages, with one page for an empty thread', () => {
		expect(pageCount(0)).toBe(1);
		expect(pageCount(50)).toBe(1);
		expect(pageCount(51)).toBe(2);
		expect(pageCount(25, 10)).toBe(3);
		expect(pageCount(25, 25)).toBe(1);
		expect(pageCount(26, 25)).toBe(2);
	});
	it('reads ?page safely', () => {
		expect(pageFromQuery(null, 3)).toBeNull();
		expect(pageFromQuery('abc', 3)).toBeNull();
		expect(pageFromQuery('0', 3)).toBeNull();
		expect(pageFromQuery('-2', 3)).toBeNull();
		expect(pageFromQuery('2', 3)).toBe(2);
		expect(pageFromQuery('9', 3)).toBe(3);
	});
	it('reads only whole numbers from ?page, unclamped while the count is unknown', () => {
		expect(pageFromQuery('', 3)).toBeNull();
		expect(pageFromQuery('1.5', 3)).toBeNull();
		expect(pageFromQuery(' 2', 3)).toBeNull();
		expect(pageFromQuery('2x', 3)).toBeNull();
		expect(pageFromQuery('9', Infinity)).toBe(9);
	});
	it('numbers posts after the question', () => {
		expect(postNumber(0)).toBe(2);
		expect(pageOf(49)).toBe(1);
		expect(pageOf(50)).toBe(2);
		expect(pageOf(9, 10)).toBe(1);
		expect(pageOf(10, 10)).toBe(2);
		expect(pageOf(24, 25)).toBe(1);
		expect(pageOf(25, 25)).toBe(2);
	});
	it("gives each page its own window of the main list's reply pages", () => {
		expect(pageWindow(1)).toEqual({ start: 0, end: 1 });
		expect(pageWindow(3)).toEqual({ start: 2, end: 3 });
	});
	it('j on the last post opens the next page, k on the first the previous', () => {
		expect(jkPage(4, 5, 1, 1, 2)).toEqual({ page: 2, at: 'first' });
		expect(jkPage(0, 5, -1, 2, 2)).toEqual({ page: 1, at: 'last' });
		expect(jkPage(4, 5, 1, 2, 2)).toBeNull();
		expect(jkPage(2, 5, 1, 1, 2)).toBeNull();
	});
	it('leaves j/k to the posts when none is focused, or k on page 1', () => {
		expect(jkPage(null, 5, 1, 1, 2)).toBeNull();
		expect(jkPage(0, 5, -1, 1, 2)).toBeNull();
		expect(jkPage(0, 5, 1, 1, 2)).toBeNull();
		expect(jkPage(4, 5, -1, 1, 2)).toBeNull();
	});
});

describe('openingPage', () => {
	it('opens on the page ?page names, clamped to the count', () => {
		expect(openingPage('2', 45, 3)).toBe(2);
		expect(openingPage('9', null, 3)).toBe(3);
	});
	it('else on the page of the first unread reply', () => {
		expect(openingPage(null, 105, 3)).toBe(3);
		expect(openingPage('abc', 49, 3)).toBe(1);
		expect(openingPage(null, 50, 3)).toBe(2);
		expect(openingPage(null, 25, 4, 10)).toBe(3);
		expect(openingPage(null, 25, 4, 25)).toBe(2);
	});
	it('else on page 1', () => {
		expect(openingPage(null, null, 3)).toBe(1);
		expect(openingPage('0', null, 3)).toBe(1);
	});
	it("trusts ?page while the count isn't known", () => {
		expect(openingPage('7', null, Infinity)).toBe(7);
	});
});

describe('pagedOpening', () => {
	const side = { host: 'h', reply: 'r' };
	it("opens one page, at the opening point's reply when it is on that page", () => {
		const o = { window: { start: 2, end: 4 }, anchor: 105, side };
		expect(pagedOpening(o, null, 3)).toEqual({ window: { start: 2, end: 3 }, anchor: 105, side });
		expect(pagedOpening(o, '3', 3)).toEqual({ window: { start: 2, end: 3 }, anchor: 105, side });
		const o10 = { window: { start: 2, end: 3 }, anchor: 25, side };
		expect(pagedOpening(o10, null, 4, 10)).toEqual({
			window: { start: 2, end: 3 },
			anchor: 25,
			side
		});
	});
	it('drops the opening point when ?page names another page', () => {
		const o = { window: { start: 2, end: 4 }, anchor: 105, side };
		expect(pagedOpening(o, '1', 3)).toEqual({
			window: { start: 0, end: 1 },
			anchor: null,
			side: null
		});
	});
	it('opens page 1 at the top without an opening point', () => {
		const top = { window: { start: 0, end: 1 }, anchor: null, side: null };
		expect(pagedOpening(top, null, 3)).toEqual(top);
		expect(pagedOpening(top, '2', 3)).toEqual({ ...top, window: { start: 1, end: 2 } });
	});
	it("passes from a shown page's top, but from nowhere when it is entered at its last post", () => {
		// page 3's top is main reply 100 at 50/page (20 at 10/page, 50 at 25/page)
		expect(landingOnPage(3, 'top')).toBe(100);
		expect(landingOnPage(3, 'first')).toBe(100);
		expect(landingOnPage(3, 'top', 10)).toBe(20);
		expect(landingOnPage(3, 'top', 25)).toBe(50);
		expect(landingOnPage(1, null)).toBe(0);
		// k across page 3's first post opens page 2 at its last: seeing it passes it alone
		expect(landingOnPage(2, 'last')).toBeNull();
	});
});
