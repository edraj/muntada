/**
 * The mention hover card's timing and placement (MentionCard.svelte), kept free of the DOM, and
 * which link an event is on (`mentionAt`).
 */

/** How long the pointer or the keyboard focus rests on a mention before its card opens. */
export const MENTION_OPEN_DELAY = 1000;
/** How long the card waits after the pointer leaves, so it can travel into the card. */
export const MENTION_GRACE = 150;

/**
 * The mention link (`a[data-mention]`) an event's target is in, when it lies inside `root` and
 * not inside an element matching `skip` (links there belong to another card: an editor keeps
 * its own); else null.
 */
export function mentionAt(
	target: EventTarget | null,
	root: Element,
	skip?: string
): HTMLAnchorElement | null {
	const a = target instanceof Element ? target.closest<HTMLAnchorElement>('a[data-mention]') : null;
	if (!a || !root.contains(a)) return null;
	return skip && a.closest(skip) ? null : a;
}

/** Gap between the link and the card, and the card's least distance from the viewport edges. */
const GAP = 6;
const MARGIN = 8;

interface Edges {
	top: number;
	bottom: number;
	left: number;
	right: number;
}

/**
 * Where the card goes (`position: fixed` coordinates): under the link, or above it when there is
 * no room below; its start edge on the link's start edge (the right edges in RTL); kept inside
 * the viewport.
 */
export function placeCard(
	link: Edges,
	card: { width: number; height: number },
	viewport: { width: number; height: number },
	rtl: boolean
): { top: number; left: number } {
	const below = link.bottom + GAP;
	const above = link.top - GAP - card.height;
	const fitsBelow = below + card.height <= viewport.height - MARGIN;
	let top = fitsBelow || above < MARGIN ? below : above;
	top = Math.max(MARGIN, Math.min(top, viewport.height - MARGIN - card.height));
	const start = rtl ? link.right - card.width : link.left;
	const left = Math.max(MARGIN, Math.min(start, viewport.width - MARGIN - card.width));
	return { top, left };
}

export interface HoverIntent<T> {
	/** The pointer or the keyboard focus reached `target`: its card opens after the delay. */
	enter(target: T): void;
	/** It left: a pending open is dropped, an open card closes after the grace period. */
	leave(): void;
	/** The pointer is on the card: it stays open. */
	hold(): void;
	/** Closes at once (Escape, blur, scroll) and drops a pending open. */
	close(): void;
	isOpen(): boolean;
}

/** Hover intent for one card: open after `openDelay`, close `grace` ms after leaving. */
export function hoverIntent<T>(o: {
	openDelay: number;
	grace: number;
	onOpen: (target: T) => void;
	onClose: () => void;
}): HoverIntent<T> {
	let open: T | null = null;
	let pending: T | null = null;
	let openTimer: ReturnType<typeof setTimeout> | null = null;
	let closeTimer: ReturnType<typeof setTimeout> | null = null;

	const stopOpen = () => {
		if (openTimer) clearTimeout(openTimer);
		openTimer = null;
		pending = null;
	};
	const stopClose = () => {
		if (closeTimer) clearTimeout(closeTimer);
		closeTimer = null;
	};
	const shut = () => {
		stopClose();
		if (open === null) return;
		open = null;
		o.onClose();
	};

	return {
		enter(target) {
			stopClose();
			if (open === target || pending === target) return;
			stopOpen();
			shut();
			pending = target;
			openTimer = setTimeout(() => {
				openTimer = null;
				pending = null;
				open = target;
				o.onOpen(target);
			}, o.openDelay);
		},
		leave() {
			stopOpen();
			if (open === null || closeTimer) return;
			closeTimer = setTimeout(() => {
				closeTimer = null;
				shut();
			}, o.grace);
		},
		hold: stopClose,
		close() {
			stopOpen();
			shut();
		},
		isOpen: () => open !== null
	};
}
