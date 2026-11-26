import { describe, expect, it } from 'vitest';
import { layoutReplies } from '$lib/forum/conversations';
import type { IndexedReply } from '$lib/model/types';
import { numberIn, pagerItems } from './pager';

describe('pagerItems', () => {
	it('lists every page of a short thread', () => {
		expect(pagerItems(1, 1)).toEqual([1]);
		expect(pagerItems(1, 2)).toEqual([1, 2]);
		expect(pagerItems(2, 3)).toEqual([1, 2, 3]);
		expect(pagerItems(3, 5)).toEqual([1, 2, 3, 4, 5]);
	});
	it('keeps the first and last pages and the ones beside the current, with gaps between', () => {
		expect(pagerItems(1, 10)).toEqual([1, 2, null, 10]);
		expect(pagerItems(5, 10)).toEqual([1, null, 4, 5, 6, null, 10]);
		expect(pagerItems(10, 10)).toEqual([1, null, 9, 10]);
	});
	it('shows a single left-out page rather than a gap', () => {
		expect(pagerItems(4, 10)).toEqual([1, 2, 3, 4, 5, null, 10]);
		expect(pagerItems(7, 10)).toEqual([1, null, 6, 7, 8, 9, 10]);
	});
	it('widens with `around`', () => {
		expect(pagerItems(6, 12, 2)).toEqual([1, null, 4, 5, 6, 7, 8, null, 12]);
		expect(pagerItems(5, 10, 2)).toEqual([1, 2, 3, 4, 5, 6, 7, null, 10]);
	});
	it('lists nothing without pages', () => {
		expect(pagerItems(1, 0)).toEqual([]);
	});
});

describe('numberIn', () => {
	const r = (shortname: string, parent: string | null, t: number): IndexedReply => ({
		shortname,
		parent,
		owner: 'u',
		createdAt: new Date(t),
		deleted: false
	});
	const layout = layoutReplies([r('a', null, 1), r('s1', 'a', 2), r('b', null, 3)]);

	it('numbers main replies from #2 (#1 is the opening post), side replies left out', () => {
		expect(numberIn(layout, 'a')).toBe(2);
		expect(numberIn(layout, 'b')).toBe(3);
		expect(numberIn(layout, 's1')).toBeNull();
	});
	it('is null for an unknown name, or before the index is in', () => {
		expect(numberIn(layout, 'zz')).toBeNull();
		expect(numberIn(null, 'a')).toBeNull();
	});
});
