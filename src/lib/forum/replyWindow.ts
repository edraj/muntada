/**
 * Pure paging logic for a thread's replies: a contiguous window of reply pages `[start, end)`.
 * The page mounts only the window; "load earlier" and "load more" grow it by one page, and a
 * jump to a reply (`#<shortname>`) moves it to start AT the reply's page.
 */
export interface ReplyWindow {
	start: number;
	end: number;
}

export const FIRST_WINDOW: ReplyWindow = { start: 0, end: 1 };

/** Pages a jump loads: the target page and one more (replies created in the same millisecond may sort either way). */
const JUMP_PAGES = 2;

export function windowPages(w: ReplyWindow): number[] {
	return Array.from({ length: Math.max(0, w.end - w.start) }, (_, i) => w.start + i);
}

export function loadLater(w: ReplyWindow): ReplyWindow {
	return { start: w.start, end: w.end + 1 };
}

export function loadEarlier(w: ReplyWindow): ReplyWindow {
	return { start: Math.max(0, w.start - 1), end: w.end };
}

/** The window for a jump to page `p`: kept when it already holds p and p+1, else starting at p. */
export function placeWindow(w: ReplyWindow, p: number): ReplyWindow {
	const page = Math.max(0, Math.floor(p));
	if (w.start <= page && page + JUMP_PAGES <= w.end) return w;
	return { start: page, end: page + JUMP_PAGES };
}

/** Replies before the window (all pages before `start` are full). */
export function earlierCount(w: ReplyWindow, pageSize: number): number {
	return w.start * pageSize;
}

export function laterCount(w: ReplyWindow, total: number, pageSize: number): number {
	return Math.max(0, total - w.end * pageSize);
}

export function hasLater(w: ReplyWindow, total: number, pageSize: number): boolean {
	return laterCount(w, total, pageSize) > 0;
}

/**
 * Replies after the shown pages, the first `loadedPages` of the window ("Load more (N left)"):
 * a page of the window that failed or still loads counts as left.
 */
export function laterThanShown(
	w: ReplyWindow,
	loadedPages: number,
	total: number,
	pageSize: number
): number {
	return laterCount({ start: w.start, end: w.start + loadedPages }, total, pageSize);
}

/** A page of the window as the thread page holds it (a cached query). */
export interface WindowPage {
	readonly data: unknown;
	readonly error: unknown;
	readonly loading: boolean;
}

/**
 * "Load more" while a page after the shown ones is missing (it failed, or still loads): the
 * missing pages to fetch again, leaving those already loading. Empty when none is missing (then
 * Load more grows the window).
 */
export function pagesToRetry<P extends WindowPage>(pages: readonly P[], loadedPages: number): P[] {
	return pages.slice(loadedPages).filter((p) => !p.loading && !p.data);
}

/** A page that failed and isn't loading again: a jump onto it ends (a retry still loading is a wait). */
export function pageFailed(p: WindowPage): boolean {
	return !!p.error && !p.data && !p.loading;
}

export type JumpPhase = 'locating' | 'loading' | 'done' | 'missing';

export interface JumpInput {
	/** Where the jump to the current target stands (null: not started). */
	phase: JumpPhase | null;
	/** The target post is rendered (the first post, or a reply in the loaded window). */
	found: boolean;
	/** The window's first page has data. */
	firstLoaded: boolean;
	/** A page of the window is (re)loading. */
	windowLoading: boolean;
}

/**
 * What a jump does next: `scroll` to the target, `locate` its page (locateReply), `missing` (the
 * placed window loaded without it), or `wait` / `idle`. Re-evaluated whenever an input changes,
 * so a jump never sticks on "locating" once its pages are in.
 */
export function jumpStep(s: JumpInput): 'scroll' | 'locate' | 'missing' | 'wait' | 'idle' {
	if (s.found) return s.phase === 'done' ? 'idle' : 'scroll';
	switch (s.phase) {
		case 'done':
		case 'missing':
		case 'locating':
			return 'idle';
		case 'loading':
			return s.windowLoading ? 'wait' : 'missing';
		default:
			return s.firstLoaded && !s.windowLoading ? 'locate' : 'wait';
	}
}
