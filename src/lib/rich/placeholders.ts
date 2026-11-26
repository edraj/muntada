/**
 * The placeholders the post renderer (markdown.ts) writes for math and diagrams, and the
 * attachment (richBlocks) that has the post-render step (draw.ts) draw them once the sanitized
 * HTML is on the page:
 * - `<span data-math="inline">$…$</span>` and `<span data-math="display">$$…$$</span>`, a
 *   formula in a paragraph, its source as written;
 * - `<div data-math="display"><pre><code>$$…$$</code></pre></div>`, a `$$` block;
 * - `<div data-math="fence"><pre><code>…</code></pre></div>`, a ```math fence (TeX only);
 * - `<div data-diagram><pre><code>…</code></pre></div>`, a ```mermaid fence.
 * All carry `dir="ltr"` and `data-no-translate` (a translation of the post leaves them as they
 * are; draw.ts marks what it adds the same way). Small on purpose: it rides with markdown.ts on
 * every page that renders posts; draw.ts, KaTeX and Mermaid load only for a post that has some.
 */
import type { Attachment } from 'svelte/attachments';
import { scheme } from '$lib/theme/scheme.svelte';

/** What plain text (excerpts, the SEO snapshots) shows in place of a diagram. */
export const DIAGRAM_MASK = '[diagram]';

/** Whether a fence's language (its first word, any case) makes it display math. */
export const isMathLang = (lang: string | null | undefined): boolean =>
	(lang ?? '').toLowerCase() === 'math';

/** Whether a fence's language (any case) makes it a diagram. */
export const isDiagramLang = (lang: string | null | undefined): boolean =>
	(lang ?? '').toLowerCase() === 'mermaid';

/**
 * A math placeholder's TeX: its source without the delimiters it was written with (`$` for
 * `inline`, `$$` for `display`; a fence has none), trimmed. A source not wrapped in them is taken
 * whole.
 */
export function texOf(kind: string | null, source: string): string {
	const s = source.trim();
	const d = kind === 'inline' ? '$' : kind === 'display' ? '$$' : '';
	if (d && s.length >= 2 * d.length && s.startsWith(d) && s.endsWith(d))
		return s.slice(d.length, s.length - d.length).trim();
	return s;
}

/** The notes shown under what couldn't be drawn (in the reader's language). */
export interface RichLabels {
	mathFailed: string;
	diagramFailed: string;
}

export interface DrawOptions extends RichLabels {
	/** The applied color scheme (diagrams are drawn in its theme). */
	dark: boolean;
}

/**
 * The post-render step as an attachment on the element holding a rendered post or bio
 * (`{@attach richBlocks(html, labels)}`): runs once its HTML is in and again whenever `html`
 * changes, and for a post with a diagram again when the color scheme does. `html` is the HTML
 * the element shows right now (`{@html}`'s own expression, whatever it is: the post, or another
 * version of it shown in its place), so a swap redraws. Does nothing, and loads nothing, for HTML
 * without a formula or a diagram.
 */
export function richBlocks(html: string, labels: RichLabels): Attachment<HTMLElement> {
	return (node) => {
		const diagrams = html.includes('data-diagram');
		if (!diagrams && !html.includes('data-math')) return;
		// read only for a diagram: a post of formulas alone isn't drawn again in the other scheme
		const dark = diagrams ? scheme.dark : false;
		let live = true;
		let stop: (() => void) | undefined;
		import('./draw').then(
			(m) => {
				if (live) stop = m.drawRich(node, { ...labels, dark });
			},
			() => {
				// the step didn't load: formulas and diagrams stay as their source
			}
		);
		return () => {
			live = false;
			stop?.();
		};
	};
}
