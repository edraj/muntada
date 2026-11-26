/**
 * What Listen reads of a post (ListenButton): the words the reader sees in the post's body, taken
 * from the page when they press Listen (so a spoiler they revealed is read, and a translation
 * that shows is what is read), as blocks (spokenBlocks), then cut into sentence-sized chunks for
 * the browser's voice (speechChunks: Chrome stops an utterance that runs long).
 *
 * Read: paragraphs, headings, list items, quotes, table cells (each cell a block), link text,
 * inline code, @mentions (without the @), and a picture's alt text. A link whose text is only a
 * web address reads as its site's name ("example.com"), not letter by letter.
 * Left out: code blocks, formulas and diagrams (drawn or not, with their "couldn't draw" notes),
 * covered spoilers, pictures without alt text, video cards and other media, a closed
 * `<details>` but its summary, and anything hidden.
 */

/** Elements whose text is never read (nor anything inside them). */
export const UNSPOKEN = [
	'pre',
	'script',
	'style',
	'template',
	'noscript',
	'textarea',
	'svg',
	'math',
	'video',
	'audio',
	'iframe',
	'object',
	'embed',
	'canvas',
	'[data-math]',
	'[data-diagram]',
	'[data-rich-note]',
	'[data-video-embed]',
	// a file card (its name, type, size and Download) or a voice note's player
	'[data-file-card]',
	'span[data-spoiler]:not([data-revealed])',
	'[hidden]',
	'[aria-hidden="true"]'
].join(', ');

/** Elements that start and end a block of their own (a pause between blocks). */
const BLOCKS = new Set([
	'ADDRESS',
	'ARTICLE',
	'ASIDE',
	'BLOCKQUOTE',
	'BR',
	'CAPTION',
	'DD',
	'DETAILS',
	'DIV',
	'DL',
	'DT',
	'FIGCAPTION',
	'FIGURE',
	'FOOTER',
	'H1',
	'H2',
	'H3',
	'H4',
	'H5',
	'H6',
	'HEADER',
	'HR',
	'LI',
	'NAV',
	'OL',
	'P',
	'SECTION',
	'SUMMARY',
	'TABLE',
	'TBODY',
	'TD',
	'TFOOT',
	'TH',
	'THEAD',
	'TR',
	'UL'
]);

const ONLY_URL = /^(?:https?:\/\/|www\.)\S+$/i;
const SAYABLE = /[\p{L}\p{N}]/u;

/** A web address as its site's name (`www.` left off), or null when it is no address. */
export function siteName(url: string): string | null {
	try {
		const u = new URL(/^www\./i.test(url) ? `https://${url}` : url);
		return u.hostname.replace(/^www\./i, '') || null;
	} catch {
		return null;
	}
}

/** The words of `root` (a post's rendered body, as shown) a voice reads, block by block. */
export function spokenBlocks(root: Element): string[] {
	const blocks: string[] = [];
	let line = '';
	const flush = () => {
		const text = line.replace(/\s+/g, ' ').trim();
		if (SAYABLE.test(text)) blocks.push(text);
		line = '';
	};
	const visit = (node: Node): void => {
		if (node.nodeType === 3) {
			line += (node as Text).data;
			return;
		}
		if (node.nodeType !== 1) return;
		const el = node as Element;
		if (el.matches(UNSPOKEN)) return;
		const tag = el.tagName.toUpperCase();
		if (tag === 'IMG') {
			const alt = (el.getAttribute('alt') ?? '').trim();
			if (alt) line += ` ${alt} `;
			return;
		}
		if (tag === 'A') {
			const text = (el.textContent ?? '').trim();
			if (el.hasAttribute('data-mention')) {
				line += text.replace(/^@/, '');
				return;
			}
			if (ONLY_URL.test(text) && !el.querySelector('img')) {
				const site = siteName(text);
				if (site) line += site;
				return;
			}
		}
		const block = BLOCKS.has(tag);
		if (block) flush();
		// a closed <details> shows its summary only
		const closed = tag === 'DETAILS' && !el.hasAttribute('open');
		for (const child of Array.from(el.childNodes)) {
			if (closed && !(child.nodeType === 1 && (child as Element).tagName === 'SUMMARY')) continue;
			visit(child);
		}
		if (block) flush();
	};
	for (const child of Array.from(root.childNodes)) visit(child);
	flush();
	return blocks;
}

/**
 * The longest chunk, in characters: Chrome's network voices stop an utterance after about 15
 * seconds, and Arabic is spoken at about 11 characters a second.
 */
export const CHUNK_MAX = 150;

/** Where a sentence ends: after . ! ? ؟ … ۔ (and any closing quotes or brackets), before a space. */
const SENTENCE_END = /(?<=[.!?؟…۔][”’"'»)\]]*)\s+/u;
/** Where a clause ends: after , ، ; ؛ : before a space. */
const CLAUSE_END = /(?<=[,،;؛:])\s+/u;

/** `pieces` joined with spaces into as few chunks of at most `max` characters as they fit. */
function pack(pieces: string[], max: number): string[] {
	const out: string[] = [];
	let chunk = '';
	for (const p of pieces) {
		if (!p) continue;
		if (!chunk) chunk = p;
		else if (chunk.length + 1 + p.length <= max) chunk += ` ${p}`;
		else {
			out.push(chunk);
			chunk = p;
		}
	}
	if (chunk) out.push(chunk);
	return out;
}

/** `text` cut every `max` characters (a "word" longer than a chunk; never inside a character). */
function slices(text: string, max: number): string[] {
	const chars = Array.from(text);
	const out: string[] = [];
	for (let i = 0; i < chars.length; i += max) out.push(chars.slice(i, i + max).join(''));
	return out;
}

/** A sentence as chunks of at most `max`: whole when it fits, else at its clauses, then words. */
function fit(sentence: string, max: number): string[] {
	if (sentence.length <= max) return [sentence];
	const clauses = sentence.split(CLAUSE_END);
	if (clauses.length > 1)
		return pack(
			clauses.flatMap((c) => fit(c, max)),
			max
		);
	const words = sentence.split(/\s+/);
	if (words.length > 1)
		return pack(
			words.flatMap((w) => (w.length > max ? slices(w, max) : [w])),
			max
		);
	return slices(sentence, max);
}

/**
 * The blocks as the chunks a voice says one after another: each block's sentences, packed into
 * chunks of at most `max` characters (a block never shares a chunk with the next, so blocks
 * keep their pause); a sentence longer than that is cut at its clauses, then between words.
 */
export function speechChunks(blocks: readonly string[], max = CHUNK_MAX): string[] {
	return blocks.flatMap((b) =>
		pack(
			b.split(SENTENCE_END).flatMap((s) => fit(s, max)),
			max
		)
	);
}

/**
 * The body of the post `from` is in (from its footer's Listen button): every layout's post is a
 * `data-post` article, and PostBody marks its body `data-post-body`. Its own body, not one of a
 * post drawn inside it.
 */
export function postBodyOf(from: Element): HTMLElement | null {
	const post = from.closest<HTMLElement>('[data-post]');
	if (!post) return null;
	return (
		[...post.querySelectorAll<HTMLElement>('[data-post-body]')].find(
			(b) => b.closest('[data-post]') === post
		) ?? null
	);
}
