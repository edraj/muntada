// What a page says about itself, for a link preview: Open Graph and Twitter card meta tags, the
// description meta and <title>, read from its HTML as text (no DOM, nothing run). Every value
// comes out as plain text, entities decoded, tags, control and direction-override characters
// taken out, whitespace folded, cut to a length. The pictures a preview may carry are told by
// their first bytes, never by what the server called them.

/** The longest title, description and site name a preview keeps (characters). */
export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 300;
export const SITE_MAX = 100;
/** The longest address kept (a picture's, a page's). */
export const URL_MAX = 2048;

/** The picture types a preview may carry, by their magic bytes. */
export const PICTURE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

/** The type of a PNG, JPEG, WebP or GIF picture by its first bytes; null for anything else. */
export function pictureType(/** @type {Uint8Array} */ b) {
	if (!b || b.length < 12) return null;
	const at = (/** @type {number} */ i, /** @type {string} */ s) =>
		[...s].every((c, k) => b[i + k] === c.charCodeAt(0));
	if (b[0] === 0x89 && at(1, 'PNG\r\n\x1a\n')) return 'image/png';
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
	if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif';
	if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
	return null;
}

/** Named entities pages use in titles; anything else stays as written. */
const ENTITIES = Object.freeze({
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
	hellip: '…',
	mdash: '—',
	ndash: '–',
	lsquo: '‘',
	rsquo: '’',
	sbquo: '‚',
	ldquo: '“',
	rdquo: '”',
	bdquo: '„',
	laquo: '«',
	raquo: '»',
	lsaquo: '‹',
	rsaquo: '›',
	copy: '©',
	reg: '®',
	trade: '™',
	middot: '·',
	bull: '•',
	euro: '€',
	pound: '£',
	yen: '¥',
	cent: '¢',
	deg: '°',
	times: '×',
	divide: '÷',
	shy: ''
});

/** HTML character references in `s` decoded (numeric ones and the common named ones). */
export function decodeEntities(/** @type {string} */ s) {
	return s.replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z][a-zA-Z0-9]{1,31});?/g, (m, ref) => {
		if (ref[0] === '#') {
			const n =
				ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
			if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '�';
			return String.fromCodePoint(n);
		}
		const named = /** @type {Record<string, string>} */ (ENTITIES)[ref.toLowerCase()];
		return named ?? m;
	});
}

/**
 * Control characters (C0 and C1, which a line of text has no use for) and the bidi embedding,
 * override and isolate controls (a title could turn the text around it backwards).
 */
// eslint-disable-next-line no-control-regex
const UNWANTED = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/**
 * `raw` as one line of plain text: entities decoded, tags dropped, unwanted characters out,
 * whitespace folded, at most `max` characters (a cut one ends with …). '' for nothing.
 * @param {unknown} raw @param {number} max
 */
export function plainText(raw, max) {
	if (typeof raw !== 'string') return '';
	const text = decodeEntities(raw.replace(/<\/?[a-zA-Z][^<>]*>/g, ' '))
		.replace(/[\t\n\r\f\v]+/g, ' ')
		.replace(UNWANTED, '')
		.replace(/\s+/g, ' ')
		.trim();
	const chars = [...text];
	if (chars.length <= max) return text;
	return (
		chars
			.slice(0, max - 1)
			.join('')
			.trimEnd() + '…'
	);
}

/** Parts of a page that hold no meta tags worth reading (and could fake one): scripts, styles… */
const SKIP =
	/<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript|svg|math|textarea)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;

/** The attributes of one tag's inside (`name="v"`, `name='v'`, `name=v`, `name`), keys lowercase. */
export function attributes(/** @type {string} */ inside) {
	/** @type {Record<string, string>} */
	const out = {};
	const re = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+)))?/g;
	for (const m of inside.matchAll(re)) {
		const k = m[1].toLowerCase();
		if (!(k in out)) out[k] = m[2] ?? m[3] ?? m[4] ?? '';
	}
	return out;
}

/**
 * The charset a page's bytes are in: a byte order mark, the Content-Type header's, a
 * `<meta charset>` (or http-equiv) in its first 2 KB; else UTF-8.
 * @param {Uint8Array} bytes @param {string | null} header
 */
export function charsetOf(bytes, header) {
	if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
	if (header) return header.toLowerCase();
	const head = Buffer.from(bytes.subarray(0, 2048)).toString('latin1');
	const m =
		/<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([A-Za-z0-9._:-]+)/i.exec(head) ??
		/<meta\b[^>]*?content\s*=\s*["'][^"']*charset=([A-Za-z0-9._:-]+)/i.exec(head);
	return m ? m[1].toLowerCase() : 'utf-8';
}

/** A page's bytes as text, in its charset (UTF-8 when it names one this Node can't read). */
export function decodePage(/** @type {Uint8Array} */ bytes, /** @type {string | null} */ header) {
	const label = charsetOf(bytes, header);
	try {
		return new TextDecoder(label).decode(bytes);
	} catch {
		return new TextDecoder('utf-8').decode(bytes);
	}
}

/**
 * @typedef {object} PageMeta
 * @property {string} title
 * @property {string} description
 * @property {string} site
 * @property {string | null} image an absolute http(s) address, or null
 */

/**
 * What a page's HTML says of it: the Open Graph value first, then Twitter's, then the plain
 * description meta and <title>. `base` is the page's own address (relative pictures resolve
 * against it, and its host names the site when the page doesn't).
 * @param {string} html @param {string} base @returns {PageMeta}
 */
export function pageMeta(html, base) {
	const text = String(html ?? '').replace(SKIP, ' ');
	/** @type {Record<string, string>} */
	const found = {};
	// a quoted value may hold a `>`
	for (const m of text.matchAll(/<meta\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
		const a = attributes(m[1]);
		const key = (a.property ?? a.name ?? a.itemprop ?? '').trim().toLowerCase();
		const content = a.content;
		if (!key || typeof content !== 'string' || !content.trim() || key in found) continue;
		found[key] = content;
	}
	const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(text)?.[1] ?? '';
	const first = (/** @type {string[]} */ keys, /** @type {number} */ max) => {
		for (const k of keys) {
			const v = plainText(found[k], max);
			if (v) return v;
		}
		return '';
	};
	let host = '';
	try {
		host = new URL(base).hostname.replace(/^www\./, '');
	} catch {
		// no base: no site name from it
	}
	const title = first(['og:title', 'twitter:title'], TITLE_MAX) || plainText(titleTag, TITLE_MAX);
	const description = first(
		['og:description', 'twitter:description', 'description'],
		DESCRIPTION_MAX
	);
	const site = first(['og:site_name', 'application-name'], SITE_MAX) || plainText(host, SITE_MAX);
	let image = null;
	for (const k of [
		'og:image:secure_url',
		'og:image',
		'og:image:url',
		'twitter:image',
		'twitter:image:src'
	]) {
		const raw = found[k];
		if (typeof raw !== 'string') continue;
		try {
			const u = new URL(decodeEntities(raw.trim()), base);
			if ((u.protocol === 'https:' || u.protocol === 'http:') && u.href.length <= URL_MAX) {
				image = u.href;
				break;
			}
		} catch {
			// not an address: the next one
		}
	}
	return { title, description, site, image };
}
