/** The layout themes that are built. A forum, and optionally a category, picks one by key. */
export const LAYOUT_KEYS = ['default', 'classic', 'saha', 'jawab', 'halqa'] as const;
export type LayoutKey = (typeof LAYOUT_KEYS)[number];

export function isLayoutKey(v: unknown): v is LayoutKey {
	return typeof v === 'string' && (LAYOUT_KEYS as readonly string[]).includes(v);
}

/**
 * How each layout's thread page pages its replies: `'window'` is Default's growing window ("Show
 * earlier replies", "Load more"); `'pages'` is one window per numbered page. Static metadata, not a
 * lazily loaded part, so the thread page's visit logic knows the mode before the layout's code is in.
 */
export const LAYOUT_PAGING: Record<LayoutKey, 'window' | 'pages'> = {
	default: 'window',
	classic: 'pages',
	saha: 'window',
	jawab: 'window',
	halqa: 'window'
};
