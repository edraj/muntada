// Classic's grouping: top-level categories under the admin's sections (pure).
import type { Category, Section } from '$lib/model/types';

/**
 * One board row: a top-level category and the sub-categories shown under it. `label`: a parent
 * the reader can't open, drawn by name only, over the sub-categories they can.
 */
export interface ForumRow {
	category: Category;
	subs: Category[];
	label?: boolean;
}

/** A section and its rows; `section: null` is the last group, for what no section holds. */
export interface SectionGroup {
	section: Section | null;
	forums: ForumRow[];
}

const byOrder = (a: Category, b: Category): number => a.order - b.order;

/**
 * `visible` is what the reader can see; `all` every category (by default `visible`). Sections come
 * in array order, each with its top-level categories by `order`; empty sections are left out. A
 * parent the reader can't see, with sub-categories they can, is a label row (`label: true`) among
 * the top-level ones, in its own section. The last group (no section) holds the top-level
 * categories with no section or an unknown one, and sub-categories whose parent is unknown.
 */
export function groupIntoSections(
	visible: readonly Category[],
	sections: readonly Section[],
	all: readonly Category[] = visible
): SectionGroup[] {
	const keys = new Set(visible.map((c) => c.key));
	const subsOf = (key: string): Category[] => visible.filter((c) => c.parent === key).sort(byOrder);
	const row = (category: Category): ForumRow => ({ category, subs: subsOf(category.key) });

	// a parent the reader can't see, of sub-categories they can: a label row in its place
	const hidden = all.filter(
		(p) => !keys.has(p.key) && visible.some((c) => c.parent === p.key && c.key !== p.key)
	);
	const tops = [...visible.filter((c) => !c.parent), ...hidden].sort(byOrder);
	const rowOf = (c: Category): ForumRow => (keys.has(c.key) ? row(c) : { ...row(c), label: true });
	const known = new Set(sections.map((s) => s.key));

	const groups: SectionGroup[] = [];
	for (const section of sections) {
		const forums = tops.filter((c) => (c.section ?? null) === section.key).map(rowOf);
		if (forums.length) groups.push({ section, forums });
	}

	const rest = tops.filter((c) => !c.section || !known.has(c.section)).map(rowOf);
	const allKeys = new Set(all.map((c) => c.key));
	const orphans = visible
		.filter((c) => c.parent && !keys.has(c.parent) && !allKeys.has(c.parent))
		.sort(byOrder)
		.map(row);
	if (rest.length || orphans.length) groups.push({ section: null, forums: [...rest, ...orphans] });
	return groups;
}
