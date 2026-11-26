import { isSafeTag } from '$lib/model/tags';
import type { Category, ForumSettings, Locale, Thread } from '$lib/model/types';
import {
	categoryHead,
	homeHead,
	isPrivatePath,
	pageHead,
	pickText,
	threadHead,
	threadPath,
	userPagePath,
	visitorCanRead,
	type CategoryInput,
	type HeadModel,
	type SiteInput,
	type ThreadInput
} from './head';
import type { SeoPage } from './page.svelte';

/** svelte-i18n's `$_` with ICU values. */
export type Translate = (key: string, values?: Record<string, string>) => string;

export interface RouteHeadInput {
	/** The site's origin (location.origin). */
	origin: string;
	/** The URL's pathname, as the browser has it (percent-encoded). */
	path: string;
	/** SvelteKit's route id (groups included), null when no route matched. */
	routeId: string | null;
	params: Partial<Record<string, string>>;
	/** The page is an error page. */
	error: boolean;
	locale: Locale;
	settings: ForumSettings | null;
	categories: readonly Category[];
	/** The forum's icon or logo, absolute and public, or null. */
	image: string | null;
	/** What the page published (useSeo). */
	page: SeoPage | null;
	/** Null until the app's strings are loaded: the head is then the forum's name alone. */
	t: Translate | null;
}

/** Private pages' titles, by path prefix (the rest show the forum's name alone). */
const PRIVATE_TITLES: readonly [RegExp, string][] = [
	[/^\/admin(\/|$)/, 'common.admin_title'],
	[/^\/setup(\/|$)/, 'seo.setup'],
	[/^\/login(\/|$)/, 'common.sign_in'],
	[/^\/register(\/|$)/, 'common.register'],
	[/^\/reset(\/|$)/, 'auth.reset_title'],
	[/^\/saved(\/|$)/, 'shell.list_saved'],
	[/^\/notifications(\/|$)/, 'shell.notifications'],
	[/^\/following(\/|$)/, 'shell.list_following'],
	[/^\/new(\/|$)/, 'common.new_thread'],
	[/^\/search(\/|$)/, 'common.search'],
	[/^\/members(\/|$)/, 'members.title']
];

/** The lists that may be the home page (`home.default_view`), by route. */
const HOME_LISTS: Record<string, { view: string; title: string }> = {
	'/latest': { view: 'latest', title: 'shell.list_latest' },
	'/top': { view: 'top', title: 'shell.list_top' },
	'/categories': { view: 'categories', title: 'shell.categories' }
};

const NOT_FOUND = 'pages.not_found_title';

function decoded(path: string): string {
	try {
		return decodeURI(path);
	} catch {
		return path;
	}
}

/** The category, then its parents up to the root, as the head names them. */
function categoryInput(c: Category, locale: Locale): CategoryInput {
	return {
		key: c.key,
		name: pickText(c.name, locale) || c.key,
		description: pickText(c.description, locale)
	};
}

/** `c`'s parents a visitor can read, the root first (a cycle stops the walk). */
function parentsOf(c: Category, categories: readonly Category[], locale: Locale): CategoryInput[] {
	const out: CategoryInput[] = [];
	const seen = new Set([c.key]);
	let at = c.parent ? categories.find((x) => x.key === c.parent) : undefined;
	while (at && !seen.has(at.key)) {
		seen.add(at.key);
		if (visitorCanRead(at.tier, false)) out.unshift(categoryInput(at, locale));
		const parent: string | null = at.parent;
		at = parent ? categories.find((x) => x.key === parent) : undefined;
	}
	return out;
}

/** An ISO instant, or undefined for a missing or unreadable one. */
function iso(v: string | Date | null | undefined): string | undefined {
	if (!v) return undefined;
	const d = v instanceof Date ? v : new Date(v);
	return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** The thread as the shared head takes it. */
export function threadInput(
	t: Thread,
	o: { author: string | null; comments: number | null }
): ThreadInput {
	return {
		category: t.category,
		shortname: t.shortname,
		title: t.body.title,
		body: t.body.body,
		author: { shortname: t.owner, name: o.author ?? '' },
		published: iso(t.createdAt) ?? new Date(0).toISOString(),
		modified: iso(t.body.edited_at),
		comments: o.comments,
		tags: t.body.tags
	};
}

/**
 * The head of the page at `path`: its title ("Thread · Category · Forum"), description,
 * canonical URL, Open Graph and Twitter tags and JSON-LD, or `noindex` where a visitor can't
 * read it (private pages, what members-only or staff tiers hold, everything while the forum
 * requires sign-in, missing and deleted content, error pages). Null before the forum's
 * settings are in.
 */
export function routeHead(i: RouteHeadInput): HeadModel | null {
	const s = i.settings;
	if (!s) return null;
	const site: SiteInput = {
		origin: i.origin,
		name: pickText(s.name, i.locale),
		tagline: pickText(s.tagline, i.locale),
		locale: i.locale,
		image: i.image
	};
	const simple = (titleParts: string[], index: boolean, path = i.path) =>
		pageHead(site, { path, titleParts, index });
	const t = i.t;
	if (!t) {
		// booting: the name alone (no robots tag yet, which the page's own could contradict)
		const head = pageHead(site, { path: i.path, titleParts: [], index: false });
		return { ...head, meta: [], links: [], jsonLd: [] };
	}
	const requireLogin = s.access.require_login_to_read;
	const open = !requireLogin;
	const route = i.routeId?.replace(/\/\([^)]*\)/g, '') || (i.routeId ? '/' : null);
	if (i.error || !route) return simple([t(NOT_FOUND)], false);
	const path = decoded(i.path);
	if (isPrivatePath(path)) {
		const key = PRIVATE_TITLES.find(([re]) => re.test(path))?.[1];
		return simple(key ? [t(key)] : [], false);
	}
	const category = (key: string | undefined) =>
		key ? i.categories.find((c) => c.key === key) : undefined;

	switch (route) {
		case '/':
			return homeHead(site, { index: open });
		case '/latest':
		case '/top':
		case '/categories': {
			const list = HOME_LISTS[route];
			return simple([t(list.title)], open, s.home.default_view === list.view ? '/' : route);
		}
		case '/c/[cat]': {
			const c = category(i.params.cat);
			if (!c) return simple([t(NOT_FOUND)], false);
			return categoryHead(site, {
				category: categoryInput(c, i.locale),
				parents: parentsOf(c, i.categories, i.locale),
				index: visitorCanRead(c.tier, requireLogin)
			});
		}
		case '/t/[cat]/[thread]': {
			const c = category(i.params.cat);
			if (!c || !i.params.thread) return simple([t(NOT_FOUND)], false);
			const own = threadPath(c.key, i.params.thread);
			const p = i.page?.kind === 'thread' && i.page.path === own ? i.page : null;
			if (p?.missing) return simple([t(NOT_FOUND)], false);
			const cat = categoryInput(c, i.locale);
			const index = visitorCanRead(c.tier, requireLogin);
			// while the thread loads: the category's name, at the thread's own address
			if (!p?.thread) return simple([cat.name], index, own);
			return threadHead(site, {
				category: cat,
				parents: parentsOf(c, i.categories, i.locale),
				thread: threadInput(p.thread, p),
				index
			});
		}
		case '/events':
			return simple([t('events.title')], open);
		case '/tag/[tag]': {
			// a tag the tag rule refuses has no page (it lists nothing)
			const tag = i.params.tag ?? '';
			return simple([t('pages.tag_title', { tag })], open && isSafeTag(tag));
		}
		case '/u/[user]': {
			const user = i.params.user ?? '';
			const p = i.page?.kind === 'profile' && i.page.path === userPagePath(user) ? i.page : null;
			// members' profiles stay out of search results, like the members directory
			return simple([p?.name || user], false);
		}
		default:
			return simple([], open);
	}
}
