/**
 * A post's language, ar or en, told from its Markdown in the browser (nothing is sent anywhere):
 * the share of its letters that are Arabic-script letters. Only the post's own words count: code,
 * formulas, link addresses, bare URLs, HTML tags and @mentions are left out, and so are quoted
 * lines (`> …`, another post's words), unless nothing else has a letter.
 */
import type { Lang } from './translator.svelte';

/** Fenced code (``` or ~~~, `math` and `mermaid` fences included), to its closing fence or the end. */
const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))/gm;
/** An inline code span. */
const CODE_SPAN = /(`+)[\s\S]*?\1/g;
/** `$$…$$` display math. */
const DISPLAY_MATH = /\$\$[\s\S]*?\$\$/g;
/**
 * Inline `$…$` math by Pandoc's rule: no space after the opening `$`, none before the closing one,
 * and no digit straight after it ("$5 and $10" stays text).
 */
const INLINE_MATH = /(?<![\\$])\$(?=\S)[^$\n]*?[^\s\\$]\$(?!\d)/g;
/** A link's or picture's address (its text stays): `](…)`. */
const LINK_TARGET = /\]\([^)\s]*(?:\s+"[^"]*")?\)/g;
const URL = /\b(?:https?:\/\/|www\.)\S+/gi;
const TAG = /<\/?[a-z][^>]*>/gi;
const MENTION = /@[\p{L}\p{N}_]+/gu;
const QUOTE_LINE = /^ {0,3}>.*$/gm;

const LETTER = /\p{L}/gu;
const ARABIC_LETTER = /(?=\p{Script=Arabic})\p{L}/gu;
const LATIN_LETTER = /(?=\p{Script=Latin})\p{L}/gu;

const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0;

/** The post's words: its Markdown without code, math, addresses, tags and mentions. */
export function ownWords(md: string): string {
	return md
		.replace(FENCE, ' ')
		.replace(CODE_SPAN, ' ')
		.replace(DISPLAY_MATH, ' ')
		.replace(INLINE_MATH, ' ')
		.replace(LINK_TARGET, ']')
		.replace(URL, ' ')
		.replace(TAG, ' ')
		.replace(MENTION, ' ');
}

/** Which of Montada's languages `text` is in: half or more of its letters in that script. */
export function textLanguage(text: string): Lang | null {
	const letters = count(text, LETTER);
	if (letters === 0) return null;
	if (count(text, ARABIC_LETTER) * 2 >= letters) return 'ar';
	if (count(text, LATIN_LETTER) * 2 >= letters) return 'en';
	return null;
}

/** The language a post is written in, or null (no letters, or mostly another script). */
export function postLanguage(md: string): Lang | null {
	const words = ownWords(md ?? '');
	const unquoted = words.replace(QUOTE_LINE, ' ');
	return textLanguage(count(unquoted, LETTER) > 0 ? unquoted : words);
}
