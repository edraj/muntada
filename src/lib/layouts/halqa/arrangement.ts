/*
 * How Halqa's shell lays out a page (spec 2026-12-03 §4), as pure functions of the route, the
 * forum's settings and categories:
 * - a conversation list (Latest, Following, Top this week, a category drawn in Halqa): the page in
 *   the list column, an empty chat pane beside it on a wide screen;
 * - a thread drawn in Halqa: the page in the chat pane, with a conversation list beside it on a
 *   wide screen (the list it was opened from, else the home list);
 * - every other page (the categories index, search, a profile, the new-thread form, Saved, a
 *   category or thread whose own layout isn't Halqa): one wide pane.
 */
import type { Category, ForumSettings } from '$lib/model/types';
import { listUrl, navAt } from '$lib/nav';
import type { LayoutKey } from '../keys';
import { contentLayout } from '../resolve';

/** The thread page's route id. */
export const THREAD_ROUTE = '/(front)/t/[cat]/[thread]';

/** The lists a conversation list may be. */
export type ConversationListKey = 'latest' | 'following' | 'top';

/** A conversation list: one of the lists, or a category's; `url` is its page's address. */
export type ConversationList =
	{ list: ConversationListKey; url: `/${string}` } | { category: Category; url: `/${string}` };

export type Arrangement =
	{ kind: 'list'; current: ConversationList } | { kind: 'thread' } | { kind: 'wide' };

type Home = Pick<ForumSettings, 'home'> | null;

const LISTS: readonly string[] = ['latest', 'following', 'top'];

export interface PageAt {
	/** The page's route id (SvelteKit's `page.route.id`). */
	routeId: string | null;
	pathname: string;
	/** A thread page's category key (its `cat` param). */
	catParam: string | null;
	settings: Home;
	/** The navigation's snapshot of the categories (pageLayout.categories). */
	categories: readonly Category[];
	/** The forum's layout. */
	forum: LayoutKey;
}

/**
 * The category `key` among `categories` when it is drawn in Halqa (its own layout, else its
 * parent's, else the forum's).
 */
function halqaCategory(key: string, at: PageAt): Category | null {
	const c = at.categories.find((x) => x.key === key);
	return c && contentLayout(at.forum, c, at.categories) === 'halqa' ? c : null;
}

/** The arrangement of the page at `at`. */
export function arrangementFor(at: PageAt): Arrangement {
	if (at.routeId === THREAD_ROUTE) {
		// a thread whose category is unknown (still loading, or not readable) is drawn in the
		// forum's layout, as the thread page does
		const c = at.catParam ? at.categories.find((x) => x.key === at.catParam) : null;
		return contentLayout(at.forum, c ?? null, at.categories) === 'halqa'
			? { kind: 'thread' }
			: { kind: 'wide' };
	}
	const where = navAt(at.pathname, at.settings);
	if (!where) return { kind: 'wide' };
	if ('category' in where) {
		const c = halqaCategory(where.category, at);
		return c
			? { kind: 'list', current: { category: c, url: categoryUrl(c.key) } }
			: { kind: 'wide' };
	}
	if (!LISTS.includes(where.list) || at.forum !== 'halqa') return { kind: 'wide' };
	const list = where.list as ConversationListKey;
	return { kind: 'list', current: { list, url: listUrl(list, at.settings) } };
}

const categoryUrl = (key: string): `/${string}` => `/c/${encodeURIComponent(key)}`;

/** The home page's list, as a conversation list (Top when the home page shows it, else Latest). */
export function homeList(settings: Home): ConversationList {
	const list: ConversationListKey = settings?.home.default_view === 'top' ? 'top' : 'latest';
	return { list, url: listUrl(list, settings) };
}

/**
 * The conversation list beside a thread: the list at `from` (the list the thread was opened from,
 * listMemory's) when it is one of Halqa's (Following only for a member), else the home list.
 */
export function listBeside(
	from: string | null,
	at: Pick<PageAt, 'settings' | 'categories' | 'forum'>,
	member: boolean
): ConversationList {
	const where = from ? navAt(from, at.settings) : null;
	if (where && 'category' in where) {
		const c = halqaCategory(where.category, { ...at, routeId: null, pathname: '', catParam: null });
		if (c) return { category: c, url: categoryUrl(c.key) };
	} else if (where && LISTS.includes(where.list) && (member || where.list !== 'following')) {
		const list = where.list as ConversationListKey;
		return { list, url: listUrl(list, at.settings) };
	}
	return homeList(at.settings);
}

/** A stable id for a conversation list (keys its list column). */
export function listId(l: ConversationList): string {
	return 'category' in l ? `c:${l.category.key}` : l.list;
}
