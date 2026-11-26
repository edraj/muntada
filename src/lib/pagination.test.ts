import { describe, expect, it } from 'vitest';
import {
	PAGE_SIZE,
	groupPage,
	pageCount,
	pageOfGroup,
	pageOfIndex,
	pageRange,
	pageSearch,
	pageSlice,
	readPage
} from './pagination';

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('pageCount', () => {
	it('fills pages of 20 by default', () => {
		expect(PAGE_SIZE).toBe(20);
		expect(pageCount(1)).toBe(1);
		expect(pageCount(20)).toBe(1);
		expect(pageCount(21)).toBe(2);
		expect(pageCount(40)).toBe(2);
		expect(pageCount(41)).toBe(3);
	});

	it('gives an empty list its one page', () => {
		expect(pageCount(0)).toBe(1);
	});

	it('takes another page size', () => {
		expect(pageCount(7, 3)).toBe(3);
	});
});

describe('readPage', () => {
	it('reads a page that exists', () => {
		expect(readPage('1', 3)).toBe(1);
		expect(readPage('2', 3)).toBe(2);
		expect(readPage('3', 3)).toBe(3);
		expect(readPage(' 2 ', 3)).toBe(2);
	});

	it('shows page 1 without a page, or for one that is not a whole number of at least 1', () => {
		for (const raw of [null, undefined, '', 'abc', '0', '-2', '1.5', '2e1', '0x2', '+2']) {
			expect(readPage(raw, 5), String(raw)).toBe(1);
		}
	});

	it('shows the last page for one past the end', () => {
		expect(readPage('4', 3)).toBe(3);
		expect(readPage('99999999999999999999', 3)).toBe(3);
		expect(readPage('1000', 3)).toBe(3);
	});

	it('shows page 1 when there are no pages to speak of', () => {
		expect(readPage('5', 0)).toBe(1);
		expect(readPage('5', 1)).toBe(1);
	});
});

describe('pageSlice', () => {
	const items = range(45);

	it('slices pages of 20', () => {
		expect(pageSlice(items, 1)).toEqual(range(20));
		expect(pageSlice(items, 2)).toEqual(range(40).slice(20));
		expect(pageSlice(items, 3)).toEqual([41, 42, 43, 44, 45]);
	});

	it('never shows an empty page while items exist', () => {
		expect(pageSlice(items, 4)).toEqual([41, 42, 43, 44, 45]);
		expect(pageSlice(items, 0)).toEqual(range(20));
		expect(pageSlice(items, -3)).toEqual(range(20));
		expect(pageSlice(items, NaN)).toEqual(range(20));
	});

	it('is empty only for an empty list', () => {
		expect(pageSlice([], 1)).toEqual([]);
		expect(pageSlice([], 3)).toEqual([]);
	});

	it('takes another page size', () => {
		expect(pageSlice(range(7), 3, 3)).toEqual([7]);
	});
});

describe('pageOfIndex', () => {
	it('finds the page of an item', () => {
		expect(pageOfIndex(0)).toBe(1);
		expect(pageOfIndex(19)).toBe(1);
		expect(pageOfIndex(20)).toBe(2);
		expect(pageOfIndex(45)).toBe(3);
		expect(pageOfIndex(4, 2)).toBe(3);
	});

	it('is page 1 for an item not in the list', () => {
		expect(pageOfIndex(-1)).toBe(1);
	});
});

describe('groupPage and pageOfGroup (a family is never split)', () => {
	// 25 families: every fifth has three children, so the rows outnumber the families
	const families = range(25).map((n) =>
		n % 5 === 0 ? [`p${n}`, `p${n}.a`, `p${n}.b`, `p${n}.c`] : [`p${n}`]
	);

	it('counts families, not rows, towards the 20', () => {
		const one = groupPage(families, 1);
		expect(one.filter((r) => !r.includes('.'))).toHaveLength(20);
		expect(one).toHaveLength(20 + 4 * 3);
		expect(groupPage(families, 2).filter((r) => !r.includes('.'))).toHaveLength(5);
	});

	it('keeps each parent on the page of all its children', () => {
		for (const page of [1, 2]) {
			const rows = groupPage(families, page);
			for (const r of rows.filter((x) => x.includes('.'))) {
				expect(rows, r).toContain(r.split('.')[0]);
			}
		}
		const p20 = groupPage(families, 1).filter((r) => r.startsWith('p20'));
		expect(p20).toEqual(['p20', 'p20.a', 'p20.b', 'p20.c']);
		expect(groupPage(families, 2).some((r) => r.startsWith('p20'))).toBe(false);
	});

	it('shows the last page for one past the end', () => {
		expect(groupPage(families, 9)).toEqual(groupPage(families, 2));
	});

	it('finds the page of a parent or of a child', () => {
		expect(pageOfGroup(families, (r) => r === 'p1')).toBe(1);
		expect(pageOfGroup(families, (r) => r === 'p20.c')).toBe(1);
		expect(pageOfGroup(families, (r) => r === 'p21')).toBe(2);
		expect(pageOfGroup(families, (r) => r === 'p25.b')).toBe(2);
		expect(pageOfGroup(families, (r) => r === 'nope')).toBe(1);
	});
});

describe('pageRange', () => {
	it('lists every page when there are few', () => {
		expect(pageRange(1, 1)).toEqual([1]);
		expect(pageRange(1, 2)).toEqual([1, 2]);
		expect(pageRange(2, 3)).toEqual([1, 2, 3]);
		expect(pageRange(3, 5)).toEqual([1, 2, 3, 4, 5]);
	});

	it('shows the first, the last, the current ±1 and gaps for long ranges', () => {
		expect(pageRange(5, 10)).toEqual([1, 'gap', 4, 5, 6, 'gap', 10]);
		expect(pageRange(1, 10)).toEqual([1, 2, 'gap', 10]);
		expect(pageRange(10, 10)).toEqual([1, 'gap', 9, 10]);
		expect(pageRange(2, 10)).toEqual([1, 2, 3, 'gap', 10]);
		expect(pageRange(9, 10)).toEqual([1, 'gap', 8, 9, 10]);
	});

	it('shows a single left-out page instead of a gap', () => {
		expect(pageRange(4, 10)).toEqual([1, 2, 3, 4, 5, 'gap', 10]);
		expect(pageRange(7, 10)).toEqual([1, 'gap', 6, 7, 8, 9, 10]);
		expect(pageRange(3, 6)).toEqual([1, 2, 3, 4, 5, 6]);
	});

	it('reads an out-of-range current page as the nearest one', () => {
		expect(pageRange(0, 10)).toEqual(pageRange(1, 10));
		expect(pageRange(12, 10)).toEqual(pageRange(10, 10));
	});

	it('never repeats a page and keeps them in order', () => {
		for (let count = 1; count <= 12; count++) {
			for (let at = 1; at <= count; at++) {
				const nums = pageRange(at, count).filter((x): x is number => x !== 'gap');
				expect(nums).toEqual([...new Set(nums)].sort((a, b) => a - b));
				expect(nums).toContain(at);
				expect(nums[0]).toBe(1);
				expect(nums.at(-1)).toBe(count);
			}
		}
	});
});

describe('pageSearch', () => {
	it('gives page 1 no parameter', () => {
		expect(pageSearch(1)).toBe('');
		expect(pageSearch(0)).toBe('');
		expect(pageSearch(2)).toBe('?page=2');
	});
});
