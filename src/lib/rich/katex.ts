/**
 * Math, loaded on demand (draw.ts) the first time a rendered post has a formula: KaTeX, its
 * stylesheet and fonts, and the sanitizer for its output. KaTeX runs untrusted: no `\href`,
 * `\url`, `\includegraphics` or `\html…` (trust off), sizes capped, macros fresh per formula. Its
 * output then goes through a DOMPurify instance of its own: KaTeX's HTML (with the classes and
 * inline sizes its stylesheet needs), MathML for screen readers and the SVG of stretchy symbols;
 * nothing that links, loads, styles the page or runs.
 */
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { noFetchPurify } from './purify';

const purify = noFetchPurify();

/** Sizes an author writes (`\rule`, `\kern`, …) are capped at this many ems. */
const MAX_SIZE = 20;
/** A formula drawn taller than this many ems (a `\raisebox` far down, say) is refused. */
const MAX_HEIGHT = 100;

const CONFIG = {
	RETURN_DOM_FRAGMENT: true as const,
	USE_PROFILES: { html: true, svg: true, mathMl: true },
	// MathML's own wrapper for its TeX source: screen readers read the MathML, not the TeX
	ADD_TAGS: ['semantics', 'annotation'],
	FORBID_TAGS: [
		'a',
		'img',
		'image',
		'style',
		'form',
		'input',
		'button',
		'textarea',
		'select',
		'dialog',
		'audio',
		'video',
		'source',
		'iframe',
		'object',
		'embed'
	],
	FORBID_ATTR: ['id', 'name', 'href', 'xlink:href', 'src', 'srcset', 'autoplay', 'tabindex']
};

/** The tallest strut's height in ems (KaTeX sizes each line of a formula with one). */
function tallest(root: DocumentFragment): number {
	let max = 0;
	for (const strut of Array.from(root.querySelectorAll('.katex-strut'))) {
		const m = /(?:^|;)\s*height:\s*(-?[\d.]+)em/.exec(strut.getAttribute('style') ?? '');
		if (m) max = Math.max(max, Number(m[1]));
	}
	return max;
}

/**
 * The colour KaTeX draws what it won't do in (a command trust keeps off, like `\href`): a colour no
 * author picks, so finding it in the output tells such a formula apart.
 */
const REFUSED = '#cc0001';

/**
 * A formula drawn as sanitized nodes in `doc` (display math as a block). Throws when KaTeX can't
 * read it, when it uses a command KaTeX won't run here, or when it would be too tall to show.
 */
export function mathNodes(tex: string, display: boolean, doc: Document): DocumentFragment {
	const html = katex.renderToString(tex, {
		displayMode: display,
		output: 'htmlAndMathml',
		throwOnError: true,
		errorColor: REFUSED,
		trust: false,
		strict: 'ignore',
		maxSize: MAX_SIZE,
		maxExpand: 1000
	});
	if (html.includes(REFUSED)) throw new Error('a command that is not allowed');
	const frag = purify.sanitize(html, CONFIG) as DocumentFragment;
	if (tallest(frag) > MAX_HEIGHT) throw new Error('formula too tall');
	return doc === frag.ownerDocument ? frag : (doc.importNode(frag, true) as DocumentFragment);
}
