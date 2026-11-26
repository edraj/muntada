import { describe, expect, it } from 'vitest';
import { layoutReplies } from '$lib/forum/conversations';
import type { Category, IndexedReply, Thread } from '$lib/model/types';
import { answerCount, categoryChain, lastActive, qaTotal, categoryTree } from './threadMeta';

const at = (min: number) => new Date(Date.UTC(2026, 10, 1, 9, min));
const row = (shortname: string, parent: string | null, min: number, deleted = false) =>
	({ shortname, parent, owner: 'ann', createdAt: at(min), deleted }) as IndexedReply;
const thread = { createdAt: at(0) } as Thread;
const cat = (key: string, parent: string | null = null) => ({ key, parent }) as Category;

describe('answerCount', () => {
	it('counts the live main-list replies, not side replies or deleted ones', () => {
		const layout = layoutReplies([
			row('a', null, 1),
			row('b', 'a', 2),
			row('c', null, 3, true),
			row('d', null, 4),
			row('e', 'd', 5)
		]);
		expect(answerCount(layout)).toBe(2);
	});

	it('is unknown until the index is in', () => {
		expect(answerCount(null)).toBeNull();
	});
});

describe('lastActive', () => {
	it('is the newest live reply, else when the thread was asked', () => {
		expect(
			lastActive([row('a', null, 1), row('b', 'a', 5), row('c', null, 7, true)], thread)
		).toEqual(at(5));
		expect(lastActive([], thread)).toEqual(at(0));
	});

	it('is unknown until the index is in', () => {
		expect(lastActive(undefined, thread)).toBeNull();
	});
});

describe('categoryChain', () => {
	const cats = [cat('top'), cat('mid', 'top'), cat('leaf', 'mid'), cat('loop', 'loop')];
	const find = (k: string) => cats.find((c) => c.key === k);

	it('walks from the top category down to the given one', () => {
		expect(categoryChain(cats[2], find).map((c) => c.key)).toEqual(['top', 'mid', 'leaf']);
		expect(categoryChain(cats[0], find).map((c) => c.key)).toEqual(['top']);
	});

	it('stops on a category that is its own parent', () => {
		expect(categoryChain(cats[3], find).map((c) => c.key)).toEqual(['loop']);
	});
});

describe('categoryTree and qaTotal', () => {
	const cats = [cat('top'), cat('mid', 'top'), cat('leaf', 'mid'), cat('other')];
	const counts = new Map([
		['top', { questions: 4, solved: 1 }],
		['leaf', { questions: 6, solved: 5 }],
		['other', { questions: 9, solved: 9 }]
	]);

	it('takes a category and everything below it', () => {
		expect(categoryTree('top', cats).sort()).toEqual(['leaf', 'mid', 'top']);
		expect(categoryTree('leaf', cats)).toEqual(['leaf']);
	});

	it('sums the questions and solved ones over the keys', () => {
		expect(qaTotal(counts, categoryTree('top', cats))).toEqual({ questions: 10, solved: 6 });
		expect(qaTotal(undefined, ['top'])).toEqual({ questions: 0, solved: 0 });
	});
});
