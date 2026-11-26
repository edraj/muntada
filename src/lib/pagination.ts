// Page math for lists held in memory (the back office's category and post type lists): which
// items a page shows, which page an item is on, which page `?page=N` means, and which page
// numbers a pager shows. Pure; pages are numbered from 1.

/** Items (or, for the category list, top-level categories) per page. */
export const PAGE_SIZE = 20;

/** How many pages `total` items fill; an empty list still has its one (empty) page. */
export function pageCount(total: number, size: number = PAGE_SIZE): number {
	return Math.max(1, Math.ceil(total / size));
}

/**
 * The page a `?page=` value asks for, among `count` pages: page 1 when it is missing or not a
 * whole number of at least 1, the last page when it is past the end.
 */
export function readPage(raw: string | null | undefined, count: number): number {
	const s = raw?.trim() ?? '';
	const n = /^\d+$/.test(s) ? Number(s) : 0;
	return n < 1 ? 1 : Math.min(n, Math.max(1, count));
}

/** The items of page `page` (out-of-range pages are read as readPage does). */
export function pageSlice<T>(items: readonly T[], page: number, size: number = PAGE_SIZE): T[] {
	const p = Math.min(Math.max(1, Math.floor(page) || 1), pageCount(items.length, size));
	return items.slice((p - 1) * size, p * size);
}

/** The page that shows the item at `index` (0-based); 1 for an index not in the list (-1). */
export function pageOfIndex(index: number, size: number = PAGE_SIZE): number {
	return index < 0 ? 1 : Math.floor(index / size) + 1;
}

/**
 * Groups kept whole on a page (a parent and its sub-forums): the groups count towards `size`,
 * never the rows inside them, so a family is never split across two pages.
 */
export function groupPage<T>(groups: readonly (readonly T[])[], page: number, size = PAGE_SIZE) {
	return pageSlice(groups, page, size).flat();
}

/** The page whose group holds the first row matching `match`; 1 when none does. */
export function pageOfGroup<T>(
	groups: readonly (readonly T[])[],
	match: (row: T) => boolean,
	size: number = PAGE_SIZE
): number {
	return pageOfIndex(
		groups.findIndex((g) => g.some(match)),
		size
	);
}

/** A pager entry: a page number, or a gap standing for the pages left out. */
export type PageItem = number | 'gap';

/**
 * The page numbers a pager shows for page `current` of `count`: the first and last pages, the
 * current page and its neighbours, and a gap for each run of two or more pages left out (a run
 * of one shows that page instead: a gap would take as much room). 1, …, 4, 5, 6, …, 10.
 */
export function pageRange(current: number, count: number): PageItem[] {
	if (count <= 1) return [1];
	const at = Math.min(Math.max(1, current), count);
	const shown = new Set([1, count, at - 1, at, at + 1].filter((n) => n >= 1 && n <= count));
	const sorted = [...shown].sort((a, b) => a - b);
	const out: PageItem[] = [];
	let prev = 0;
	for (const n of sorted) {
		if (n - prev === 2) out.push(prev + 1);
		else if (n - prev > 2) out.push('gap');
		out.push(n);
		prev = n;
	}
	return out;
}

/** The `?page=` search of page `page`: none for page 1, so a list's first page has one address. */
export function pageSearch(page: number): string {
	return page > 1 ? `?page=${page}` : '';
}
