/**
 * What the math and diagram sanitizers (katex.ts, svg.ts) share: each runs its own DOMPurify
 * instance (never the shared default one, which Mermaid adds hooks to), and neither lets KaTeX's
 * or Mermaid's output fetch anything. Mermaid copies an author's `classDef` and `style` lines into
 * CSS, and CSS can load images (`url()`, `image-set()`, `@import`), so:
 * - an attribute whose value loads something other than a fragment of the same SVG (`url(#id)`,
 *   `href="#id"`) is dropped;
 * - a `<style>` element whose CSS loads anything at all is dropped whole (dropLoadingStyles).
 */
import createDOMPurify, { type DOMPurify } from 'dompurify';

/** `url(…)` not pointing at `#fragment`, `image-set(…)`, `src(…)`, `@import`, or a backslash. */
const LOADS = /url\s*\(\s*(?!['"]?#)|image-set\s*\(|\bsrc\s*\(|@import|\\/i;
/** An attribute naming a resource: only a same-document fragment may stay. */
const LINKS = new Set(['href', 'xlink:href', 'src', 'srcset', 'action', 'formaction', 'poster']);

/** Whether CSS text (a `style` attribute or element) could load something. */
export function cssLoads(css: string): boolean {
	return LOADS.test(css);
}

/** A DOMPurify instance of its own with the no-fetch hooks above installed. */
export function noFetchPurify(): DOMPurify {
	const purify = createDOMPurify();
	purify.addHook('uponSanitizeAttribute', (_node, data) => {
		const name = data.attrName.toLowerCase();
		const value = data.attrValue ?? '';
		if (LINKS.has(name) ? !/^#[\w:.-]*$/.test(value.trim()) : cssLoads(value)) {
			data.keepAttr = false;
		}
	});
	return purify;
}

/** Drops every `<style>` element under `root` whose CSS could load something (after sanitizing). */
export function dropLoadingStyles(root: ParentNode): void {
	for (const style of Array.from(root.querySelectorAll('style')))
		if (cssLoads(style.textContent ?? '')) style.remove();
}
