// The back office's category, post type, member tag, group and role lists and their form pages
// (/admin/categories, /admin/post-types, /admin/tags, /admin/groups, /admin/roles, …/new,
// …/<key>): addresses, display names, the category tree as the list shows it, the group list's
// order, which list page holds an item, a one-step move and a drag's move. Pure.
import { pickText } from '$lib/format';
import type {
	Category,
	CustomRole,
	I18nText,
	Locale,
	MemberGroup,
	MemberTag,
	PostType
} from '$lib/model/types';
import { pageOfGroup, pageOfIndex, pageSearch, readPage } from '$lib/pagination';

/** A back-office list whose items are created and edited on pages of their own. */
export type AdminList = 'categories' | 'post-types' | 'tags' | 'groups' | 'roles';

const BASE: Record<AdminList, `/${string}`> = {
	categories: '/admin/categories',
	'post-types': '/admin/post-types',
	tags: '/admin/tags',
	groups: '/admin/groups',
	roles: '/admin/roles'
};

/** What a row's id starts with, per list. */
const ROW: Record<AdminList, string> = {
	categories: 'category',
	'post-types': 'post-type',
	tags: 'tag',
	groups: 'group',
	roles: 'role'
};

/** The list's own address, without its page. */
export function listBase(list: AdminList): `/${string}` {
	return BASE[list];
}

/** The id of an item's row on its list (the target of listPath's `#fragment`). */
export function rowId(list: AdminList, key: string): string {
	return `${ROW[list]}-${key}`;
}

/** The list on page `page`, scrolled to `key`'s row when one is given. */
export function listPath(list: AdminList, page = 1, key?: string): `/${string}` {
	const hash = key ? `#${encodeURIComponent(rowId(list, key))}` : '';
	return `${BASE[list]}${pageSearch(page)}${hash}`;
}

const fromSearch = (from: number) => (from > 1 ? `?from=${from}` : '');

/** The page that creates an item; `from` is the list page it is opened from. */
export function newPath(list: AdminList, from = 1): `/${string}` {
	return `${BASE[list]}/new${fromSearch(from)}`;
}

/** The page that edits `key`; `from` is the list page it is opened from. */
export function editPath(list: AdminList, key: string, from = 1): `/${string}` {
	return `${BASE[list]}/${encodeURIComponent(key)}${fromSearch(from)}`;
}

/**
 * The list page a form page was opened from (its `?from=`), 1 without a usable one. Not held to
 * the list's length: the list shows its last page for a number past the end.
 */
export function readFrom(search: URLSearchParams): number {
	return readPage(search.get('from'), Number.MAX_SAFE_INTEGER);
}

/**
 * The list with `key` swapped with its neighbour before (-1) or after (1) it: a copy, or the
 * list itself when nothing moves (at either end, or a key not in it).
 */
export function stepItem<T extends { key: string }>(
	items: readonly T[],
	key: string,
	delta: -1 | 1
): T[] {
	const at = items.findIndex((i) => i.key === key);
	const to = at + delta;
	if (at < 0 || to < 0 || to >= items.length) return items as T[];
	const out = [...items];
	[out[at], out[to]] = [out[to], out[at]];
	return out;
}

/**
 * A drag's drop as the key to place `moved` before (null = at the end), or undefined when it
 * changes nothing: on itself, or at the place it already is. `siblings` is the whole list in its
 * order, also the rows on other pages of a paged list, so dropping after a page's last row means
 * before the next page's first.
 */
export function beforeKeyFor(
	siblings: readonly string[],
	moved: string,
	at: { key: string; after: boolean }
): string | null | undefined {
	if (at.key === moved) return undefined;
	let before: string | null = at.key;
	if (at.after) {
		const i = siblings.indexOf(at.key);
		before = siblings.slice(i + 1).find((k) => k !== moved) ?? null;
	}
	const rest = siblings.filter((k) => k !== moved);
	const target = before === null ? rest.length : rest.indexOf(before);
	if (siblings.indexOf(moved) === target) return undefined;
	return before;
}

/** `items` with `moved` taken out and put before `before` (null = at the end). */
export function placeBefore<T>(
	items: readonly T[],
	keyOf: (t: T) => string,
	moved: string,
	before: string | null
): T[] {
	const item = items.find((t) => keyOf(t) === moved);
	if (item === undefined) return [...items];
	const rest = items.filter((t) => keyOf(t) !== moved);
	const i = before === null ? -1 : rest.findIndex((t) => keyOf(t) === before);
	if (i < 0) return [...rest, item];
	return [...rest.slice(0, i), item, ...rest.slice(i)];
}

/** An admin-named item in the UI language, else in the other one, else its key. */
export function localName(text: I18nText, key: string, locale: Locale): string {
	return pickText(text, locale) || key;
}

/** The item's name in the other language when it has one that differs, else ''. */
export function otherName(text: I18nText, key: string, locale: Locale): string {
	const other = locale === 'ar' ? text.en : text.ar;
	return other && other !== localName(text, key, locale) ? other : '';
}

/* ------------------------------------------------------------------ categories */

/** A row of the category list; `siblings` are the categories it is reordered among. */
export interface CategoryRow {
	cat: Category;
	depth: 0 | 1;
	siblings: Category[];
}

const byOrder = (a: Category, b: Category) => a.order - b.order || a.key.localeCompare(b.key);

/**
 * The category list as families: each top-level category followed by its sub-forums, each
 * level by order. A category whose parent is missing (or itself) is shown as top level.
 */
export function categoryFamilies(cats: readonly Category[]): CategoryRow[][] {
	const keys = new Set(cats.map((c) => c.key));
	const isRoot = (c: Category) => !c.parent || c.parent === c.key || !keys.has(c.parent);
	const roots = cats.filter(isRoot).sort(byOrder);
	return roots.map((r) => {
		const kids = cats.filter((c) => !isRoot(c) && c.parent === r.key).sort(byOrder);
		return [
			{ cat: r, depth: 0 as const, siblings: roots },
			...kids.map((k) => ({ cat: k, depth: 1 as const, siblings: kids }))
		];
	});
}

/** The list page that shows `key` (its family's page); 1 when it is not in the list. */
export function categoryPage(families: readonly CategoryRow[][], key: string): number {
	return pageOfGroup(families, (r) => r.cat.key === key);
}

/** A new category's starting values: top level, after the others, the first post type. */
export function blankCategory(cats: readonly Category[], postTypes: readonly PostType[]): Category {
	const top = cats.filter((c) => !c.parent);
	return {
		key: '',
		name: {},
		description: {},
		icon: 'message-square',
		color: '#0369a1',
		order: Math.max(0, ...top.map((c) => c.order)) + 10,
		parent: null,
		post_types: postTypes[0] ? [postTypes[0].key] : [],
		tier: 'pub'
	};
}

/* ------------------------------------------------------------------ post types */

/** The list page that shows the post type `key`; 1 when it is not in the list. */
export function postTypePage(types: readonly PostType[], key: string): number {
	return pageOfIndex(types.findIndex((p) => p.key === key));
}

/** A new post type's starting values. */
export function blankPostType(): PostType {
	return { key: '', label: {}, icon: 'message-square', qa: false, fields: [] };
}

/* ------------------------------------------------------------------ member tags */

/** The list page that shows the member tag `key`; 1 when it is not in the list. */
export function tagPage(tags: readonly MemberTag[], key: string): number {
	return pageOfIndex(tags.findIndex((t) => t.key === key));
}

/** A new custom tag's starting values under `key` (newKey('t')): no name yet, a violet. */
export function blankMemberTag(key: string): MemberTag {
	return { key, builtin: false, name: {}, color: '#7c3aed' };
}

/* ------------------------------------------------------------------ groups */

/**
 * The group list's order: by name in the UI language (else the other one, else the key), then
 * by key. A sorted copy.
 */
export function sortGroups(groups: readonly MemberGroup[], locale: Locale): MemberGroup[] {
	const collator = new Intl.Collator(locale, { sensitivity: 'base' });
	const name = (g: MemberGroup) => localName(g.name, g.key, locale);
	return [...groups].sort(
		(a, b) => collator.compare(name(a), name(b)) || a.key.localeCompare(b.key)
	);
}

/** The list page that shows the group `key` (in the list's order); 1 when it is not in it. */
export function groupPage(groups: readonly MemberGroup[], key: string): number {
	return pageOfIndex(groups.findIndex((g) => g.key === key));
}

/**
 * A new group's starting values under `key` (newKey('g')): no name, members, tags, role or custom
 * roles.
 */
export function blankGroup(key: string): MemberGroup {
	return { key, name: {}, description: {}, members: [], tags: [], role: null, custom_roles: [] };
}

/**
 * The custom tags among a group's `keys`, as tags, in settings order (`order`): built-ins and
 * keys no tag has any more are left out.
 */
export function groupTags(keys: readonly string[], order: readonly MemberTag[]): MemberTag[] {
	return order.filter((t) => !t.builtin && keys.includes(t.key));
}

/** Tag keys in settings order (`order`); keys no tag has any more last, as they were. A copy. */
export function inTagOrder(keys: readonly string[], order: readonly MemberTag[]): string[] {
	const at = new Map(order.map((t, i) => [t.key, i]));
	return [...keys].sort((a, b) => (at.get(a) ?? order.length) - (at.get(b) ?? order.length));
}

/**
 * The group's tag keys with `key` turned on or off, in inTagOrder's order, so turning a tag on
 * and off again gives back the (ordered) list it started from.
 */
export function toggleTag(
	keys: readonly string[],
	key: string,
	on: boolean,
	order: readonly MemberTag[]
): string[] {
	const next = keys.filter((k) => k !== key);
	if (on) next.push(key);
	return inTagOrder(next, order);
}

/** The same items, in any order (repeats ignored): group members, tag lists. */
export function sameSet(a: readonly string[], b: readonly string[]): boolean {
	const sa = new Set(a);
	const sb = new Set(b);
	return sa.size === sb.size && [...sa].every((k) => sb.has(k));
}

/* ------------------------------------------------------------------ custom roles */

/** The list page that shows the role `key` (settings order); 1 when it is not in the list. */
export function rolePage(roles: readonly CustomRole[], key: string): number {
	return pageOfIndex(roles.findIndex((r) => r.key === key));
}
