/**
 * Inline spoilers, `||hidden text||`: the delimiter rule shared by the post renderer (markdown.ts)
 * and the editor's live preview (components/editor/syntax.ts), and the one delegated listener
 * that reveals a rendered spoiler (installed by the root layout).
 */

/**
 * What a `||` between the characters `before` and `after` ('' at the text's edge) can do. A run
 * of three or more pipes is no mark here (the next position may be); the hidden text neither
 * starts nor ends with a space, so `a || b || c` stays prose and `||||` is no spoiler.
 */
export function spoilerMark(
	before: string,
	after: string
): { open: boolean; close: boolean } | null {
	if (after === '|') return null;
	return { open: after !== '' && !/\s/.test(after), close: before !== '' && !/\s/.test(before) };
}

/**
 * Index just past the code span opening at `i` (a run of backticks), or past the run itself when
 * nothing closes it. `unclosed` remembers run lengths with no closing run left (no rescans).
 */
function skipCode(text: string, i: number, unclosed: Set<number>): number {
	let n = 0;
	while (text[i + n] === '`') n++;
	if (unclosed.has(n)) return i + n;
	const close = new RegExp(`(?<!\`)\`{${n}}(?!\`)`, 'g');
	close.lastIndex = i + n;
	const m = close.exec(text);
	if (m) return m.index + n;
	unclosed.add(n);
	return i + n;
}

/**
 * Every `||` in `text` that can close a spoiler, by index, in order: outside code spans and not
 * escaped by a backslash, so a `||` in code never closes one. `text` is one block's inline text
 * (a paragraph, heading or cell), so a spoiler never spans paragraphs.
 */
export function spoilerClosers(text: string): number[] {
	const out: number[] = [];
	const unclosed = new Set<number>();
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c === '\\') i++;
		else if (c === '`') i = skipCode(text, i, unclosed) - 1;
		else if (
			c === '|' &&
			text[i + 1] === '|' &&
			spoilerMark(text[i - 1] ?? '', text[i + 2] ?? '')?.close
		)
			out.push(i);
	}
	return out;
}

/**
 * Where the spoiler `src` opens with ends: the index of its closing `||`, or -1 when `src` does
 * not start with a spoiler. `closers` are spoilerClosers of the text `src` ends, `src` starting
 * `offset` into it (the renderer finds a block's closers once, not once per `||` in it).
 */
export function spoilerEnd(src: string, closers?: readonly number[], offset = 0): number {
	if (!src.startsWith('||') || !spoilerMark('', src[2] ?? '')?.open) return -1;
	const list = closers ?? spoilerClosers(src);
	// the first closer past the opener (the list is in order)
	let lo = 0;
	let hi = list.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (list[mid] < offset + 2) lo = mid + 1;
		else hi = mid;
	}
	return lo < list.length ? list[lo] - offset : -1;
}

/** The id of the root layout's hidden "Spoiler, press to reveal" label (aria-labelledby). */
export const SPOILER_LABEL_ID = 'montada-spoiler-label';

/** What an excerpt shows in place of a spoiler's text. */
export const SPOILER_MASK = '░░░░';

const COVERED = 'span[data-spoiler]:not([data-revealed])';

/** The covered spoiler an event happened in, or null. */
function coveredAt(target: EventTarget | null): HTMLElement | null {
	return target instanceof Element ? target.closest<HTMLElement>(COVERED) : null;
}

/**
 * Uncovers a spoiler for good: it reads as plain text from then on (links in it work). It keeps
 * the focus it had (tabindex -1), out of the tab order.
 */
export function revealSpoiler(el: HTMLElement): void {
	el.setAttribute('data-revealed', '');
	el.removeAttribute('role');
	el.removeAttribute('aria-labelledby');
	el.setAttribute('tabindex', '-1');
}

/**
 * One listener for every rendered spoiler on the page (they live inside `{@html}`): a click, or
 * Enter or Space on a focused one, reveals it. A click inside a covered spoiler only reveals
 * (a link in it does not open yet). Returns the cleanup.
 */
export function installSpoilers(doc: Document): () => void {
	const click = (e: MouseEvent) => {
		const s = coveredAt(e.target);
		if (!s) return;
		e.preventDefault();
		revealSpoiler(s);
	};
	const key = (e: KeyboardEvent) => {
		if ((e.key !== 'Enter' && e.key !== ' ') || e.defaultPrevented) return;
		const s = coveredAt(e.target);
		if (!s || s !== e.target) return;
		e.preventDefault(); // Space would scroll, Enter would reach the page's shortcuts
		revealSpoiler(s);
	};
	doc.addEventListener('click', click);
	doc.addEventListener('keydown', key);
	return () => {
		doc.removeEventListener('click', click);
		doc.removeEventListener('keydown', key);
	};
}
