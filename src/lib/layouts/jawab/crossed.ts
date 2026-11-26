/*
 * Read tracking for a block Jawab draws open as it comes near the screen (an answer's comments):
 * scrolled past, however fast. passWatch (components/thread/opening.ts) passes a post that has
 * been on screen; an instant jump (End, a scrollbar drag) takes a block from below the screen to
 * above it without it ever being on it, and its conversation, which Jawab opens as the answer
 * nears the screen, may draw its comments only then, above the screen. Those comments never pass
 * one by one, and the page leaves an open conversation's comments to themselves when a main reply
 * below is passed (passedThrough). This watch sees the block go by.
 */
import { leftThroughTop, type Exit } from '$lib/components/thread/opening';

export interface CrossWatch {
	/** Feeds it one of the block's IntersectionObserver entries (see observeCrossed's root). */
	sight(e: Exit): void;
}

/**
 * When a block counts as scrolled past, reported once through `oncross`: once it is entirely
 * above the screen after having been on it or below it (the reader went down past it, at any
 * speed). A sighting above it while `settling` (the page scrolling itself to where the visit or a
 * link lands) doesn't count and forgets where it was, so what lies above a landing stays as it
 * was until the reader scrolls past it again. A hidden block (a zero box) is nowhere.
 */
export function crossWatch(o: { oncross: () => void; settling?: () => boolean }): CrossWatch {
	let below = false;
	let done = false;
	return {
		sight(e) {
			if (done) return;
			if (leftThroughTop(e)) {
				if (below && !o.settling?.()) {
					done = true;
					o.oncross();
				} else below = false;
				return;
			}
			if (e.isIntersecting && e.boundingClientRect.height > 0) below = true;
		}
	};
}

/**
 * The root's margin: the screen and everything below it. A block is in it until it has gone up
 * past the top, so the observer reports the jump from below to above, which it wouldn't with the
 * screen alone (no crossing of the screen, no entry).
 */
export const BELOW_TOO = '0px 0px 1000000px 0px';

/**
 * Calls `oncross` once `node` is scrolled past (crossWatch). Returns the cleanup, for an effect
 * to return. Without IntersectionObserver it does nothing.
 */
export function observeCrossed(
	node: Element,
	oncross: () => void,
	settling?: () => boolean
): () => void {
	if (typeof IntersectionObserver === 'undefined') return () => {};
	const watch = crossWatch({
		oncross: () => {
			io.disconnect();
			oncross();
		},
		settling
	});
	const io = new IntersectionObserver(
		(entries) => {
			for (const e of entries) watch.sight(e);
		},
		{ rootMargin: BELOW_TOO }
	);
	io.observe(node);
	return () => io.disconnect();
}
