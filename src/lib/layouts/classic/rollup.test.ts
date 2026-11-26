import { describe, expect, it } from 'vitest';
import type { Category, ReadRecord } from '$lib/model/types';
import { isNewToYou, rollUp, type LastPost } from './rollup';

const cat = (key: string, over: Partial<Category> = {}): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: '',
	color: '',
	order: 0,
	parent: null,
	post_types: [],
	tier: 'pub',
	...over
});

const lp = (thread: string, day: string): LastPost => ({
	thread: { subpath: '/c/pub/x', shortname: thread },
	threadKey: thread,
	title: thread,
	author: 'someone',
	at: new Date(`${day}T12:00:00`),
	threadReplies: 0
});

describe('rollUp', () => {
	it("adds a parent's sub-forums into its numbers and keeps the newest last post", () => {
		const per = new Map([
			['qa', { threads: 4, replies: 10, last: lp('t1', '2026-11-20') }],
			['rtl', { threads: 2, replies: 3, last: lp('t9', '2026-11-24') }]
		]);
		expect(rollUp({ category: cat('qa'), subs: [cat('rtl', { parent: 'qa' })] }, per)).toEqual({
			threads: 6,
			replies: 13,
			last: lp('t9', '2026-11-24')
		});
	});

	it("counts only a label row's sub-forums, never the parent the reader can't open", () => {
		const per = new Map([
			['qa', { threads: 4, replies: 10, last: lp('t1', '2026-11-30') }],
			['rtl', { threads: 2, replies: 3, last: lp('t9', '2026-11-24') }]
		]);
		const row = { category: cat('qa'), subs: [cat('rtl', { parent: 'qa' })], label: true };
		expect(rollUp(row, per)).toEqual({ threads: 2, replies: 3, last: lp('t9', '2026-11-24') });
	});

	it('a forum with nothing has zeros and no last post', () => {
		expect(rollUp({ category: cat('x'), subs: [] }, new Map())).toEqual({
			threads: 0,
			replies: 0,
			last: null
		});
	});

	it("keeps the parent's own last post when it is the newest, and skips subs with none", () => {
		const per = new Map([
			['qa', { threads: 1, replies: 0, last: lp('t1', '2026-11-25') }],
			['rtl', { threads: 0, replies: 0, last: null }],
			['old', { threads: 3, replies: 2, last: lp('t2', '2026-11-01') }]
		]);
		expect(
			rollUp(
				{
					category: cat('qa'),
					subs: [cat('rtl', { parent: 'qa' }), cat('old', { parent: 'qa' }), cat('none')]
				},
				per
			)
		).toEqual({ threads: 4, replies: 2, last: lp('t1', '2026-11-25') });
	});
});

describe('isNewToYou', () => {
	it('the last post is new with no record, or with replies past the record', () => {
		const last = { ...lp('t', '2026-11-24'), threadReplies: 5 };
		expect(isNewToYou(last, undefined, true)).toBe(true);
		expect(isNewToYou(last, { seen: 3 } as ReadRecord, true)).toBe(true);
		expect(isNewToYou(last, { seen: 5 } as ReadRecord, true)).toBe(false);
		expect(isNewToYou(last, undefined, false)).toBe(false);
	});

	it('a forum without a last post is never new', () => {
		expect(isNewToYou(null, undefined, true)).toBe(false);
	});
});
