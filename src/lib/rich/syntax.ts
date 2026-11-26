/**
 * Math in a post's Markdown: where `$…$` and `$$…$$` begin and end. The rules are Pandoc's
 * (tex_math_dollars), so prices stay text:
 * - inline `$…$`: no space right after the opening `$`, none right before the closing one, and
 *   the closing `$` not followed by a digit ("$5 and $10" is text). A space run before a `$`
 *   ends the attempt, as in Pandoc ("$a $b$" is text, then `$b$`).
 * - display `$$…$$`: anything but a blank line between.
 * A backslash escapes the next character (`\$` is a dollar, inside math too). A backtick inside a
 * would-be formula makes it text, so a code span always wins and its `$` stay literal.
 * Shared by the post renderer (markdown.ts: its marked extensions and emphasis mask). No DOM.
 */

export interface MathSpan {
	/** The source it covers, delimiters included. */
	raw: string;
	/** The TeX between the delimiters. */
	tex: string;
	/** `$$…$$`: display math. */
	display: boolean;
}

const isSpace = (c: string | undefined) => c !== undefined && /\s/.test(c);
const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';

/** Whether `text[i]` is a newline that starts a blank line (only spaces or tabs, then one more). */
function blankLineAt(text: string, i: number): boolean {
	if (text[i] !== '\n') return false;
	let j = i + 1;
	while (text[j] === ' ' || text[j] === '\t' || text[j] === '\r') j++;
	return text[j] === '\n';
}

/** Index just past the `$$…$$` opening at `at`, or -1. */
function displayEnd(text: string, at: number): number {
	for (let i = at + 2; i < text.length; i++) {
		const c = text[i];
		if (c === '\\') i++;
		else if (c === '`' || blankLineAt(text, i)) return -1;
		else if (c === '$' && text[i + 1] === '$') {
			return text.slice(at + 2, i).trim() ? i + 2 : -1;
		}
	}
	return -1;
}

/**
 * Index just past the inline formula opening at `text[at]` (a `$`, or `$$` for display math), or
 * -1 when none opens there.
 */
export function inlineMathEnd(text: string, at = 0): number {
	if (text[at] !== '$') return -1;
	if (text[at + 1] === '$') return displayEnd(text, at);
	if (at + 1 >= text.length || isSpace(text[at + 1])) return -1;
	for (let i = at + 1; i < text.length; i++) {
		const c = text[i];
		if (c === '\\') {
			i++;
		} else if (c === '`' || blankLineAt(text, i)) {
			return -1;
		} else if (isSpace(c)) {
			let j = i;
			while (isSpace(text[j]) && !blankLineAt(text, j)) j++;
			// no space before the closing `$`: the attempt ends here (Pandoc)
			if (text[j] === '$') return -1;
			i = j - 1;
		} else if (c === '$') {
			return isDigit(text[i + 1]) ? -1 : i + 1;
		}
	}
	return -1;
}

/** The inline formula `src` starts with (`$…$`, or `$$…$$` as display math), or null. */
export function inlineMath(src: string): MathSpan | null {
	const end = inlineMathEnd(src, 0);
	if (end < 0) return null;
	const display = src[1] === '$';
	const d = display ? 2 : 1;
	return { raw: src.slice(0, end), tex: src.slice(d, end - d), display };
}

/**
 * A display block `src` starts with: a line beginning (after at most 3 spaces) with `$$`, closed
 * by a `$$` that ends a line, no blank line between. Null otherwise: a `$$` followed by more text
 * on its closing line is a paragraph, with inline display math in it.
 */
export function blockMath(src: string): MathSpan | null {
	const end = blockMathEnd(src, 0);
	if (end < 0) return null;
	const at = src.indexOf('$$');
	const close = src.lastIndexOf('$$', end);
	return { raw: src.slice(0, end), tex: src.slice(at + 2, close), display: true };
}

/** Index just past the display block starting at the line start `at` (its line end included), or -1. */
function blockMathEnd(text: string, at: number): number {
	let i = at;
	while (i < at + 3 && text[i] === ' ') i++;
	if (text[i] !== '$' || text[i + 1] !== '$') return -1;
	const end = displayEnd(text, i);
	if (end < 0) return -1;
	let j = end;
	while (text[j] === ' ' || text[j] === '\t' || text[j] === '\r') j++;
	if (j < text.length && text[j] !== '\n') return -1;
	return j < text.length ? j + 1 : j;
}

/**
 * Where in `src` (a paragraph and what follows it) a display block starts on a later line of the
 * paragraph, for marked to end the paragraph before it; undefined when none does. Looks no further
 * than the paragraph's first blank line, so the whole post costs one pass, not one per paragraph.
 */
export function blockMathStart(src: string): number | undefined {
	const blank = /\n[ \t\r]*\n/.exec(src);
	const stop = blank ? blank.index : src.length;
	for (let i = src.indexOf('\n'); i >= 0 && i < stop; i = src.indexOf('\n', i + 1)) {
		if (blockMathEnd(src, i + 1) >= 0) return i + 1;
	}
	return undefined;
}

/** `text` with each formula replaced by what `replace` gives for it (its start, its end). */
function eachFormula(text: string, replace: (start: number, end: number) => string): string {
	if (!text.includes('$')) return text;
	let out = '';
	let at = 0;
	for (let i = text.indexOf('$'); i >= 0; i = text.indexOf('$', i)) {
		if (i > 0 && text[i - 1] === '\\') {
			i++;
			continue;
		}
		const end = inlineMathEnd(text, i);
		if (end < 0) {
			i++;
			continue;
		}
		out += text.slice(at, i) + replace(i, end);
		at = end;
		i = end;
	}
	return out + text.slice(at);
}

/**
 * `text` (marked's masked copy of a block's inline text, for pairing `*`, `_` and `~`) with the
 * inside of each formula masked, so a `*` in a formula never pairs with one outside it. The
 * delimiters stay; the length never changes.
 */
export function maskMath(text: string): string {
	return eachFormula(text, (start, end) => {
		const d = text[start + 1] === '$' ? 2 : 1;
		return (
			text.slice(start, start + d) + 'a'.repeat(end - start - 2 * d) + text.slice(end - d, end)
		);
	});
}

/** `text` with each formula replaced by a space (an `@name` in a formula mentions no one). */
export function withoutMath(text: string): string {
	return eachFormula(text, () => ' ');
}
