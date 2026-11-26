/**
 * Diagrams, loaded on demand (draw.ts) the first time a rendered post has a ```mermaid fence:
 * Mermaid, set up for untrusted text, and the diagram sanitizer (svg.ts).
 * - `securityLevel: 'strict'`: labels are sanitized, click handlers are off.
 * - No HTML labels (they are `foreignObject`, which the sanitizer drops): SVG text only.
 * - The theme follows the app's light/dark scheme; the font is the page's.
 * - `secure`: a diagram's own `%%{init}%%` or front matter can't change any of that, add CSS or
 *   pick another layout engine. (A diagram's own section, `flowchart: {theme}`, can still pick its
 *   colours: Mermaid reads that one past `secure`; it only changes how it looks.) Its `classDef`
 *   and `style` lines do become CSS, with whatever rules they carry: svg.ts keeps only the rules
 *   scoped to the drawing.
 * Renders run one at a time (Mermaid's settings are global): each sets its theme, then draws in
 * a hidden left-to-right box (an Arabic page must not flip the measuring).
 */
import mermaid from 'mermaid';
import { diagramNodes } from './svg';

/** Settings only Montada sets; a diagram's directives can't touch them. */
const SECURE = [
	'secure',
	'securityLevel',
	'startOnLoad',
	'maxTextSize',
	'maxEdges',
	'suppressErrorRendering',
	'htmlLabels',
	'theme',
	'themeVariables',
	'themeCSS',
	'darkMode',
	'fontFamily',
	'altFontFamily',
	'dompurifyConfig',
	'arrowMarkerAbsolute',
	'deterministicIds',
	'deterministicIDSeed',
	'legacyMathML',
	'forceLegacyMathML',
	// a layout engine of its own (ELK alone is a 1.5 MB download for every reader)
	'layout'
];

let queue: Promise<unknown> = Promise.resolve();
let count = 0;

async function draw(source: string, dark: boolean, font: string): Promise<string> {
	mermaid.initialize({
		startOnLoad: false,
		securityLevel: 'strict',
		htmlLabels: false,
		// the user journey's task and section labels are HTML unless told otherwise
		journey: { textPlacement: 'tspan' },
		theme: dark ? 'dark' : 'neutral',
		darkMode: dark,
		fontFamily: font,
		suppressErrorRendering: true,
		secure: SECURE
	});
	const box = document.createElement('div');
	box.setAttribute('dir', 'ltr');
	box.setAttribute('aria-hidden', 'true');
	// fixed and out of sight: it never widens the page (an Arabic page scrolls to the left)
	box.style.cssText =
		'position:fixed;top:0;left:0;width:1000px;visibility:hidden;pointer-events:none;z-index:-1';
	document.body.append(box);
	try {
		const { svg } = await mermaid.render(`montada-diagram-${++count}`, source, box);
		return svg;
	} finally {
		box.remove();
	}
}

/**
 * A diagram drawn and sanitized, as nodes of this document (clone them to show them more than
 * once). Rejects when Mermaid can't read the source or nothing safe is left of the drawing.
 */
export function drawDiagram(
	source: string,
	dark: boolean,
	font: string
): Promise<DocumentFragment> {
	const run = queue.then(() => draw(source, dark, font));
	queue = run.catch(() => undefined);
	return run.then((svg) => {
		// HTML in the drawing (a diagram kind, or a diagram's own setting, that draws labels so):
		// the sanitizer would drop those labels, so show the source rather than empty boxes
		if (/<foreignObject\b/i.test(svg)) throw new Error('a drawing with HTML labels');
		const nodes = diagramNodes(svg, document);
		if (!nodes) throw new Error('nothing left of the drawing');
		return nodes;
	});
}
