/**
 * The picture viewer's rules (round 2 §2), shared by PostBody (which marks a post's pictures and
 * opens the viewer) and PictureViewer (which steps through them).
 *
 * A post's picture is an `<img>` with an address in the rendered text (the renderer already
 * turned blocked ones into links). A picture inside a link of the author's stays that link: it is
 * never marked and never shown in the viewer. A picture inside a covered spoiler is marked but
 * hidden (the spoiler's CSS hides what it covers: no click, no focus); it joins the viewer's set
 * only once the spoiler is revealed, so stepping never shows what a spoiler still covers.
 */

/** What the viewer shows of a picture. */
export interface Picture {
	/** The address the post loads it from (absolute). */
	src: string;
	srcset: string | null;
	/** Its alt text, trimmed ('' when it has none): the viewer's caption. */
	alt: string;
}

/** The marker PostBody sets on each picture it made a button. */
export const PICTURE_ATTR = 'data-picture';

const IN_LINK = 'a[href]';
const COVERED = 'span[data-spoiler]:not([data-revealed])';

/** Whether `img` is a picture of the post (an address, not inside a link). */
function isPicture(img: Element): boolean {
	return !!img.getAttribute('src') && !img.closest(IN_LINK);
}

/**
 * Makes each picture of a rendered post body a button that opens the viewer: in the tab order,
 * `role="button"` (so Enter is the picture's, not the page's `open` shortcut) and named by its
 * alt text, or by `label` ("Picture") when it has none. Run after each render of the text: the
 * `{@html}` nodes are new each time.
 */
export function markPictures(root: HTMLElement, label: string): void {
	for (const img of Array.from(root.querySelectorAll('img'))) {
		if (!isPicture(img)) {
			img.removeAttribute(PICTURE_ATTR);
			continue;
		}
		img.setAttribute(PICTURE_ATTR, '');
		img.setAttribute('role', 'button');
		img.setAttribute('tabindex', '0');
		img.setAttribute('aria-haspopup', 'dialog');
		img.removeAttribute('aria-labelledby');
		if ((img.getAttribute('alt') ?? '').trim()) img.removeAttribute('aria-label');
		else img.setAttribute('aria-label', label);
	}
}

/** The pictures the viewer steps through, in reading order: marked, and not under a covered spoiler. */
export function picturesIn(root: HTMLElement): HTMLImageElement[] {
	return Array.from(root.querySelectorAll<HTMLImageElement>(`img[${PICTURE_ATTR}]`)).filter(
		(img) => isPicture(img) && !img.closest(COVERED)
	);
}

/** The picture an event happened on, when it is one the viewer opens. */
export function pictureAt(target: EventTarget | null, root: HTMLElement): HTMLImageElement | null {
	if (!(target instanceof Element) || target.tagName !== 'IMG' || !root.contains(target))
		return null;
	return picturesIn(root).includes(target as HTMLImageElement)
		? (target as HTMLImageElement)
		: null;
}

/** What the viewer shows of `img`. */
export function toPicture(img: HTMLImageElement): Picture {
	return {
		src: img.src,
		srcset: img.getAttribute('srcset'),
		alt: (img.getAttribute('alt') ?? '').trim()
	};
}

/** Whether a keydown activates a focused picture: Enter or Space, without modifiers. */
export function opensPicture(
	e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'isComposing'>
): boolean {
	if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
	return e.key === 'Enter' || e.key === ' ';
}

/** The index `step` pictures on from `i`, round the ends (the last picture's next is the first). */
export function stepIndex(i: number, step: number, count: number): number {
	if (count <= 0) return 0;
	return (((i + step) % count) + count) % count;
}

/**
 * The step an arrow key takes: the next picture lies at the end of the line, so → is next in
 * English and ← is next in Arabic. 0 for any other key.
 */
export function keyStep(key: string, dir: 'ltr' | 'rtl'): -1 | 0 | 1 {
	if (key !== 'ArrowRight' && key !== 'ArrowLeft') return 0;
	const towardEnd = dir === 'rtl' ? key === 'ArrowLeft' : key === 'ArrowRight';
	return towardEnd ? 1 : -1;
}

/** Shortest finger travel, in CSS pixels, that counts as a swipe. */
export const SWIPE_MIN = 40;

/**
 * The step a finger's travel (`dx`, `dy`) takes: a mostly sideways swipe of at least SWIPE_MIN
 * pulls the next picture in from the end of the line (a swipe toward the start: leftward in
 * English, rightward in Arabic). 0 for a tap or a mostly vertical move.
 */
export function swipeStep(dx: number, dy: number, dir: 'ltr' | 'rtl'): -1 | 0 | 1 {
	if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
	const towardStart = dir === 'rtl' ? dx > 0 : dx < 0;
	return towardStart ? 1 : -1;
}
