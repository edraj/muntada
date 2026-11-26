import { describe, expect, it } from 'vitest';
import { layoutReplies } from '$lib/forum/conversations';
import { r } from '$lib/forum/conversations.testkit';
import type { ReadRecord } from '$lib/model/types';
import { firstNewOf } from './firstNew';

const rec = (seen: number): ReadRecord => ({
	key: 'k1',
	threadSubpath: '/c/pub/general/t1',
	seen,
	readAt: new Date(0)
});

// Six main replies (m1..m6) with side replies among them: `seen` counts every reply in index
// order, side replies included, so `seen: 3` covers m1, its side reply s1 and m2.
const layout = layoutReplies([
	r('m1', null, 1),
	r('s1', 'm1', 2),
	r('m2', null, 3),
	r('m3', null, 4),
	r('s2', 'm3', 5),
	r('m4', null, 6),
	r('m5', null, 7),
	r('s3', 'm2', 8),
	r('m6', null, 9)
]);

describe('firstNewOf', () => {
	it('is null without a read record (a visitor, or a first visit)', () => {
		expect(firstNewOf(layout, undefined, false)).toBeNull();
	});

	it('is null when the visit opened at a link', () => {
		expect(firstNewOf(layout, rec(3), true)).toBeNull();
	});

	it('is null when the record has seen every main reply', () => {
		expect(firstNewOf(layout, rec(9), false)).toBeNull();
		// only a side reply (s3, under m2) is past the record: no main reply is new
		const sideLast = layoutReplies([r('a', null, 1), r('b', null, 2), r('c', 'a', 3)]);
		expect(firstNewOf(sideLast, rec(2), false)).toBeNull();
	});

	it('names the first main reply past the record and counts the new main replies', () => {
		// 2 of 6 main replies seen (m1, m2; s1 too): m3 is first, m3..m6 are new
		expect(firstNewOf(layout, rec(3), false)).toEqual({ name: 'm3', count: 4 });
	});

	it('ignores side replies, also when the first unseen reply is one', () => {
		// seen 4 stops before s2 (a side reply under m3): m4 is the first new main reply
		expect(firstNewOf(layout, rec(4), false)).toEqual({ name: 'm4', count: 3 });
	});

	it('counts every main reply as new for a record that has seen none', () => {
		expect(firstNewOf(layout, rec(0), false)).toEqual({ name: 'm1', count: 6 });
	});
});
