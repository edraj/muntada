/*
 * Pure logic of the thread timeline: which posts it lists, how a track position maps to a post
 * and back, which post is being read, and what the slider's keys do.
 */
import type { ReplyLayout } from '$lib/forum/conversations';
import type { Thread } from '$lib/model/types';

/** A post on the timeline: its shortname and when it was written. */
export interface TimelinePost {
	name: string;
	at: Date;
}

/**
 * Where the "current post" line sits: this many pixels below the top of the window. Near the top,
 * so a post the page scrolled to reads as current even when the next one starts close below it.
 */
export const CURRENT_LINE_PX = 48;

/** How long after the last slider key press the page stays put before it follows the key. */
export const KEY_PAUSE_MS = 400;

/** How long, at most, the marker stays on a jump's target while the page gets there. */
export const JUMP_HOLD_MS = 5000;

/**
 * What chose a jump: the slider's keys (the focus stays on the slider, so the keys go on moving
 * it) or the pointer (the post takes the focus).
 */
export type JumpBy = 'keys' | 'pointer';

/** The opening post, then every main reply in order (deleted ones too; side replies left out). */
export function timelinePosts(
	thread: Pick<Thread, 'shortname' | 'createdAt'>,
	layout: Pick<ReplyLayout, 'order' | 'position' | 'main'>
): TimelinePost[] {
	const posts: TimelinePost[] = [{ name: thread.shortname, at: thread.createdAt }];
	for (const name of layout.main) {
		const place = layout.position.get(name);
		if (place === undefined) continue;
		posts.push({ name, at: layout.order[place].createdAt });
	}
	return posts;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** The 0-based post under a track `fraction` (clamped to [0, 1]) among `total` posts. */
export function postAt(fraction: number, total: number): number {
	if (total <= 1) return 0;
	return Math.round(clamp01(fraction) * (total - 1));
}

/** Where post `index` sits on the track, as a fraction in [0, 1]. */
export function fractionOf(index: number, total: number): number {
	if (total <= 1) return 0;
	return clamp01(index / (total - 1));
}

/**
 * The post being read. `tops[i]` is post i's top in viewport pixels, or null when it isn't on the
 * page. At the end of the page it is the last post on the page; otherwise the last post whose top
 * has reached `line`; 0 when none has.
 */
export function currentPost(
	tops: readonly (number | null)[],
	line: number,
	atEnd: boolean
): number {
	let found = 0;
	for (let i = 0; i < tops.length; i++) {
		const top = tops[i];
		if (top === null) continue;
		if (atEnd || top <= line) found = i;
	}
	return found;
}

/** The slider's new index for a key (arrows follow the reading direction), or null if unused. */
export function keyStep(
	key: string,
	dir: 'ltr' | 'rtl',
	index: number,
	total: number
): number | null {
	const last = Math.max(0, total - 1);
	const page = Math.max(1, Math.round(total / 10));
	const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
	const back = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
	let next: number;
	if (key === 'ArrowDown' || key === forward) next = index + 1;
	else if (key === 'ArrowUp' || key === back) next = index - 1;
	else if (key === 'PageDown') next = index + page;
	else if (key === 'PageUp') next = index - page;
	else if (key === 'Home') next = 0;
	else if (key === 'End') next = last;
	else return null;
	return Math.min(last, Math.max(0, next));
}

/** Each post's place on the timeline (0-based), by name. */
export function postIndex(posts: readonly TimelinePost[]): Map<string, number> {
	return new Map(posts.map((p, i) => [p.name, i]));
}

/**
 * The tops (viewport pixels) of the timeline's posts that are on the page, null for the others.
 * Read in one pass over the posts mounted in `root` (`[data-post]`, PostItem's key, its shortname
 * for the opening post and the main replies; the side replies and the accepted answer's copy are
 * not on the timeline), not looked up one by one: a long thread costs what is on the page. A
 * name met twice counts where it is first, as a lookup by id would.
 */
export function postTops(
	root: ParentNode,
	index: ReadonlyMap<string, number>,
	count: number
): (number | null)[] {
	const tops: (number | null)[] = new Array(count).fill(null);
	for (const el of root.querySelectorAll<HTMLElement>('[data-post]')) {
		const i = index.get(el.dataset.post ?? '');
		if (i !== undefined && i < count && tops[i] === null) tops[i] = el.getBoundingClientRect().top;
	}
	return tops;
}

/**
 * The post being read (`currentPost` over `postTops`), or null while the timeline isn't rendered:
 * its `track` has no box (display: none, when the column's container is narrower than 74rem).
 * Then nothing is read at all, neither the posts nor the page's end (`atEnd`).
 */
export function readingPost(
	track: Element | null,
	root: ParentNode,
	index: ReadonlyMap<string, number>,
	count: number,
	atEnd: () => boolean
): number | null {
	if (!track || track.getClientRects().length === 0) return null;
	return currentPost(postTops(root, index, count), CURRENT_LINE_PX, atEnd());
}
