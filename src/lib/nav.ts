import { resolve } from '$app/paths';
import type { ResolvedPathname } from '$app/types';
import type { ListKey } from '$lib/forum/lists';
import type { ForumSettings } from '$lib/model/types';

/**
 * An internal navigation target for `<a href>` and `goto()`: a pathname starting with '/',
 * optionally with `?search` / `#hash` (encode dynamic parts yourself, e.g. with userUrl/threadUrl
 * or encodeURIComponent). Prefixes the base path, and is typed `ResolvedPathname`, which is what
 * the `svelte/no-navigation-without-resolve` lint rule asks for.
 *
 * Use this instead of calling `resolve()` from `$app/paths` directly: its route-id overloads
 * currently fail svelte-check under TypeScript 6 ("Expected 2 arguments") for every route.
 */
export function href(path: `/${string}`): ResolvedPathname {
	return (resolve as unknown as (p: string) => ResolvedPathname)(path);
}

/**
 * A list of the rail: one of the thread lists, or Saved (the member's saved posts, threads and
 * replies, so not a thread list of its own: its page is `/saved`).
 */
export type NavList = ListKey | 'saved';

/** A rail entry: one of the lists, or the categories index. */
export type ListTarget = NavList | 'categories';

/** Only the home setting matters here; null/undefined while the settings load. */
type HomeSettings = Pick<ForumSettings, 'home'> | null | undefined;

/**
 * The route of each list and of the categories index, with the default home page (Latest).
 * When `home.default_view` is `top` or `categories`, `/` shows that one and Latest moves to
 * `/latest`: use `listUrl` (or `homeListUrl`) for links.
 */
export const LIST_URLS: Record<ListTarget, `/${string}`> = {
	latest: '/',
	following: '/following',
	saved: '/saved',
	top: '/top',
	categories: '/categories'
};

const homeView = (s: HomeSettings) => s?.home.default_view ?? 'latest';

/** Where Latest lives: `/`, or `/latest` when the home page shows Top or the categories index. */
export function homeListUrl(settings: HomeSettings): `/${string}` {
	return homeView(settings) === 'latest' ? '/' : '/latest';
}

/**
 * The link to a list or to the categories index under the forum's home setting: `/` for the one
 * the home page shows, its own route for the rest.
 */
export function listUrl(list: ListTarget, settings: HomeSettings): `/${string}` {
	if (list === homeView(settings)) return '/';
	if (list === 'latest') return '/latest';
	return LIST_URLS[list];
}

const MEMBER_LISTS: readonly NavList[] = ['latest', 'following', 'saved', 'top'];
/** The lists that are a signed-in member's own. */
const OWN_LISTS: readonly NavList[] = ['following', 'saved'];

/** The lists in rail order. Following and Saved need a signed-in member. */
export function listsFor(member: boolean): NavList[] {
	return MEMBER_LISTS.filter((k) => member || !OWN_LISTS.includes(k));
}

const LIST_ROUTES: Record<string, ListTarget> = {
	'/latest': 'latest',
	'/following': 'following',
	'/saved': 'saved',
	'/top': 'top',
	'/categories': 'categories'
};

/** A list page: one of the lists or the categories index, or one category. */
export type NavAt = { list: ListTarget } | { category: string };

/**
 * What a page shows, for the rail's current item and the list switcher: a list (the home page
 * counts as the list it shows), a category page, or null for every other page.
 */
export function navAt(pathname: string, settings: HomeSettings): NavAt | null {
	const path = pathname.replace(/\/+$/, '') || '/';
	if (path === '/') return { list: homeView(settings) };
	if (Object.hasOwn(LIST_ROUTES, path)) return { list: LIST_ROUTES[path] };
	const cat = /^\/c\/([^/]+)$/.exec(path);
	if (!cat) return null;
	try {
		return { category: decodeURIComponent(cat[1]) };
	} catch {
		return null;
	}
}

/**
 * The pages of their own that every layout's nav links to beside the lists and the categories
 * (one source for every layout: Default's rail and list switcher, Classic's band, Saha's and
 * Jawab's navs, and any layout added later). Members is for signed-in members only; Events for
 * everyone while the forum has events on. Rules and About are the forum's own pages
 * (forumPageLinks): in the menus of the layouts without a footer, in the footer of the others.
 */
export type PageLink = 'members' | 'events' | ForumPageLink;

/** The forum's Rules and About pages (model/forumPages.ts). */
export type ForumPageLink = 'rules' | 'about';

/** The route of each page link. */
export const PAGE_URLS: Record<PageLink, `/${string}`> = {
	members: '/members',
	events: '/events',
	rules: '/rules',
	about: '/about'
};

/** The i18n key of each page link's name (in the feature's own message area). */
export const PAGE_LINK_LABELS: Record<PageLink, string> = {
	members: 'members.nav',
	events: 'events.nav',
	rules: 'sitepages.rules',
	about: 'sitepages.about'
};

/** Only the settings a page link depends on; null/undefined while the settings load. */
type PageLinkSettings = Pick<ForumSettings, 'features'> | null | undefined;

/**
 * The page links a nav shows, in order: Members for a signed-in member, then Events while the
 * forum has them on (`features.events`; off until "Update forum" brought them to an older forum).
 */
export function pageLinks(o: { member: boolean; settings: PageLinkSettings }): PageLink[] {
	const out: PageLink[] = [];
	if (o.member) out.push('members');
	if (o.settings?.features.events === true) out.push('events');
	return out;
}

/** Only the settings the forum's own pages depend on; null/undefined while the settings load. */
type ForumPageSettings = Pick<ForumSettings, 'pages'> | null | undefined;

/**
 * The forum's own pages that are written (`pages`, which Admin › Settings › Pages keeps in step
 * with the text), Rules then About. A forum from before them has neither.
 */
export function forumPageLinks(settings: ForumPageSettings): ForumPageLink[] {
	const out: ForumPageLink[] = [];
	if (settings?.pages?.rules === true) out.push('rules');
	if (settings?.pages?.about === true) out.push('about');
	return out;
}

/** The page link `pathname` is on (for `aria-current`), or null. */
export function pageAt(pathname: string): PageLink | null {
	const path = pathname.replace(/\/+$/, '') || '/';
	for (const [k, url] of Object.entries(PAGE_URLS) as [PageLink, string][]) {
		if (path === url) return k;
	}
	return null;
}

/**
 * The pages of a member's own that the member menu links to (every layout's account menu, and
 * Default's phone "You" menu): What you missed (round 3).
 */
export type MemberMenuLink = 'missed';

/** The route of each member menu link. */
export const MEMBER_MENU_URLS: Record<MemberMenuLink, `/${string}`> = {
	missed: '/missed'
};

/** The i18n key of each member menu link's name (in the feature's own message area). */
export const MEMBER_MENU_LABELS: Record<MemberMenuLink, string> = {
	missed: 'missed.menu'
};

/** The member menu's links, in order: What you missed for a signed-in member. */
export function memberMenuLinks(o: { member: boolean }): MemberMenuLink[] {
	return o.member ? ['missed'] : [];
}

const AUTH_PAGE = /^\/(login|register|reset)(\/|$)/;

/** Sign in, then come back here (straight to /login from the sign-in pages themselves). */
export function loginUrl(pathname: string, search: string): `/${string}` {
	return AUTH_PAGE.test(pathname)
		? '/login'
		: `/login?next=${encodeURIComponent(pathname + search)}`;
}
