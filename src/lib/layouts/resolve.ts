import type { Category, ForumSettings } from '$lib/model/types';
import { isLayoutKey, type LayoutKey } from './keys';
import type { LayoutsToLoad } from './registry.svelte';

/** The forum's layout: its setting, or Default when unset or not a built layout (a newer Montada). */
export function forumLayoutOf(settings: ForumSettings | null): LayoutKey {
	return isLayoutKey(settings?.layout) ? settings.layout : 'default';
}

/**
 * The layout a page's content uses: the category's own, else its parent's when it is a
 * sub-category, else the forum's. A value that isn't a built layout counts as absent.
 *
 * `categories` is the navigation's snapshot (`pageLayout.categories`). The category is looked up
 * in it by key, and its layout and parent are read from the snapshot's entry, so a live change to
 * the category (a `/categories` event) waits for the next navigation like a settings change does
 * (spec §6.2). The passed object is used only when the snapshot doesn't hold the category.
 */
export function contentLayout(
	forumLayout: LayoutKey,
	category: Category | null,
	categories: readonly Category[]
): LayoutKey {
	if (!category) return forumLayout;
	const own = categories.find((c) => c.key === category.key) ?? category;
	if (isLayoutKey(own.layout)) return own.layout;
	if (own.parent) {
		const parent = categories.find((c) => c.key === own.parent);
		if (parent && isLayoutKey(parent.layout)) return parent.layout;
	}
	return forumLayout;
}

/**
 * Every layout the forum's pages may draw with for this reader (boot preloads them): the forum's,
 * for the shell and the category index, and for the content also the content layout of each
 * category the reader can read (`canRead`; every one when omitted): its own, else its parent's. A
 * visitor never downloads the layout of a staff-only category; a navigation preloads it if
 * the reader's access changes (`layoutsForPage`).
 */
export function layoutsInUse(
	settings: ForumSettings | null,
	categories: readonly Category[],
	canRead: (c: Category) => boolean = () => true
): LayoutsToLoad {
	const forum = forumLayoutOf(settings);
	const content = new Set<LayoutKey>([forum]);
	for (const c of categories) if (canRead(c)) content.add(contentLayout(forum, c, categories));
	return { forum, content: [...content] };
}

/**
 * The layouts a page draws with: the forum's (its shell, and the lists outside a category) and,
 * on a category's page or thread (`categoryKey`), that category's content layout. Read from the
 * forum's current settings and categories, which the navigation's snapshot will hold, so a
 * navigation preloads them first.
 */
export function layoutsForPage(
	settings: ForumSettings | null,
	categoryKey: string | null,
	categories: readonly Category[]
): LayoutsToLoad {
	const forum = forumLayoutOf(settings);
	const category = categoryKey ? (categories.find((c) => c.key === categoryKey) ?? null) : null;
	const content = contentLayout(forum, category, categories);
	return { forum, content: content === forum ? [forum] : [forum, content] };
}
