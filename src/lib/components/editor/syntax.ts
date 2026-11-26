import { Language } from '@codemirror/language';
import { markdownLanguage } from '@codemirror/lang-markdown';
import type { DelimiterType, MarkdownConfig, MarkdownParser } from '@lezer/markdown';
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
 * The editor's Markdown: lang-markdown's GFM language plus spoilers, built as lang-markdown builds
 * its own (markdown() would bring in the HTML, CSS and JavaScript languages).
 */
export const forumMarkdown = new Language(
	markdownLanguage.data,
	(markdownLanguage.parser as MarkdownParser).configure(Spoiler),
	[],
	'markdown'
);
