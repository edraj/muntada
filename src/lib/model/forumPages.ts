/*
 * The forum's own pages, Rules and About (Admin › Settings › Pages): Markdown an admin writes, one
 * text per page, both optional, stored in the public-read entry /settings/pages. The forum
 * settings carry `pages`, which of the two are written, so every page knows where to link (the
 * nav links, the sign-up agreement) without reading the entry; only /rules and /about read it.
 * Pure rules here: what a stored body reads as, what a save refuses, and the flags it writes.
 */

export type ForumPageKey = 'rules' | 'about';
export const FORUM_PAGE_KEYS: readonly ForumPageKey[] = ['rules', 'about'];

/** Each page's Markdown ('' when not written). */
export type ForumPages = Record<ForumPageKey, string>;

/** Which pages are written (the forum settings' `pages`). */
export type ForumPagesSet = Record<ForumPageKey, boolean>;

/** The longest page (the pages schema's maxLength). */
export const FORUM_PAGE_MAX = 20_000;

/** Two empty pages. */
export function blankForumPages(): ForumPages {
	return { rules: '', about: '' };
}

/** Neither page written. */
export function noForumPages(): ForumPagesSet {
	return { rules: false, about: false };
}

/**
 * A stored pages body with both keys. dmart leaves empty strings out of what it returns, so a
 * missing page is '' (and so is anything that is not a string).
 */
export function normalizeForumPages(raw: unknown): ForumPages {
	const o =
		raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
	return {
		rules: typeof o.rules === 'string' ? o.rules : '',
		about: typeof o.about === 'string' ? o.about : ''
	};
}

/** The stored flags: only a stored `true` says a page is written (an older forum has none). */
export function normalizeForumPagesSet(raw: unknown): ForumPagesSet {
	const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
	return { rules: o.rules === true, about: o.about === true };
}

/** Which pages hold text (blank text is no page). */
export function forumPagesSet(p: ForumPages): ForumPagesSet {
	return { rules: p.rules.trim() !== '', about: p.about.trim() !== '' };
}

/** The i18n keys (sitepages area) of what makes the pages unsavable; none when fine. */
export function forumPagesErrors(p: ForumPages): string[] {
	return FORUM_PAGE_KEYS.some((k) => p[k].length > FORUM_PAGE_MAX)
		? ['sitepages.err_too_long']
		: [];
}
