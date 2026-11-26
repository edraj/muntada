/**
 * The diagram sanitizer: Mermaid's SVG (rich/mermaid.ts) as nodes safe to show. DOMPurify's SVG
 * profile on an instance of its own (purify.ts): no script, event handlers, `foreignObject` (so no
 * HTML inside the drawing; diagrams are drawn with SVG text labels), images or `<use>`, and no
 * links: a clickable node's `<a>` stays (it places the node) but without an address; nothing that
 * loads from elsewhere (purify.ts). The drawing keeps its ids, classes and its own `<style>`, cut
 * down to the rules that style the drawing itself (scopeStyles).
 * That CSS is partly the author's: Mermaid copies a diagram's `classDef` and `style` lines into it,
 * checking only that their braces balance, so a line can carry rules of its own. draw.ts shows the
 * drawing in a shadow root, where the page's CSS doesn't reach it, but where a `:host` rule would
 * style the drawing's box on the page (cover the whole page, say). Mermaid puts the drawing's id in
 * front of every selector, which keeps such rules inert; scopeStyles doesn't count on it, and the
 * page's CSS (app.css) holds the box in place whatever is left.
 */
import { dropLoadingStyles, noFetchPurify } from './purify';

const purify = noFetchPurify();
purify.addHook('uponSanitizeAttribute', (node, data) => {
	if (node.nodeName.toLowerCase() === 'a' && /href$/i.test(data.attrName)) data.keepAttr = false;
});

const CONFIG = {
	RETURN_DOM_FRAGMENT: true as const,
	USE_PROFILES: { svg: true },
	ADD_ATTR: ['role'],
	FORBID_TAGS: ['image', 'use', 'feimage', 'foreignobject', 'script', 'iframe', 'animate', 'set'],
	FORBID_ATTR: ['tabindex']
};

/** A selector's selectors, split at its top-level commas. */
function selectorsOf(list: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let quote = '';
	let start = 0;
	for (let i = 0; i < list.length; i++) {
		const ch = list[i];
		if (quote) {
			if (ch === quote) quote = '';
		} else if (ch === '"' || ch === "'") quote = ch;
		else if (ch === '(' || ch === '[') depth++;
		else if (ch === ')' || ch === ']') depth--;
		else if (ch === ',' && depth === 0) {
			out.push(list.slice(start, i).trim());
			start = i + 1;
		}
	}
	out.push(list.slice(start).trim());
	return out;
}

/**
 * What in a selector could reach past the drawing: the shadow root's host, nodes slotted or
 * exposed from elsewhere, the document's root, `html` or `body`, and any escape (`\3a host` is
 * `:host` spelled otherwise).
 */
const REACHES_OUT =
	/\\|:host|::?slotted|::?part\b|:root|:scope|(?:^|[\s>+~(,|])(?:html|body)(?![\w-])/i;

/**
 * A selector that only matches the drawing (`#<id>`) or what is inside it: it starts with the
 * drawing's own compound selector, followed by nothing or by a descendant or child combinator (a
 * sibling's would leave the drawing).
 */
function scopedSelector(selector: string, id: string): boolean {
	if (!selector.startsWith(`#${id}`) || REACHES_OUT.test(selector)) return false;
	let i = id.length + 1;
	// `#<id>` ends there, not in the middle of a longer name
	if (i < selector.length && !/[\s>+~.:[]/.test(selector[i])) return false;
	let depth = 0;
	let quote = '';
	for (; i < selector.length; i++) {
		const ch = selector[i];
		if (quote) {
			if (ch === quote) quote = '';
		} else if (ch === '"' || ch === "'") quote = ch;
		else if (ch === '(' || ch === '[') depth++;
		else if (ch === ')' || ch === ']') depth--;
		else if (depth === 0 && /[\s>+~]/.test(ch)) break;
	}
	return !/^\s*[+~]/.test(selector.slice(i));
}

/**
 * Deletes from `list` (the rules of `owner`) every rule but a style rule whose selectors are all
 * scoped to the drawing and that has no rules nested in it (`&` places a nested rule anywhere),
 * `@keyframes` (Mermaid's edge animations; no selectors) and `@media` (Mermaid's reduced-motion
 * rule), itself cut down the same way. Every other at-rule goes: `@import`, `@font-face`,
 * `@property`, `@layer`, `@scope`, `@container`, `@starting-style`…
 */
function keepScoped(list: CSSRuleList, owner: CSSStyleSheet | CSSGroupingRule, id: string): void {
	for (let i = list.length - 1; i >= 0; i--) {
		const rule = list[i];
		let keep = false;
		if (rule instanceof CSSStyleRule) {
			keep =
				!(rule.cssRules?.length > 0) &&
				selectorsOf(rule.selectorText).every((s) => scopedSelector(s, id));
		} else if (rule instanceof CSSKeyframesRule) keep = true;
		else if (rule instanceof CSSMediaRule) {
			keepScoped(rule.cssRules, rule, id);
			keep = rule.cssRules.length > 0;
		}
		if (!keep) owner.deleteRule(i);
	}
}

/** `css` read by the browser and cut down to the drawing's own rules; empty when it can't be read. */
function scopedCss(css: string, id: string): string {
	try {
		const sheet = new CSSStyleSheet();
		// a constructed sheet ignores @import rules
		sheet.replaceSync(css);
		keepScoped(sheet.cssRules, sheet, id);
		return Array.from(sheet.cssRules, (r) => r.cssText).join('\n');
	} catch {
		return '';
	}
}

/**
 * Cuts each `<style>` under `root` down to the rules that style the drawing (`id`, its root's)
 * and what is inside it; a style with nothing left goes, as does every style of a drawing whose id
 * isn't a plain name.
 */
function scopeStyles(root: ParentNode, id: string): void {
	const plain = /^[\w-]+$/.test(id);
	for (const style of Array.from(root.querySelectorAll('style'))) {
		const css = plain ? scopedCss(style.textContent ?? '', id) : '';
		if (css) style.textContent = css;
		else style.remove();
	}
}

/**
 * Mermaid's SVG markup as sanitized nodes in `doc`, or null when nothing of an SVG drawing is
 * left (the caller then shows the diagram's source).
 */
export function diagramNodes(svg: string, doc: Document): DocumentFragment | null {
	const frag = purify.sanitize(svg, CONFIG) as DocumentFragment;
	dropLoadingStyles(frag);
	const root = frag.firstElementChild;
	if (!root || root.localName !== 'svg' || frag.childElementCount !== 1) return null;
	scopeStyles(frag, root.getAttribute('id') ?? '');
	// and what the browser wrote back, once more
	dropLoadingStyles(frag);
	return doc === frag.ownerDocument ? frag : (doc.importNode(frag, true) as DocumentFragment);
}
