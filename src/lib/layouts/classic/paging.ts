/*
 * Numbered pages of a thread (layout themes spec §6.5 & SEO pagination), pure: page N is the
 * main list's reply page N - 1 (`pageSize` replies, from `settings.threads.replies_per_page`:
 * 10 | 25 | 50, default 50), named by `?page=N`, with the opening post above page 1.
 * Pages count the main list only, as `openingFor` and `jumpPlace` do: a side conversation's
 * replies stay with their host. Post #1 is the opening post, so main reply i is #(i + 2).
 */
import type { OpeningPoint } from '$lib/components/thread/opening';
import { REPLIES_PAGE } from '$lib/forum/replies';
import type { ReplyWindow } from '$lib/forum/replyWindow';

/** How many pages a main list of `mainLength` replies takes: at least 1 (the opening post's). */
export function pageCount(mainLength: number, pageSize: number = REPLIES_PAGE): number {
	return Math.max(1, Math.ceil(mainLength / pageSize));
}

/**
 * The page `?page=` names: null when it is absent or not a positive whole number, else at most
 * `count` (pass Infinity while the count isn't known).
 */
export function pageFromQuery(q: string | null, count: number): number | null {
	if (q === null || !/^\d+$/.test(q)) return null;
	const n = Number(q);
	return n >= 1 ? Math.min(n, count) : null;
}

/** The page (from 1) holding main reply `mainIndex`. */
export function pageOf(mainIndex: number, pageSize: number = REPLIES_PAGE): number {
	return Math.floor(mainIndex / pageSize) + 1;
}

/** The reply window that shows page `page`: its one reply page. */
export function pageWindow(page: number): ReplyWindow {
	return { start: page - 1, end: page };
}

/**
 * Where read tracking's passes start from once page `page` is shown (its `landing`, a main
 * index): the page's top, so passing a reply passes those above it on the page, or none (null)
 * for a page entered at its last post (`k` across its first post), whose reader has seen only
 * that post: passing it must not pass the whole page above it.
 */
export function landingOnPage(
	page: number,
	at: 'top' | 'first' | 'last' | null,
	pageSize: number = REPLIES_PAGE
): number | null {
	return at === 'last' ? null : (page - 1) * pageSize;
}

/** The "#N" of main reply `mainIndex`: #1 is the opening post. */
export function postNumber(mainIndex: number): number {
	return mainIndex + 2;
}

/**
 * The page a visit opens on: the one `?page=` names, else the one holding the opening point's
 * reply (`anchor`, a main-list index: the first unread reply or its host), else page 1.
 */
export function openingPage(
	q: string | null,
	anchor: number | null,
	count: number,
	pageSize: number = REPLIES_PAGE
): number {
	return (
		pageFromQuery(q, count) ?? (anchor === null ? 1 : Math.min(pageOf(anchor, pageSize), count))
	);
}

/**
 * A visit's opening point (`openingFor`, or the top) on numbered pages: the window of the page it
 * opens on (`openingPage`), keeping the opening point (the reply it scrolls to, the conversation
 * it opens) only when it is on that page.
 */
export function pagedOpening(
	o: OpeningPoint,
	q: string | null,
	count: number,
	pageSize: number = REPLIES_PAGE
): OpeningPoint {
	const page = openingPage(q, o.anchor, count, pageSize);
	const here = o.anchor !== null && pageOf(o.anchor, pageSize) === page;
	return { window: pageWindow(page), anchor: here ? o.anchor : null, side: here ? o.side : null };
}

/**
 * What `j` (dir 1) or `k` (dir -1) does at a page's edge, before `jkMove`: on the page's last
 * post (`focused` of its `count` posts) `j` opens the next page at its first post, and on its
 * first post `k` opens the previous page at its last. Null otherwise (the move stays on the page).
 */
export function jkPage(
	focused: number | null,
	count: number,
	dir: 1 | -1,
	page: number,
	pages: number
): { page: number; at: 'first' | 'last' } | null {
	if (focused === null || count < 1) return null;
	if (dir === 1 && focused === count - 1 && page < pages) return { page: page + 1, at: 'first' };
	if (dir === -1 && focused === 0 && page > 1) return { page: page - 1, at: 'last' };
	return null;
}
