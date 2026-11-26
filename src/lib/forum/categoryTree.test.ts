import { describe, expect, it } from 'vitest';
import { categoryTree, flattenTree } from './categoryTree';

describe('categoryTree', () => {
	const c = (key: string, order: number, parent: string | null = null) => ({ key, order, parent });
	type Node = ReturnType<typeof categoryTree<ReturnType<typeof c>>>[number];
	const show = (nodes: Node[]): unknown[] =>
		nodes.map((n) => [n.category.key, n.link, ...(n.children.length ? [show(n.children)] : [])]);

	it('puts the sub-categories under their parent, each level by order', () => {
		const all = [c('b', 2), c('a', 1), c('a2', 5, 'a'), c('a1', 3, 'a'), c('d', 4)];
		expect(show(categoryTree(all, all))).toEqual([
			[
				'a',
				true,
				[
					['a1', true],
					['a2', true]
				]
			],
			['b', true],
			['d', true]
		]);
	});

	it('draws a parent the reader cannot open as a label over its readable sub-categories', () => {
		const all = [c('general', 1), c('rengy', 4), c('news', 14, 'rengy'), c('dev', 14, 'rengy')];
		const visible = all.filter((x) => x.key !== 'rengy');
		expect(show(categoryTree(visible, all))).toEqual([
			['general', true],
			[
				'rengy',
				false,
				[
					['dev', true],
					['news', true]
				]
			]
		]);
	});

	it('leaves out a hidden parent with no readable sub-category', () => {
		const all = [c('general', 1), c('staff', 2), c('staff1', 3, 'staff')];
		expect(show(categoryTree([all[0]], all))).toEqual([['general', true]]);
	});

	it('keeps a category that is its own parent, or whose parent is unknown, on its own', () => {
		const all = [c('self', 1, 'self'), c('lost', 2, 'gone')];
		expect(show(categoryTree(all, all))).toEqual([
			['self', true],
			['lost', true]
		]);
	});

	it('ends on a parent loop (visibleCategories drops such categories anyway)', () => {
		const all = [c('x', 1, 'y'), c('y', 2, 'x')];
		expect(categoryTree(all, all)).toEqual([]);
	});
});

describe('flattenTree', () => {
	it("lists parents before their children, with each row's depth and link", () => {
		const c = (key: string, order: number, parent: string | null = null) => ({
			key,
			order,
			parent
		});
		const all = [c('general', 1), c('rengy', 4), c('news', 14, 'rengy'), c('dev', 14, 'rengy')];
		const rows = flattenTree(
			categoryTree(
				all.filter((x) => x.key !== 'rengy'),
				all
			)
		);
		expect(rows.map((r) => [r.category.key, r.link, r.depth])).toEqual([
			['general', true, 0],
			['rengy', false, 0],
			['dev', true, 1],
			['news', true, 1]
		]);
	});
});
