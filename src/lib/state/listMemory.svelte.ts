/*
 * List memory (Daftar spec §6.4): what a list looked like when a thread was opened from it, so
 * Esc (or Back) returns to the same scroll position and focused row, and the thread page can step
 * to the previous and next thread of that list. URLs are app paths without the base path: a list
 * page's pathname ('/', '/top', '/c/<cat>') and `threadUrl()` for the threads. It lives in this
 * tab's memory only: a reload starts afresh.
 */

interface Memory {
	listUrl: string;
	threadUrls: string[];
	focus: number | null;
	scrollY: number;
}

/** Lists kept at once; the oldest visit is forgotten first. */
const MAX_LISTS = 20;

/** Most recently remembered first. Reactive, so a page can derive its neighbors. */
let lists = $state.raw<Memory[]>([]);

/** Remembers a list as it is now: its thread URLs in order, the focused row and the scroll. */
export function rememberList(
	listUrl: string,
	threadUrls: string[],
	focus: number | null,
	scrollY: number
): void {
	const entry: Memory = {
		listUrl,
		threadUrls: [...threadUrls],
		focus: focus !== null && focus >= 0 && focus < threadUrls.length ? focus : null,
		scrollY: Math.max(0, scrollY)
	};
	lists = [entry, ...lists.filter((m) => m.listUrl !== listUrl)].slice(0, MAX_LISTS);
}

/** The focused row and scroll position a list was left at, or null if it was never remembered. */
export function recallList(listUrl: string): { focus: number | null; scrollY: number } | null {
	const m = lists.find((x) => x.listUrl === listUrl);
	return m ? { focus: m.focus, scrollY: m.scrollY } : null;
}

/**
 * The threads before and after `threadUrl` in the list it was opened from (the list remembered
 * last that holds it), and that list's URL; all null when no remembered list holds it.
 */
export function neighbors(threadUrl: string): {
	prev: string | null;
	next: string | null;
	listUrl: string | null;
} {
	for (const m of lists) {
		const i = m.threadUrls.indexOf(threadUrl);
		if (i < 0) continue;
		return {
			prev: m.threadUrls[i - 1] ?? null,
			next: m.threadUrls[i + 1] ?? null,
			listUrl: m.listUrl
		};
	}
	return { prev: null, next: null, listUrl: null };
}

/** Forgets every list (a fresh start, as after a reload). */
export function forgetLists(): void {
	lists = [];
}
