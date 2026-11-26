import type { LayoutKey } from '$lib/layouts/keys';
import type { ForumSettings, ForumTheme } from '$lib/model/types';

/**
 * Categories as home, from the Theme page's Classic tip: only while the layout is Classic, so
 * taking the tip and switching back to Default leaves the home page alone.
 */
export function categoriesHomeWith(tipTaken: boolean, layout: LayoutKey): boolean {
	return tipTaken && layout === 'classic';
}

/**
 * What the Theme page saves: the edited theme and layout, and Categories as home when the tip
 * was taken for Classic (`categoriesHomeWith`).
 */
export function themeSaveChange(
	s: ForumSettings,
	theme: ForumTheme,
	layout: LayoutKey,
	tipTaken: boolean
): ForumSettings {
	return {
		...s,
		theme,
		layout,
		home: categoriesHomeWith(tipTaken, layout) ? { ...s.home, default_view: 'categories' } : s.home
	};
}
