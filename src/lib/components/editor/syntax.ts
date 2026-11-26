import { Language } from '@codemirror/language';
import { markdownLanguage } from '@codemirror/lang-markdown';
import type { DelimiterType, MarkdownConfig, MarkdownParser } from '@lezer/markdown';
import { inlineMathEnd } from '$lib/rich/syntax';
import { spoilerMark } from '$lib/spoilers';

const SpoilerDelim: DelimiterType = { resolve: 'Spoiler', mark: 'SpoilerMark' };

/**
 * `||hidden text||` as a `Spoiler` node with `SpoilerMark` ends, by the post view's rule
 * (spoilers.ts): a delimiter like `~~`, so a `||` in code or another paragraph never pairs.
 */
export const Spoiler: MarkdownConfig = {
	defineNodes: ['Spoiler', 'SpoilerMark'],
	parseInline: [
		{
			name: 'Spoiler',
			parse(cx, next, pos) {
				if (next !== 124 /* | */ || cx.char(pos + 1) !== 124) return -1;
				const m = spoilerMark(cx.slice(pos - 1, pos), cx.slice(pos + 2, pos + 3));
				return m ? cx.addDelimiter(SpoilerDelim, pos, pos + 2, m.open, m.close) : -1;
			},
			after: 'Emphasis'
		}
	]
};

/**
 * A formula, `$…$` or `$$…$$`, by the post view's rule (rich/syntax.ts), as one `InlineMath` node:
 * nothing inside it is read as Markdown (no emphasis, escape or spoiler), so the live preview
 * shows it as typed, as the post view draws it whole.
 */
export const InlineMath: MarkdownConfig = {
	defineNodes: ['InlineMath'],
	parseInline: [
		{
			name: 'InlineMath',
			parse(cx, next, pos) {
				if (next !== 36 /* $ */ || (pos > cx.offset && cx.char(pos - 1) === 92) /* \ */) return -1;
				const end = inlineMathEnd(cx.text, pos - cx.offset);
				return end < 0 ? -1 : cx.addElement(cx.elt('InlineMath', pos, cx.offset + end));
			},
			before: 'Emphasis'
		}
	]
};

/**
 * The editor's Markdown: lang-markdown's GFM language plus spoilers and formulas, built as
 * lang-markdown builds its own (markdown() would bring in the HTML, CSS and JavaScript languages).
 */
export const forumMarkdown = new Language(
	markdownLanguage.data,
	(markdownLanguage.parser as MarkdownParser).configure([Spoiler, InlineMath]),
	[],
	'markdown'
);
