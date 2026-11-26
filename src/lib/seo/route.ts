import { isSafeTag } from '$lib/model/tags';
import { canonicalOrigin, normalizeSeoSettings } from '$lib/model/seo';
import type { Category, ForumSettings, Locale, Thread } from '$lib/model/types';
import {
	FEED_PATH,
	categoryFeedPath,
	categoryHead,
	categoryPagePath,
	eventsHead,
	eventsPagePath,
	extractPostImages,
	forumPageHead,
	homeHead,
	isPrivatePath,
	pageHead,
	pickText,
	tagHead,
	tagPagePath,
	threadHead,
	threadPath,
	userPagePath,
	visitorCanRead,
	type CategoryInput,
	type CommentInput,
	type HeadModel,
	type ImageResolveOptions,
	type SiteInput,
	type ThreadInput
} from './head';
import type { SeoPage } from './page.svelte';

/** svelte-i18n's `$_` with ICU values. */
export type Translate = (key: string, values?: Record<string, string>) => string;

export interface RouteHeadInput {
	/** The site's origin (location.origin); settings.seo.public_url overrides when set. */
	origin: string;
	/** The URL's pathname, as the browser has it (percent-encoded). */
	path: string;
	/** Optional `?page=` value from the URL query string. */
	queryPage?: string | null;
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
	/** The forum's custom social card image (`social_image`), absolute and public, or null. */
	socialImage?: string | null;
	/** Public DMART base URL for extracting verified uploaded post images from thread bodies. */
	publicDmartUrl?: string | null;
	/** Forum space name for verifying uploaded post images. */
	space?: string | null;
	/** What the page published (useSeo). */
	page: SeoPage | null;
	/** Null until the app's strings are loaded: the head is then the forum's name alone. */
	t: Translate | null;
	/**
	 * The site serves the generator's RSS feeds (feeds.svelte.ts): the home page and the
	 * categories a visitor reads name theirs.
	 */
	feeds?: boolean;
}

/** The route without its groups ('/(front)/c/[cat]' is '/c/[cat]'); null when none matched. */
function plainRoute(routeId: string | null): string | null {
	return routeId?.replace(/\/\([^)]*\)/g, '') || (routeId ? '/' : null);
}

/**
 * The RSS feed the generator writes for the page, if any: the forum's for the home page, a
 * category's for a category a visitor reads; none while the forum requires sign-in or disallows
 * indexing. Only such a page asks whether the site serves feeds.
 */
export function routeFeed(
	i: Pick<RouteHeadInput, 'routeId' | 'params' | 'error' | 'settings' | 'categories'>
): string | null {
	const s = i.settings;
	if (!s || i.error || s.access.require_login_to_read || s.seo?.allow_indexing === false)
		return null;
	const route = plainRoute(i.routeId);
	if (route === '/') return FEED_PATH;
	if (route !== '/c/[cat]') return null;
	const c = i.categories.find((x) => x.key === i.params.cat);
	return c && visitorCanRead(c.tier, false) ? categoryFeedPath(c.key) : null;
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
	[/^\/members(\/|$)/, 'members.title'],
	[/^\/missed(\/|$)/, 'missed.title'],
	[/^\/scheduled(\/|$)/, 'scheduled.page_title']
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

function parsePositivePage(q: string | null | undefined): number {
	if (!q || !/^\d+$/.test(q)) return 1;
	const n = Number(q);
	return Number.isInteger(n) && n > 1 ? n : 1;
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
	o: {
		author: string | null;
		comments: number | null;
		qa?: boolean;
		acceptedReply?: CommentInput | null;
		locale?: Locale;
		imageOpts?: ImageResolveOptions;
	}
): ThreadInput {
	const images = o.imageOpts ? extractPostImages(t.body.body, o.imageOpts).map((x) => x.url) : [];
	return {
		category: t.category,
		shortname: t.shortname,
		title: t.body.title,
		body: t.body.body,
		author: { shortname: t.owner, name: o.author ?? '' },
		published: iso(t.createdAt) ?? new Date(0).toISOString(),
		modified: iso(t.body.edited_at),
		comments: o.comments,
		tags: t.body.tags,
		qa: o.qa === true,
		acceptedReply: o.qa ? (o.acceptedReply ?? null) : null,
		event: t.body.event ?? null,
		images,
		locale: o.locale
	};
}

/**
 * The head of the page at `path`: its title ("Thread · Category · Forum"), description,
 * canonical URL, Open Graph and Twitter tags and JSON-LD, or `noindex` where a visitor can't
 * read it (private pages, what members-only or staff tiers hold, everything while the forum
 * requires sign-in or `allow_indexing === false`, missing and deleted content, error pages).
 * Null before the forum's settings are in.
 */
export function routeHead(i: RouteHeadInput): HeadModel | null {
	const s = i.settings;
	if (!s) return null;
	const seo = normalizeSeoSettings(s.seo);
	const origin = canonicalOrigin(seo, i.origin);
	const site: SiteInput = {
		origin,
		name: pickText(s.name, i.locale),
		tagline: pickText(s.tagline, i.locale),
		locale: i.locale,
		image: i.image,
		socialImage: i.socialImage ?? null,
		verification: seo.verification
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
	const allowIndexing = seo.allow_indexing;
	const open = !requireLogin && allowIndexing;
	const route = plainRoute(i.routeId);
	if (i.error || !route) return simple([t(NOT_FOUND)], false);
	const path = decoded(i.path);
	if (isPrivatePath(path)) {
		const key = PRIVATE_TITLES.find(([re]) => re.test(path))?.[1];
		return simple(key ? [t(key)] : [], false);
	}
	const category = (key: string | undefined) =>
		key ? i.categories.find((c) => c.key === key) : undefined;
	const imageOpts: ImageResolveOptions | undefined =
		i.publicDmartUrl || origin
			? { publicDmartUrl: i.publicDmartUrl ?? null, origin, space: i.space ?? null }
			: undefined;

	switch (route) {
		case '/':
			return homeHead(site, { index: open, feed: !!i.feeds });
		case '/latest':
		case '/top':
		case '/categories': {
			const list = HOME_LISTS[route];
			return simple([t(list.title)], open, s.home.default_view === list.view ? '/' : route);
		}
		case '/c/[cat]': {
			const c = category(i.params.cat);
			if (!c) return simple([t(NOT_FOUND)], false);
			const own = categoryPagePath(c.key);
			const p = i.page?.kind === 'category' && i.page.path === own ? i.page : null;
			const pageNum = p?.page ?? parsePositivePage(i.queryPage);
			return categoryHead(site, {
				category: categoryInput(c, i.locale),
				parents: parentsOf(c, i.categories, i.locale),
				index: allowIndexing && visitorCanRead(c.tier, requireLogin),
				feed: !!i.feeds,
				page: pageNum,
				items: p?.items
			});
		}
		case '/t/[cat]/[thread]': {
			const c = category(i.params.cat);
			if (!c || !i.params.thread) return simple([t(NOT_FOUND)], false);
			const own = threadPath(c.key, i.params.thread);
			const p = i.page?.kind === 'thread' && i.page.path === own ? i.page : null;
			if (p?.missing) return simple([t(NOT_FOUND)], false);
			const cat = categoryInput(c, i.locale);
			const index = allowIndexing && visitorCanRead(c.tier, requireLogin);
			const pageNum = p?.page ?? parsePositivePage(i.queryPage);
			// while the thread loads: the category's name, at the thread's own address
			if (!p?.thread) return simple([cat.name], index, own);
			const qa =
				typeof p.qa === 'boolean'
					? p.qa
					: s.post_types.some((pt) => pt.key === p.thread?.postType && pt.qa);
			return threadHead(site, {
				category: cat,
				parents: parentsOf(c, i.categories, i.locale),
				thread: threadInput(p.thread, {
					author: p.author,
					comments: p.comments,
					qa,
					acceptedReply: p.acceptedReply,
					locale: i.locale,
					imageOpts
				}),
				comments: p.loadedComments ?? [],
				index,
				page: pageNum
			});
		}
		case '/events': {
			const p = i.page?.kind === 'events' && i.page.path === eventsPagePath() ? i.page : null;
			return eventsHead(site, {
				title: t('events.title'),
				index: open && s.features.events,
				items: p?.items
			});
		}
		case '/rules':
		case '/about': {
			const key = route === '/rules' ? 'rules' : 'about';
			const title = t(`sitepages.${key}_title`);
			const p = i.page?.kind === 'forumpage' && i.page.path === route ? i.page : null;
			if (p?.missing) return simple([t(NOT_FOUND)], false);
			// while it loads: its title, indexable as far as the settings know it is written
			if (!p?.text) return simple([title], open && s.pages[key]);
			return forumPageHead(site, { key, title, text: p.text, index: open });
		}
		case '/tag/[tag]': {
			// a tag the tag rule refuses has no page (it lists nothing)
			const tag = i.params.tag ?? '';
			const safe = isSafeTag(tag);
			const own = safe ? tagPagePath(tag) : '';
			const p = i.page?.kind === 'tag' && i.page.path === own ? i.page : null;
			const title = t('pages.tag_title', { tag });
			if (!safe) return simple([title], false);
			const belowMin = typeof p?.total === 'number' && p.total < seo.tag_min_threads;
			const indexTag = open && seo.index_tags && !belowMin;
			return tagHead(site, {
				tag,
				title,
				index: indexTag,
				robots: !open ? 'noindex' : !indexTag ? 'noindex, follow' : undefined,
				items: p?.items
			});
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
