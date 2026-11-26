/**
 * The post-render step for math and diagrams: draws the placeholders the post renderer wrote
 * (placeholders.ts) once the sanitized HTML is on the page. A chunk of its own, loaded by
 * placeholders.ts richBlocks the first time a shown post has a formula or a diagram; KaTeX
 * (katex.ts) and Mermaid (mermaid.ts) are chunks of their own too, each loaded the first time it
 * is needed. A page without either never loads any of them.
 * - A formula's output goes next to its source, which is hidden, not removed: the source is what
 *   shows if it can't be drawn.
 * - A diagram is drawn in a shadow root on a box inside its placeholder: the page's CSS doesn't
 *   reach the drawing, and its own CSS (svg.ts keeps only the rules scoped to the drawing) styles
 *   nothing else; the page's CSS (app.css) holds the box in place and contains it in the
 *   placeholder, should any `:host` rule be left. Drawn again in the other theme when the scheme
 *   changes (the old drawing stays until the new one is in).
 * - What can't be drawn (KaTeX or Mermaid refuse it, or its code doesn't load) keeps its source,
 *   in a code block, with a short note.
 * Everything inserted comes from the sanitizers in katex.ts and svg.ts.
 */
import { texOf, type DrawOptions } from './placeholders';

type MathModule = typeof import('./katex');
type DiagramModule = typeof import('./mermaid');

let mathModule: Promise<MathModule> | null = null;
let diagramModule: Promise<DiagramModule> | null = null;
const loadMath = () => (mathModule ??= import('./katex'));
const loadDiagrams = () => (diagramModule ??= import('./mermaid'));

/** Kept small: a page shows a few hundred formulas at most. */
const MATH_MAX = 500;
const DIAGRAMS_MAX = 50;
/** Drawn formulas (sanitized nodes, or the error), by display mode and TeX. */
const formulas = new Map<string, DocumentFragment | Error>();
/** Drawings (sanitized nodes), by theme, font and source; a rejected one stays rejected. */
const drawings = new Map<string, Promise<DocumentFragment>>();

function remember<V>(map: Map<string, V>, key: string, value: V, max: number): V {
	map.set(key, value);
	if (map.size > max) map.delete(map.keys().next().value!);
	return value;
}

/** Formula placeholders drawn (or kept as their source) already: never twice. */
const drawnMath = new WeakSet<Element>();
const diagramHost = new WeakMap<Element, HTMLElement>();
const notes = new WeakMap<Element, Element>();

/** The note under a placeholder that couldn't be drawn (once). */
function addNote(el: Element, text: string): void {
	el.setAttribute('data-failed', '');
	if (notes.get(el)?.parentNode === el) return;
	const note = el.ownerDocument.createElement('p');
	note.setAttribute('data-rich-note', '');
	// in the reader's language, inside a left-to-right placeholder
	note.setAttribute('dir', 'auto');
	note.textContent = text;
	el.append(note);
	notes.set(el, note);
}

function dropNote(el: Element): void {
	el.removeAttribute('data-failed');
	notes.get(el)?.remove();
	notes.delete(el);
}

/** A span placeholder's content moved into a hidden span (or into `<code>` when it failed). */
function wrapSource(el: Element, tag: 'span' | 'code'): Element {
	const doc = el.ownerDocument;
	const box = doc.createElement(tag);
	box.append(...Array.from(el.childNodes));
	el.append(box);
	return box;
}

function drawFormula(m: MathModule, el: Element, note: string): void {
	const kind = el.getAttribute('data-math');
	const pre = el.tagName === 'SPAN' ? null : el.querySelector(':scope > pre');
	if (el.tagName !== 'SPAN' && !pre) return; // not a placeholder of ours
	const display = kind !== 'inline';
	const tex = texOf(kind, (pre ?? el).textContent ?? '');
	const key = `${display ? 'd' : 'i'}|${tex}`;
	let drawn = formulas.get(key);
	if (drawn === undefined) {
		try {
			drawn = m.mathNodes(tex, display, el.ownerDocument);
		} catch (e) {
			drawn = e instanceof Error ? e : new Error(String(e));
		}
		remember(formulas, key, drawn, MATH_MAX);
	}
	if (drawn instanceof Error) {
		if (pre) addNote(el, note);
		else {
			const code = wrapSource(el, 'code');
			code.setAttribute('title', note);
			el.setAttribute('data-failed', '');
		}
		drawnMath.add(el);
		return;
	}
	const out = el.ownerDocument.createElement(pre ? 'div' : 'span');
	out.setAttribute('data-no-translate', '');
	out.append(drawn.cloneNode(true));
	const source = pre ?? wrapSource(el, 'span');
	source.setAttribute('hidden', '');
	el.append(out);
	drawnMath.add(el);
}

/** The page's font, for Mermaid to draw and measure labels in. */
function pageFont(doc: Document): string {
	const view = doc.defaultView;
	return (view && view.getComputedStyle(doc.body).fontFamily) || 'sans-serif';
}

const SHADOW_CSS =
	':host{display:block;overflow-x:auto}svg{display:block;margin-inline:auto;max-width:100%;height:auto}';

async function drawDiagramIn(
	d: DiagramModule,
	el: Element,
	opts: DrawOptions,
	live: () => boolean
): Promise<void> {
	const pre = el.querySelector(':scope > pre');
	if (!pre) return; // not a placeholder of ours
	const doc = el.ownerDocument;
	const source = pre.textContent ?? '';
	const font = pageFont(doc);
	const key = `${opts.dark ? 'dark' : 'light'}|${font}|${source}`;
	const drawing =
		drawings.get(key) ??
		remember(drawings, key, d.drawDiagram(source, opts.dark, font), DIAGRAMS_MAX);
	let nodes: DocumentFragment;
	try {
		nodes = await drawing;
	} catch {
		if (!live() || !el.isConnected) return;
		diagramHost.get(el)?.remove();
		diagramHost.delete(el);
		pre.removeAttribute('hidden');
		addNote(el, opts.diagramFailed);
		return;
	}
	if (!live() || !el.isConnected) return;
	let host = diagramHost.get(el);
	if (!host || host.parentNode !== el) {
		host = doc.createElement('div');
		host.setAttribute('data-diagram-view', '');
		host.setAttribute('data-no-translate', '');
		host.attachShadow({ mode: 'open' });
		el.append(host);
		diagramHost.set(el, host);
	}
	const style = doc.createElement('style');
	style.textContent = SHADOW_CSS;
	host.shadowRoot!.replaceChildren(style, doc.importNode(nodes, true));
	pre.setAttribute('hidden', '');
	dropNote(el);
}

/**
 * Draws the formulas and diagrams under `root` (a rendered post or bio). Returns the cleanup:
 * after it, a drawing still on its way is dropped (the post may show other HTML by then).
 */
export function drawRich(root: HTMLElement, opts: DrawOptions): () => void {
	let live = true;
	const isLive = () => live;
	const formulasHere = Array.from(root.querySelectorAll('[data-math]')).filter(
		(el) => !drawnMath.has(el)
	);
	const diagramsHere = Array.from(root.querySelectorAll('[data-diagram]'));
	if (formulasHere.length) {
		loadMath().then(
			(m) => {
				if (!live) return;
				for (const el of formulasHere)
					if (el.isConnected && !drawnMath.has(el)) drawFormula(m, el, opts.mathFailed);
			},
			() => {
				// math code didn't load: formulas stay as their source
			}
		);
	}
	if (diagramsHere.length) {
		loadDiagrams().then(
			(d) => {
				for (const el of diagramsHere) void drawDiagramIn(d, el, opts, isLive);
			},
			() => {
				if (!live) return;
				for (const el of diagramsHere)
					if (el.querySelector(':scope > pre')) addNote(el, opts.diagramFailed);
			}
		);
	}
	return () => {
		live = false;
	};
}
