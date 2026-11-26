// Classic's breadcrumb (pure): forum › section › parent › category, or forum › list.
import { pickText } from '$lib/format';
import arClassic from '$lib/i18n/ar/classic.json';
import arShell from '$lib/i18n/ar/shell.json';
import enClassic from '$lib/i18n/en/classic.json';
import enShell from '$lib/i18n/en/shell.json';
import type { Category, ForumSettings, Locale } from '$lib/model/types';
import { listUrl, navAt } from '$lib/nav';

export interface Crumb {
	label: string;
	/** Null for the section: it has no page of its own. */
	href: `/${string}` | null;
}

const WORDS: Record<Locale, Record<string, string>> = {
	en: { ...enShell, ...enClassic.shell },
	ar: { ...arShell, ...arClassic.shell }
};
const THREAD = /^\/t\/([^/]+)\/[^/]+\/?$/;

function decode(s: string): string | null {
	try {
		return decodeURIComponent(s);
	} catch {
		return null;
	}
}

/** Labels are localised, hrefs come from `nav.ts`; a thread's crumbs end at its category. */
export function crumbsFor(
	pathname: string,
	settings: ForumSettings,
	categories: readonly Category[],
	locale: Locale
): Crumb[] {
	const crumbs: Crumb[] = [{ label: pickText(settings.name, locale), href: '/' }];
	const at = navAt(pathname, settings);
	const thread = THREAD.exec(pathname);
	const key = at && 'category' in at ? at.category : thread ? decode(thread[1]) : null;

	if (at && 'list' in at) {
		if (pathname.replace(/\/+$/, '') !== '') {
			const word = at.list === 'categories' ? 'index' : `list_${at.list}`;
			crumbs.push({ label: WORDS[locale][word], href: listUrl(at.list, settings) });
		}
		return crumbs;
	}
	if (key === null) return crumbs;

	const chain: Category[] = [];
	for (let c = categories.find((x) => x.key === key); c && chain.length < 8;) {
		chain.unshift(c);
		const parent: string | null = c.parent;
		c = parent ? categories.find((x) => x.key === parent) : undefined;
	}
	const section = settings.sections?.find((s) => s.key === chain[0]?.section);
	if (section) crumbs.push({ label: pickText(section.name, locale) || section.key, href: null });
	for (const c of chain) {
		crumbs.push({
			label: pickText(c.name, locale) || c.key,
			href: `/c/${encodeURIComponent(c.key)}`
		});
	}
	return crumbs;
}

/**
 * Whether the crumbs name the page itself, so their last is the current page: on the home page,
 * a list and a category page whose category is known. Not on a thread (its crumbs end at its
 * category) or a page the crumbs don't reach (search, New thread, a profile: just the forum).
 */
export function crumbsArePage(
	pathname: string,
	settings: ForumSettings,
	crumbs: readonly Crumb[]
): boolean {
	const at = navAt(pathname, settings);
	if (!at) return false;
	if ('list' in at) return true;
	return crumbs.at(-1)?.href === `/c/${encodeURIComponent(at.category)}`;
}

/** The category a category page or a thread page is under, else null (for New thread's link). */
export function pathCategory(pathname: string): string | null {
	const m = /^\/(?:c|t)\/([^/]+)/.exec(pathname);
	return m ? decode(m[1]) : null;
}
