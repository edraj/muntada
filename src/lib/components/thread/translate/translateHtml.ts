/**
 * A post's rendered HTML (renderMarkdown's sanitized output) with its words translated: the HTML
 * is parsed into an inert copy (a <template>: nothing in it loads or runs), and only the data of
 * its text nodes changes, so every element and attribute stays as the sanitizer left it: links,
 * emphasis, lists, quotes, tables, pictures and spoilers keep their markup. The translator's
 * output only ever becomes text-node data (escaped when the copy is serialized), never markup.
 *
 * Each run of text between two tags is translated on its own: the blocks of a post (paragraphs,
 * list items, headings, quotes, table cells) are mostly one run each, and a link or emphasis
 * inside one splits it, which keeps the link and the emphasis at the cost of some fluency.
 * Left as written: code (`pre`, `code`, `kbd`, `samp`, `var`), anything marked `data-no-translate`
 * or `translate="no"` (formulas and diagrams; their renderer marks them), @mentions, video
 * cards, SVG and MathML, and text without a letter or that is only a web address.
 */

/** The elements whose text is never translated (nor anything inside them). */
export const NO_TRANSLATE = [
	'pre',
	'code',
	'kbd',
	'samp',
	'var',
	'svg',
	'math',
	'script',
	'style',
	'noscript',
	'template',
	'textarea',
	'title',
	'xmp',
	'iframe',
	'noembed',
	'noframes',
	'plaintext',
	'[data-no-translate]',
	'[translate="no"]',
	'a[data-mention]',
	'[data-video-embed]'
].join(', ');

const HAS_LETTER = /\p{L}/u;
const ONLY_URL = /^(?:https?:\/\/|www\.)\S+$/i;
const EDGES = /^(\s*)([\s\S]*?)(\s*)$/;

/** The text nodes of `root` that hold words to translate, in document order. */
export function translatableTexts(root: Node): Text[] {
	const doc = root.ownerDocument ?? (root as Document);
	const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const out: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const t = n as Text;
		const words = t.data.trim();
		if (!HAS_LETTER.test(words) || ONLY_URL.test(words)) continue;
		if (t.parentElement?.closest(NO_TRANSLATE)) continue;
		out.push(t);
	}
	return out;
}

/**
 * `html` with the words of its text nodes put through `translate` (one call per distinct run,
 * one at a time; the spaces around a run are kept). A failed call fails the whole.
 */
export async function translateHtml(
	html: string,
	translate: (text: string) => Promise<string>
): Promise<string> {
	const tpl = document.createElement('template');
	tpl.innerHTML = html;
	const done = new Map<string, string>();
	for (const t of translatableTexts(tpl.content)) {
		const [, lead, words, trail] = EDGES.exec(t.data)!;
		let out = done.get(words);
		if (out === undefined) {
			out = String(await translate(words));
			done.set(words, out);
		}
		t.data = lead + out + trail;
	}
	return tpl.innerHTML;
}
