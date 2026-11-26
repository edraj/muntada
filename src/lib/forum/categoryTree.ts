/*
 * The forum's categories as a tree, for the navigation (Default's rail, Saha's left column):
 * pure, so the shells and their tests share it.
 */
import type { Category } from '$lib/model/types';

/** One category in the navigation's tree: `link` is false for a parent drawn only as a label. */
export interface CategoryNode<C> {
	category: C;
	link: boolean;
	children: CategoryNode<C>[];
}

const byOrder = (a: Pick<Category, 'key' | 'order'>, b: Pick<Category, 'key' | 'order'>) =>
	a.order - b.order || a.key.localeCompare(b.key);

/**
 * The categories the reader may see (`visible`) as a tree, each level sorted by `order`: a
 * sub-category under its parent. A sub-category whose parent the reader can't open (but which
 * exists among `all`) sits under that parent, drawn as a label (`link: false`), so the forum's
 * shape reads the same to everyone; one whose parent is missing stands on its own.
 */
export function categoryTree<C extends Pick<Category, 'key' | 'parent' | 'order'>>(
	visible: readonly C[],
	all: readonly C[]
): CategoryNode<C>[] {
	const shown = new Set(visible.map((c) => c.key));
	const known = new Map(all.map((c) => [c.key, c]));
	const kids = new Map<string, C[]>();
	const roots: { category: C; link: boolean }[] = [];
	for (const c of visible) {
		const p = c.parent && c.parent !== c.key ? c.parent : null;
		const hidden = p && !shown.has(p) ? known.get(p) : undefined;
		if (p && (shown.has(p) || hidden)) {
			if (hidden && !kids.has(p)) roots.push({ category: hidden, link: false });
			kids.set(p, [...(kids.get(p) ?? []), c]);
		} else roots.push({ category: c, link: true });
	}
	const seen = new Set<string>();
	const grow = (category: C, link: boolean): CategoryNode<C> => {
		seen.add(category.key);
		const children = (kids.get(category.key) ?? [])
			.filter((k) => !seen.has(k.key))
			.sort(byOrder)
			.map((k) => grow(k, true));
		return { category, link, children };
	};
	return roots
		.sort((a, b) => byOrder(a.category, b.category))
		.filter((r) => !seen.has(r.category.key))
		.map((r) => grow(r.category, r.link));
}

/** One row of a flat category list (the categories index): its node's category, link and depth. */
export interface CategoryRow<C> {
	category: C;
	link: boolean;
	depth: number;
}

/** `categoryTree`'s nodes as rows, parents before their children (depth 0 at the top). */
export function flattenTree<C>(nodes: readonly CategoryNode<C>[], depth = 0): CategoryRow<C>[] {
	return nodes.flatMap((n) => [
		{ category: n.category, link: n.link, depth },
		...flattenTree(n.children, depth + 1)
	]);
}
