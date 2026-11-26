/*
 * Pure logic of the Daftar thread page (spec §6.4, §6.7): where a thread opens, which replies
 * fold, when a reply counts as seen (passed), where a link to a reply lands, and what `j`/`k` do.
 */
import { openingTarget, placeOf, type ReplyLayout } from '$lib/forum/conversations';
import { earlierCount, FIRST_WINDOW, placeWindow, type ReplyWindow } from '$lib/forum/replyWindow';
import type { ReadRecord } from '$lib/model/types';

/**
 * Where a thread opens: at the main-list reply with index `firstUnread`, on the window holding
 * its page. `folded` is the count of main-list replies before the anchor, which fold into "Show
 * N earlier replies"; `anchor` is the main-list index the page scrolls to. With none (no record,
 * or nothing new) the thread opens at the top.
 */
export function openingWindow(
	firstUnread: number | null,
	pageSize: number
): { window: ReplyWindow; folded: number; anchor: number | null } {
	if (firstUnread === null || !Number.isFinite(firstUnread) || firstUnread < 0) {
		return { window: FIRST_WINDOW, folded: 0, anchor: null };
	}
	const anchor = Math.floor(firstUnread);
	return {
		window: placeWindow(FIRST_WINDOW, Math.floor(anchor / pageSize)),
		folded: anchor,
		anchor
	};
}

/** The window without the pages past the last of `total` replies (always keeping its first). */
export function fitWindow(w: ReplyWindow, total: number, pageSize: number): ReplyWindow {
	const pages = Math.ceil(Math.max(0, total) / pageSize);
	return { start: w.start, end: Math.max(w.start + 1, Math.min(w.end, pages)) };
}

/** Where a visit opens: the main window, its anchor (a main-list index), the conversation. */
export interface OpeningPoint {
	window: ReplyWindow;
	anchor: number | null;
	side: { host: string; reply: string } | null;
}

/**
 * Where a member's visit opens: the first reply their record doesn't cover (`openingTarget`).
 * The main window lands on the page of that reply, or of its host when it is a side reply, which
 * is then the anchor; `side` names the conversation to open and the reply to open it at. No
 * record, or nothing new: the top.
 */
export function openingFor(
	layout: ReplyLayout,
	rec: ReadRecord | undefined,
	pageSize: number
): OpeningPoint {
	const target = openingTarget(layout, rec);
	const o = openingWindow(target?.main ?? null, pageSize);
	return {
		window: fitWindow(o.window, layout.main.length, pageSize),
		anchor: o.anchor,
		side: target?.host ? { host: target.host, reply: target.reply } : null
	};
}

/**
 * Where a link to reply `name` lands: the main-list page holding it, or holding its host for a
 * side reply (with that host, whose conversation opens at it); null when the index doesn't know
 * it.
 */
export function jumpPlace(
	layout: ReplyLayout,
	name: string,
	pageSize: number
): { page: number; host: string | null } | null {
	const place = placeOf(layout, name);
	return place ? { page: Math.floor(place.main / pageSize), host: place.host } : null;
}

/**
 * `jumpPlace` on the page's index, which may not know a reply posted a moment ago (the member's
 * own side reply, a notification that just arrived): then the index is refreshed once and asked
 * again. Null when it still doesn't know it (or no index is in).
 */
export async function locateReply(
	current: () => ReplyLayout | null,
	refresh: () => Promise<void>,
	name: string,
	pageSize: number
): Promise<{ page: number; host: string | null } | null> {
	const now = current();
	const place = now ? jumpPlace(now, name, pageSize) : null;
	if (place) return place;
	await refresh();
	const after = current();
	return after ? jumpPlace(after, name, pageSize) : null;
}

/**
 * Replies before the first one shown: up to the anchor while the earlier ones are folded, else
 * those before the loaded window. "Show N earlier replies" shows this count.
 */
export function hiddenBefore(
	w: ReplyWindow,
	anchor: number | null,
	unfolded: boolean,
	pageSize: number
): number {
	const before = earlierCount(w, pageSize);
	return anchor === null || unfolded ? before : Math.max(before, anchor);
}

export interface WindowView<T> {
	/** Pages loaded from the window's start without a gap. */
	loadedPages: number;
	/** The replies of those pages, each once, oldest first. */
	replies: T[];
	/** Replies before the first one shown (`hiddenBefore`). */
	before: number;
	/** Loaded but folded: the replies before the anchor. */
	folded: T[];
	/** The replies shown, each with its number in the whole thread (from 1). */
	shown: { r: T; n: number }[];
	/**
	 * The reply the thread opened at: undefined while its page is still loading, null when there
	 * is none to go to (no anchor, the window no longer holds its page, or it was removed).
	 */
	anchorReply: T | null | undefined;
}

/**
 * What the window of reply pages shows. Only the pages loaded from the window's start without a
 * gap count: a later page that resolves first waits for the ones before it, so every reply is
 * numbered by its true place in the thread (read tracking reports these numbers, and `seen` never
 * goes down).
 */
export function windowView<T extends { shortname: string }>(
	w: ReplyWindow,
	pages: readonly (readonly T[] | undefined)[],
	fold: { anchor: number | null; unfolded: boolean },
	pageSize: number
): WindowView<T> {
	let loadedPages = 0;
	while (loadedPages < pages.length && pages[loadedPages] !== undefined) loadedPages++;
	const seen = new Set<string>();
	const replies: T[] = [];
	for (const items of pages.slice(0, loadedPages)) {
		for (const r of items ?? []) {
			if (seen.has(r.shortname)) continue; // a live refresh of an earlier page moved it
			seen.add(r.shortname);
			replies.push(r);
		}
	}
	const base = earlierCount(w, pageSize);
	const before = hiddenBefore(w, fold.anchor, fold.unfolded, pageSize);
	const cut = Math.max(0, before - base);

	let anchorReply: T | null | undefined = null;
	if (fold.anchor !== null) {
		const at = Math.floor(fold.anchor / pageSize) - w.start; // its page, within the window
		if (at >= 0 && at < pages.length) {
			anchorReply = at < loadedPages ? (replies[fold.anchor - base] ?? null) : undefined;
		}
	}
	return {
		loadedPages,
		replies,
		before,
		folded: replies.slice(0, cut),
		shown: replies.slice(cut).map((r, i) => ({ r, n: before + i + 1 })),
		anchorReply
	};
}

/** The parts of an IntersectionObserverEntry that `halfVisible` reads. */
export interface Sighting {
	isIntersecting: boolean;
	intersectionRatio: number;
	intersectionRect: { height: number };
	rootBounds: { height: number } | null;
}

/**
 * Whether a post is "at least half visible": half of it is on screen, or, for a post taller than
 * the screen, it fills at least half of the screen.
 */
export function halfVisible(e: Sighting, viewportHeight: number): boolean {
	if (!e.isIntersecting) return false;
	if (e.intersectionRatio >= 0.5) return true;
	const screen = e.rootBounds?.height ?? viewportHeight;
	return screen > 0 && e.intersectionRect.height >= screen / 2;
}

/** IntersectionObserver thresholds fine enough for `halfVisible` to notice very tall posts. */
export const SIGHTING_THRESHOLDS: number[] = Array.from({ length: 21 }, (_, i) => i / 20);

/** The parts of an IntersectionObserverEntry that `leftThroughTop` reads. */
export interface Exit {
	isIntersecting: boolean;
	boundingClientRect: { bottom: number; height: number };
	rootBounds: { top: number } | null;
}

/**
 * Whether a post is off screen above the viewport: it left through the top (the member scrolled
 * past it). A hidden post (a zero box at the origin) has not.
 */
export function leftThroughTop(e: Exit): boolean {
	return (
		!e.isIntersecting &&
		e.boundingClientRect.height > 0 &&
		e.boundingClientRect.bottom <= (e.rootBounds?.top ?? 0)
	);
}

/** A post counts as passed once at least half of it has been on screen this long. */
export const SEEN_AFTER_MS = 1000;

export interface PassWatch {
	/** Feeds it one of the post's IntersectionObserver entries. */
	sight(e: Sighting & Exit): void;
	/** Cancels a running second (the post is going away). */
	stop(): void;
}

/**
 * When a post (a reply, or a closed line) counts as passed, reported once through `onpass`:
 * after it has been at least half visible for SEEN_AFTER_MS while the page is visible, or as soon
 * as it leaves the screen through the top after having been on screen at all, however briefly
 * (the member scrolled past it). An exit while `settling` (the page scrolling itself to where a
 * visit or a link lands) doesn't count, and the post must come on screen again first.
 */
export function passWatch(o: {
	onpass: () => void;
	viewportHeight: () => number;
	settling?: () => boolean;
	pageVisible?: () => boolean;
}): PassWatch {
	let timer: ReturnType<typeof setTimeout> | null = null;
	/** On screen since it last left (any part of it). */
	let shown = false;
	let done = false;
	const stop = () => {
		if (timer) clearTimeout(timer);
		timer = null;
	};
	const pass = () => {
		stop();
		if (done) return;
		done = true;
		o.onpass();
	};
	const arm = () => {
		timer = setTimeout(() => {
			timer = null;
			if (o.pageVisible && !o.pageVisible()) return arm();
			pass();
		}, SEEN_AFTER_MS);
	};
	return {
		sight(e) {
			if (done) return;
			if (e.isIntersecting && e.intersectionRect.height > 0) shown = true;
			if (halfVisible(e, o.viewportHeight())) {
				if (!timer) arm();
				return;
			}
			stop();
			if (e.isIntersecting) return;
			const left = shown && leftThroughTop(e) && !o.settling?.();
			shown = false;
			if (left) pass();
		},
		stop
	};
}

export type JkMove =
	| { kind: 'post'; index: number }
	| { kind: 'thread'; url: string }
	| { kind: 'enter' }
	| { kind: 'none' };

/**
 * What `j` (dir 1) or `k` (dir -1) does on a thread page: with a post focused, focus the next or
 * previous post (stopping at the ends); with none, open the next or previous thread of the list
 * the thread was opened from; with no thread that way, start on the posts (`enter`).
 */
export function jkMove(
	focused: number | null,
	count: number,
	dir: 1 | -1,
	nb: { prev: string | null; next: string | null }
): JkMove {
	if (focused !== null && count > 0) {
		return { kind: 'post', index: Math.min(count - 1, Math.max(0, focused + dir)) };
	}
	const url = dir === 1 ? nb.next : nb.prev;
	if (url) return { kind: 'thread', url };
	return count > 0 ? { kind: 'enter' } : { kind: 'none' };
}
