// @ts-check
/**
 * Montada's page heads, shared by the app (src/lib/seo) and the snapshot generator
 * (scripts/seo/generate.mjs): the title, description, canonical URL, robots, Open Graph and
 * Twitter tags and JSON-LD of the home page, a category, a thread and every other page, and a
 * post's Markdown as plain text. Plain data in, plain data out: no dependency and no DOM, so this
 * folder alone is all the generator needs on a server with Node 22.
 *
 * What a visitor can read decides whether a page may be indexed: only the public tiers, and none
 * while the forum requires sign-in. Pages a visitor can't read get `noindex` and only a title
 * and a description (no canonical, Open Graph or JSON-LD).
 */

/** The access tiers a signed-out visitor reads (src/lib/model/tiers.ts: `read: 'public'`). */
export const PUBLIC_TIERS = Object.freeze(['pub', 'pubreply', 'pubstaff']);

/**
 * Pages no search engine should index, by path prefix: the back office, setup, signing in, a
 * member's own lists, writing and searching. robots.txt disallows them too.
 */
export const PRIVATE_PATHS = Object.freeze([
	'/admin',
	'/setup',
	'/login',
	'/register',
	'/reset',
	'/saved',
	'/notifications',
	'/following',
	'/new',
	'/search',
	'/members',
	'/drafts',
	'/missed',
	'/scheduled'
]);

/** Allowed values for settings.threads.replies_per_page (one setting for crawlers and every layout). */
export const REPLY_PAGE_SIZES = Object.freeze(/** @type {const} */ ([10, 25, 50]));
/** Default top-level replies per numbered page (?page=N). */
export const DEFAULT_REPLIES_PER_PAGE = 50;
/** Max plain-text characters for the opening post in JSON-LD. */
export const OP_TEXT_MAX = 5000;
/** Max plain-text characters for each comment / answer in JSON-LD. */
export const COMMENT_TEXT_MAX = 2000;
/** Default minimum public threads for a tag page to be indexed. */
export const DEFAULT_TAG_MIN_THREADS = 2;
/** Max custom robots.txt characters stored in settings.seo.custom_robots. */
export const CUSTOM_ROBOTS_MAX = 2000;
/** AI training crawlers blocked when settings.seo.ai_crawlers === 'disallow'. */
export const AI_CRAWLERS = Object.freeze(['GPTBot', 'CCBot', 'ClaudeBot', 'Google-Extended']);
/** IndexNow key format (8–128 ASCII letters, digits, hyphens). */
export const INDEXNOW_KEY_RE = /^[A-Za-z0-9-]{8,128}$/;

/** Between a title's parts: "Thread · Category · Forum". */
export const TITLE_SEP = ' · ';
/** A description's length (search engines show about this much). */
export const DESCRIPTION_MAX = 160;
/** A description reads a post's first this many characters (enough, and a bound on the work). */
export const EXCERPT_SOURCE_MAX = 20_000;
/** What plain text shows in place of a spoiler (src/lib/spoilers.ts SPOILER_MASK). */
export const SPOILER_MASK = '░░░░';
/** The forum's RSS feed (the newest public threads), which the generator writes (feed.mjs). */
export const FEED_PATH = '/feed.xml';
/** A feed's media type. */
export const FEED_TYPE = 'application/rss+xml';

/** @typedef {'ar' | 'en'} Locale */
/** @typedef {10 | 25 | 50} RepliesPerPage */
/** @typedef {{ en?: string, ar?: string }} I18nText */
/** @typedef {{ google?: string, bing?: string, yandex?: string }} VerificationTokens */
/** @typedef {{ name?: string, property?: string, content: string }} MetaTag */
/** @typedef {{ rel: string, href: string, type?: string, title?: string }} LinkTag */
/** @typedef {{ url: string, alt: string }} PostImage */
/**
 * @typedef {object} ImageResolveOptions
 * @property {string | null} [publicDmartUrl]
 * @property {string | null} [origin]
 * @property {string | null} [space]
 */
/**
 * @typedef {object} HeadModel
 * @property {string} title
 * @property {string} description
 * @property {Locale} lang
 * @property {'rtl' | 'ltr'} dir
 * @property {boolean} index false: `noindex`
 * @property {string | null} canonical absolute; null on a page not to index
 * @property {MetaTag[]} meta every <meta> but the charset and viewport (description first)
 * @property {LinkTag[]} links
 * @property {Record<string, unknown>[]} jsonLd
 */

/**
 * Normalizes `settings.threads.replies_per_page` (or `settings.repliesPerPage` on generator
 * settings) to one of 10, 25 or 50, falling back to 50 for anything missing or invalid.
 * Shared by the app, snapshot generator, montada-serve and edge adapters so every URL shows the
 * exact same slice of replies everywhere.
 * @param {any} settings
 * @returns {RepliesPerPage}
 */
export function repliesPerPage(settings) {
	const v = settings?.threads?.replies_per_page ?? settings?.repliesPerPage;
	return v === 10 || v === 25 || v === 50 ? v : DEFAULT_REPLIES_PER_PAGE;
}

/**
 * Normalizes a configured public origin (e.g. `https://forum.example`). Returns null when empty
 * or not a bare http(s) origin (no path, query or hash).
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeOrigin(raw) {
	if (typeof raw !== 'string') return null;
	const s = raw.trim();
	if (!s) return null;
	try {
		const u = new URL(s);
		if (
			(u.protocol !== 'https:' && u.protocol !== 'http:') ||
			(u.pathname !== '/' && u.pathname !== '') ||
			u.search ||
			u.hash
		) {
			return null;
		}
		return u.origin;
	} catch {
		return null;
	}
}

/**
 * Localized "(Page N)" / "(صفحة N)" suffix for page 2+ titles.
 * @param {Locale} locale
 * @param {number} page
 */
export function pageTitleSuffix(locale, page) {
	return locale === 'ar' ? `(صفحة ${page})` : `(Page ${page})`;
}

/** Tag rule matching src/lib/model/tags.ts (letters, marks, digits, `_`, `-`, max 32). */
const TAG_CHARS = /[\p{L}\p{M}\p{N}_-]/u;
const RESERVED_TAGS = Object.freeze(['null', 'true', 'false']);
const MAX_TAG_LENGTH = 32;

/**
 * Whether `t` is a safe tag name for `/tag/<tag>` and dmart searches.
 * @param {unknown} t
 * @returns {t is string}
 */
export function isSafeTag(t) {
	if (typeof t !== 'string' || !t) return false;
	const chars = [...t];
	if (chars.length > MAX_TAG_LENGTH) return false;
	if (!chars.every((c) => TAG_CHARS.test(c))) return false;
	if (/^[-_]|[-_]$/.test(t)) return false;
	return !RESERVED_TAGS.includes(t.toLowerCase());
}

/**
 * Detects a thread's language ('ar' or 'en') from its text by Arabic vs Latin letter counts,
 * falling back to `fallback` when inconclusive.
 * @param {string} text
 * @param {Locale} fallback
 * @returns {Locale}
 */
export function detectLanguage(text, fallback = 'ar') {
	let ar = 0;
	let en = 0;
	const sample = String(text ?? '').slice(0, 4000);
	for (let i = 0; i < sample.length; i++) {
		const c = sample.charCodeAt(i);
		if (
			(c >= 0x0621 && c <= 0x064a) ||
			(c >= 0x066e && c <= 0x06d3) ||
			(c >= 0x0750 && c <= 0x077f) ||
			(c >= 0x08a0 && c <= 0x08ff)
		) {
			ar++;
		} else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) {
			en++;
		}
	}
	const total = ar + en;
	if (total === 0) return fallback;
	if (ar > 0 && ar / total >= 0.3) return 'ar';
	if (en > 0 && ar === 0) return 'en';
	if (en >= 5 && ar / total < 0.2) return 'en';
	return fallback;
}

/** @param {string} path */
export function isPrivatePath(path) {
	return PRIVATE_PATHS.some((p) => path === p || path.startsWith(p + '/'));
}

/**
 * @param {string} tier
 * @param {boolean} requireLogin
 */
export function visitorCanRead(tier, requireLogin) {
	return !requireLogin && PUBLIC_TIERS.includes(tier);
}

/**
 * The text in `locale`, else in the other language (src/lib/format.ts pickText).
 * @param {I18nText | null | undefined} t
 * @param {Locale} locale
 */
export function pickText(t, locale) {
	const other = locale === 'ar' ? 'en' : 'ar';
	const v = t?.[locale] || t?.[other] || '';
	return typeof v === 'string' ? v : '';
}

/**
 * @param {Locale} locale
 * @returns {'rtl' | 'ltr'}
 */
export function dirOf(locale) {
	return locale === 'ar' ? 'rtl' : 'ltr';
}

/** @param {string} category @param {string} shortname */
export function threadPath(category, shortname) {
	return `/t/${encodeURIComponent(category)}/${encodeURIComponent(shortname)}`;
}

/**
 * Thread path with optional page number (page 1 canonicalizes to the bare URL).
 * @param {string} category @param {string} shortname @param {number} [page]
 */
export function threadPagePath(category, shortname, page = 1) {
	const base = threadPath(category, shortname);
	const n = Number.isInteger(page) && page > 1 ? page : 1;
	return n > 1 ? `${base}?page=${n}` : base;
}

/**
 * Category path with optional page number (page 1 canonicalizes to `/c/<key>`).
 * @param {string} key @param {number} [page]
 */
export function categoryPagePath(key, page = 1) {
	const base = `/c/${encodeURIComponent(key)}`;
	const n = Number.isInteger(page) && page > 1 ? page : 1;
	return n > 1 ? `${base}?page=${n}` : base;
}

/** @param {string} tag */
export function tagPagePath(tag) {
	return `/tag/${encodeURIComponent(tag)}`;
}

/** Public events page path. */
export function eventsPagePath() {
	return '/events';
}

/**
 * A public category's RSS feed (its newest threads), which the generator writes beside the
 * category page's snapshot.
 * @param {string} key
 */
export function categoryFeedPath(key) {
	return `${categoryPagePath(key)}/feed.xml`;
}

/** @param {string} user */
export function userPagePath(user) {
	return `/u/${encodeURIComponent(user)}`;
}

/** @param {string} origin @param {string} path */
export function absoluteUrl(origin, path) {
	return origin.replace(/\/+$/, '') + (path.startsWith('/') ? path : '/' + path);
}

/** @param {string} s */
export function collapse(s) {
	return s.replace(/\s+/g, ' ').trim();
}

/**
 * `text` on one line, cut at `max` characters (whole code points) with an ellipsis, at a word
 * break when one is close.
 * @param {string} text
 * @param {number} [max]
 */
export function clip(text, max = DESCRIPTION_MAX) {
	const s = collapse(text);
	const chars = Array.from(s);
	if (chars.length <= max) return s;
	let cut = chars.slice(0, max - 1).join('');
	// mid-word: back to the word's start, when it is near
	const space = cut.lastIndexOf(' ');
	if (chars[max - 1] !== ' ' && space > 0 && space > cut.length - 20) cut = cut.slice(0, space);
	return cut.replace(/[\s.,;:!?،؛-]+$/u, '') + '…';
}

const ENTITIES = /** @type {Record<string, string>} */ ({
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' '
});

/** @param {string} s */
function decodeEntities(s) {
	return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
		const lower = String(e).toLowerCase();
		if (lower.startsWith('#x')) return codePoint(parseInt(lower.slice(2), 16), m);
		if (lower.startsWith('#')) return codePoint(parseInt(lower.slice(1), 10), m);
		return ENTITIES[lower] ?? m;
	});
}

/** @param {number} n @param {string} fallback */
function codePoint(n, fallback) {
	return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : fallback;
}

/**
 * Code spans as placeholders (`\u0000<n>\u0000`), their text in `code`. A run of n backticks
 * opens one and the next run of exactly n closes it (CommonMark); a run with no such closer is
 * plain text. One pass over the runs: never a rescan.
 * @param {string} s
 */
function codeSpans(s) {
	/** @type {[number, number][]} the backtick runs: start, length (an escaped first one left out) */
	const runs = [];
	for (let i = 0; i < s.length;) {
		if (s[i] !== '`') {
			i++;
			continue;
		}
		let j = i;
		while (s[j] === '`') j++;
		const start = i > 0 && s[i - 1] === '\\' ? i + 1 : i;
		if (j > start) runs.push([start, j - start]);
		i = j;
	}
	/** each run's next run of the same length, or -1 */
	const next = new Array(runs.length).fill(-1);
	/** @type {Map<number, number>} */
	const later = new Map();
	for (let k = runs.length - 1; k >= 0; k--) {
		next[k] = later.get(runs[k][1]) ?? -1;
		later.set(runs[k][1], k);
	}
	/** @type {string[]} */
	const code = [];
	let text = '';
	let at = 0;
	for (let k = 0; k < runs.length;) {
		const j = next[k];
		if (j < 0) {
			k++;
			continue;
		}
		const [open, n] = runs[k];
		text += s.slice(at, open) + `\u0000${code.length}\u0000`;
		code.push(s.slice(open + n, runs[j][0]).trim());
		at = runs[j][0] + n;
		k = j + 1;
	}
	return { text: text + s.slice(at), code };
}

/** @param {string | undefined} c */
const blank = (c) => c === undefined || /\s/.test(c);

/**
 * The app's spoilers (src/lib/spoilers.ts), masked: a `||` before a character that is neither a
 * space nor a pipe opens one, the first `||` after it that follows a non-space and is not before
 * a third pipe closes it; a backslash escapes the next character. In one pass.
 * @param {string} s
 */
function appSpoilers(s) {
	/** @type {number[]} */
	const closers = [];
	for (let i = 0; i < s.length - 1; i++) {
		if (s[i] === '\\') i++;
		else if (s[i] === '|' && s[i + 1] === '|' && !blank(s[i - 1]) && s[i + 2] !== '|')
			closers.push(i);
	}
	let out = '';
	let at = 0;
	let c = 0;
	for (let i = 0; i < s.length - 1; i++) {
		if (s[i] === '\\') {
			i++;
			continue;
		}
		if (s[i] !== '|' || s[i + 1] !== '|' || blank(s[i + 2]) || s[i + 2] === '|') continue;
		while (c < closers.length && closers[c] < i + 2) c++;
		// no closer past this opener: none past a later one either
		if (c >= closers.length) break;
		out += s.slice(at, i) + SPOILER_MASK;
		at = closers[c] + 2;
		i = at - 1;
	}
	return out + s.slice(at);
}

/**
 * Every other `||…||` pair with text between (not only spaces and pipes), masked too: more than
 * the app hides, never less. In one pass.
 * @param {string} s
 */
function pipePairs(s) {
	let out = '';
	let at = 0;
	for (let open = s.indexOf('||'); open >= 0; open = s.indexOf('||', at)) {
		let close = -1;
		let filled = false;
		for (let from = open + 2; ;) {
			const next = s.indexOf('||', from);
			if (next < 0) break;
			filled ||= /[^|\s]/.test(s.slice(from, next));
			if (filled) {
				close = next;
				break;
			}
			from = next + 2;
		}
		// no filled pair from this opener: none from a later one either
		if (close < 0) break;
		out += s.slice(at, open) + SPOILER_MASK;
		at = close + 2;
	}
	return out + s.slice(at);
}

/**
 * HTML comments, and script and style elements with their content, dropped; one that is never
 * closed is left (its tag goes with the other tags). In one pass.
 * @param {string} s
 */
function dropHidden(s) {
	let out = '';
	let at = 0;
	for (let open = s.indexOf('<!--'); open >= 0; open = s.indexOf('<!--', at)) {
		const close = s.indexOf('-->', open + 4);
		if (close < 0) break;
		out += s.slice(at, open);
		at = close + 3;
	}
	s = out + s.slice(at);
	out = '';
	at = 0;
	const opener = /<(script|style)\b/gi;
	/** the tags with no closer left */
	const unclosed = new Set();
	for (let m = opener.exec(s); m; m = opener.exec(s)) {
		const tag = m[1].toLowerCase();
		if (unclosed.has(tag)) continue;
		const closer = new RegExp(`</${tag}\\s*>`, 'gi');
		closer.lastIndex = opener.lastIndex;
		const c = closer.exec(s);
		if (!c) {
			unclosed.add(tag);
			continue;
		}
		out += s.slice(at, m.index);
		at = c.index + c[0].length;
		opener.lastIndex = at;
	}
	return out + s.slice(at);
}

/**
 * Links and images as their text: `[text](url)`, `[text][ref]`, `![alt](src)`, `![alt][ref]`.
 * One pass, each "next `]`" and "next `)`" found once.
 * @param {string} s
 */
function linkText(s) {
	let out = '';
	let at = 0;
	let close = -1;
	let paren = -1;
	let ref = -1;
	/** @param {string} ch @param {number} from */
	const find = (ch, from) => {
		const i = s.indexOf(ch, from);
		return i < 0 ? Infinity : i;
	};
	for (let open = s.indexOf('['); open >= 0; open = s.indexOf('[', open + 1)) {
		if (close <= open) close = find(']', open + 1);
		if (close === Infinity) break;
		const image = open > at && s[open - 1] === '!';
		if (close === open + 1 && !image) continue;
		let end = Infinity;
		if (s[close + 1] === '(') {
			if (paren <= close + 1) paren = find(')', close + 2);
			end = paren;
		} else if (s[close + 1] === '[') {
			if (ref <= close + 1) ref = find(']', close + 2);
			end = ref;
		}
		if (end === Infinity) continue;
		out += s.slice(at, image ? open - 1 : open) + s.slice(open + 1, close);
		at = end + 1;
		open = end;
	}
	return out + s.slice(at);
}

/** What plain text shows in place of a diagram (src/lib/rich/placeholders.ts DIAGRAM_MASK). */
export const DIAGRAM_MASK = '[diagram]';

/** @param {string} c */
const isDigit = (c) => c !== undefined && c >= '0' && c <= '9';

/**
 * Whether `s[i]` starts a blank line (a newline, then only spaces or tabs up to the next one).
 * @param {string} s @param {number} i
 */
function blankLineAt(s, i) {
	if (s[i] !== '\n') return false;
	let j = i + 1;
	while (s[j] === ' ' || s[j] === '\t' || s[j] === '\r') j++;
	return s[j] === '\n';
}

/**
 * The app's formulas (src/lib/rich/syntax.ts inlineMathEnd, Pandoc's rules), found the same way:
 * the index just past the one opening at `s[at]` (`$…$`, or `$$…$$`), or -1. A backtick or a
 * code-span placeholder inside makes it text.
 * @param {string} s @param {number} at
 */
export function formulaEnd(s, at) {
	if (s[at] !== '$') return -1;
	const stops = (/** @type {string} */ c) => c === '`' || c === '\u0000';
	if (s[at + 1] === '$') {
		for (let i = at + 2; i < s.length; i++) {
			if (s[i] === '\\') i++;
			else if (stops(s[i]) || blankLineAt(s, i)) return -1;
			else if (s[i] === '$' && s[i + 1] === '$') return s.slice(at + 2, i).trim() ? i + 2 : -1;
		}
		return -1;
	}
	if (at + 1 >= s.length || blank(s[at + 1])) return -1;
	for (let i = at + 1; i < s.length; i++) {
		const c = s[i];
		if (c === '\\') {
			i++;
		} else if (stops(c) || blankLineAt(s, i)) {
			return -1;
		} else if (blank(c)) {
			let j = i;
			while (j < s.length && blank(s[j]) && !blankLineAt(s, j)) j++;
			if (s[j] === '$') return -1;
			i = j - 1;
		} else if (c === '$') {
			return isDigit(s[i + 1]) ? -1 : i + 1;
		}
	}
	return -1;
}

/**
 * The last line of the `$$` display block opening on `lines[at]` (src/lib/rich/syntax.ts
 * blockMath: up to 3 spaces, `$$`, then up to the first `$$` that ends a line, no blank line
 * between), or -1. Each line is read once.
 * @param {string[]} lines @param {number} at
 */
function mathBlockEnd(lines, at) {
	const open = /^ {0,3}\$\$/.exec(lines[at]);
	if (!open) return -1;
	let from = open[0].length;
	let filled = false;
	for (let k = at; k < lines.length; k++) {
		const s = lines[k];
		if (k > at && !s.trim()) return -1;
		for (let i = k === at ? from : 0; i < s.length; i++) {
			if (s[i] === '\\') {
				filled = true;
				i++;
			} else if (s[i] === '`') return -1;
			else if (s[i] === '$' && s[i + 1] === '$') return filled && !s.slice(i + 2).trim() ? k : -1;
			else if (!blank(s[i])) filled = true;
		}
		from = 0;
	}
	return -1;
}

/**
 * Formulas as placeholders (`\u0001<n>\u0001`), their source as written in `math`, so nothing
 * meant for prose (emphasis, escapes, tags) touches them. One pass: a formula never contains the
 * next `$` it doesn't end at.
 * @param {string} s
 */
function formulas(s) {
	/** @type {string[]} */
	const math = [];
	if (!s.includes('$')) return { text: s, math };
	let text = '';
	let at = 0;
	for (let i = s.indexOf('$'); i >= 0; i = s.indexOf('$', i)) {
		const end = i > 0 && s[i - 1] === '\\' ? -1 : formulaEnd(s, i);
		if (end < 0) {
			i++;
			continue;
		}
		text += s.slice(at, i) + `\u0001${math.length}\u0001`;
		math.push(s.slice(i, end));
		at = i = end;
	}
	return { text: text + s.slice(at), math };
}

/**
 * One paragraph's inline Markdown as text: code spans and formulas kept as written, spoilers
 * masked, links and images as their text, emphasis and HTML tags dropped. Linear in the text's
 * length: an author's post never stalls a page or a run.
 * @param {string} s
 */
function inlineText(s) {
	const { text: withCode, code } = codeSpans(s);
	const { text, math } = formulas(withCode);
	let t = pipePairs(appSpoilers(text));
	t = dropHidden(t)
		.replace(/<(https?:\/\/[^\s<>]+|mailto:[^\s<>]+)>/gi, '$1')
		.replace(/<br\s*\/?>/gi, ' ')
		.replace(/<\/?[A-Za-z][^<>]*>/g, '');
	t = linkText(t)
		.replace(/\*\*|__|~~/g, '')
		.replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '$1$2')
		.replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1$2')
		.replace(/\\([\\`*_{}[\]()#+\-.!|>~$])/g, '$1');
	t = decodeEntities(t);
	return (
		t
			// eslint-disable-next-line no-control-regex -- the formula placeholders set above
			.replace(/\u0001(\d+)\u0001/g, (_m, i) => math[Number(i)] ?? '')
			// eslint-disable-next-line no-control-regex -- the code-span placeholders set above
			.replace(/\u0000(\d+)\u0000/g, (_m, i) => code[Number(i)] ?? '')
	);
}

/**
 * @typedef {{ text: string, code: boolean }} TextBlock
 */

/**
 * A heading's text without its closing `#`s (`## Title ##`), with no backtracking scan.
 * @param {string} s
 */
function closingHashes(s) {
	const t = s.trimEnd();
	let k = t.length;
	while (k > 0 && t[k - 1] === '#') k--;
	return k < t.length && (k === 0 || blank(t[k - 1])) ? t.slice(0, k).trimEnd() : t;
}

/**
 * A post's Markdown as readable blocks of plain text, in order: paragraphs, headings, list
 * items and quotes become one-line text blocks; fenced and indented code keeps its lines. A
 * spoiler's text never shows (each reads as SPOILER_MASK). Never HTML: callers escape it.
 * @param {string} md
 * @returns {TextBlock[]}
 */
export function markdownBlocks(md) {
	const lines = String(md ?? '')
		.replace(/\r\n?/g, '\n')
		.split('\n');
	/** @type {TextBlock[]} */
	const out = [];
	/** @type {string[]} */
	let para = [];
	const flush = () => {
		const text = collapse(inlineText(para.join('\n')));
		if (text) out.push({ text, code: false });
		para = [];
	};
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
		if (fence) {
			flush();
			/** @type {string[]} */
			const body = [];
			for (i++; i < lines.length; i++) {
				if (lines[i].trimStart().startsWith(fence[1])) break;
				body.push(lines[i]);
			}
			const text = body.join('\n').trimEnd();
			// a diagram reads as DIAGRAM_MASK, as in the app's excerpts
			const lang = line.slice(fence[0].length).trim().split(/\s/)[0].toLowerCase();
			if (lang === 'mermaid') out.push({ text: DIAGRAM_MASK, code: false });
			else if (text.trim()) out.push({ text: decodeEntities(text), code: true });
			continue;
		}
		// a `$$` display block (the app's rule): its source, as written
		const math = mathBlockEnd(lines, i);
		if (math >= 0) {
			flush();
			out.push({
				text: lines
					.slice(i, math + 1)
					.join('\n')
					.trim(),
				code: true
			});
			i = math;
			continue;
		}
		if (!line.trim()) {
			flush();
			continue;
		}
		// a reference definition, a rule, a setext underline, a table's separator row
		if (
			/^\s{0,3}\[[^\]]+\]:\s*\S/.test(line) ||
			/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line) ||
			/^\s{0,3}=+\s*$/.test(line) ||
			/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)
		) {
			flush();
			continue;
		}
		// a heading, a list item or a table row starts a block of its own
		const heading = /^\s{0,3}(>\s?)*#{1,6}\s/.test(line);
		let stripped = line.replace(/^\s{0,3}(>\s?)+/, '').replace(/^\s{0,3}#{1,6}\s+/, '');
		if (heading) stripped = closingHashes(stripped);
		const item = /^\s*([-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?/.exec(stripped);
		// a table row starts and ends with one `|` (`||` opens or closes a spoiler)
		const row = /^\s*\|(?!\|).*[^|]\|\s*$/.test(stripped);
		if (heading || item || row) flush();
		let text = item ? stripped.slice(item[0].length) : stripped;
		if (row) {
			// table cells, spoilers kept whole: `||` is never a cell border
			text = text
				.replace(/^\s*\|/, '')
				.replace(/\|\s*$/, '')
				.split(/(?<!\|)\|(?!\|)/)
				.map((c) => c.trim())
				.join(' · ');
		}
		para.push(text);
		if (heading || row) flush();
	}
	flush();
	return out;
}

const RASTER_IMAGE_EXT = /\.(?:png|jpe?g|webp|gif|avif)$/i;

/**
 * Resolves a Markdown image `src` to a safe absolute public media URL on this forum's own DMART,
 * or null if it points elsewhere, uses a non-raster format (e.g. SVG), or cannot be verified.
 * Never hotlinks third-party sites (matching Montada's privacy rule).
 * @param {string} rawSrc
 * @param {ImageResolveOptions} [o]
 * @returns {string | null}
 */
export function resolvePostImageUrl(rawSrc, o) {
	if (!o || (!o.publicDmartUrl && !o.origin)) return null;
	let s = String(rawSrc ?? '').trim();
	if (!s) return null;
	if (s.startsWith('<')) {
		const end = s.indexOf('>');
		if (end < 0) return null;
		s = s.slice(1, end).trim();
	} else {
		const sp = s.search(/\s/);
		if (sp >= 0) s = s.slice(0, sp);
	}
	if (!s || /^data:|^javascript:/i.test(s)) return null;
	const base = o.origin
		? o.origin.replace(/\/+$/, '') + '/'
		: String(o.publicDmartUrl).replace(/\/+$/, '') + '/';
	let u;
	try {
		u = new URL(s, base);
	} catch {
		return null;
	}
	if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
	// Rewrite /managed/payload/media/ → /public/payload/media/ for public posts
	u.pathname = u.pathname.replace('/managed/payload/media/', '/public/payload/media/');
	if (!RASTER_IMAGE_EXT.test(u.pathname)) return null;
	const href = u.href;
	/** @type {string[]} */
	let restAfterSpace;
	if (o.publicDmartUrl) {
		const rawPub = o.publicDmartUrl.trim().replace(/\/+$/, '');
		const pubAbs = /^https?:\/\//i.test(rawPub)
			? rawPub
			: o.origin
				? new URL(rawPub, o.origin.replace(/\/+$/, '') + '/').href.replace(/\/+$/, '')
				: rawPub;
		const prefix = pubAbs + '/public/payload/media/';
		if (!href.startsWith(prefix)) return null;
		const afterMedia = href.slice(prefix.length);
		const segs = afterMedia.split('/');
		if (o.space && segs[0] !== o.space && segs[0] !== encodeURIComponent(o.space)) return null;
		restAfterSpace = segs.slice(1);
	} else {
		const originNorm = normalizeOrigin(o.origin);
		if (!originNorm || u.origin !== originNorm) return null;
		const idx = u.pathname.indexOf('/public/payload/media/');
		if (idx < 0) return null;
		const afterMedia = u.pathname.slice(idx + '/public/payload/media/'.length);
		const segs = afterMedia.split('/');
		if (o.space && segs[0] !== o.space && segs[0] !== encodeURIComponent(o.space)) return null;
		restAfterSpace = segs.slice(1);
	}
	// Never expose media stored under non-public tiers or private subpaths
	if (restAfterSpace[0] === 'c' && !PUBLIC_TIERS.includes(restAfterSpace[1])) return null;
	if (['pending', 'scheduled', 'drafts', 'profiles'].includes(restAfterSpace[0])) return null;
	return href;
}

/**
 * Strips fenced code blocks from Markdown (single pass), leaving non-code prose lines.
 * @param {string} md
 */
function stripCodeFences(md) {
	const lines = String(md ?? '')
		.replace(/\r\n?/g, '\n')
		.split('\n');
	/** @type {string[]} */
	const out = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
		if (fence) {
			for (i++; i < lines.length; i++) {
				if (lines[i].trimStart().startsWith(fence[1])) break;
			}
			continue;
		}
		out.push(line);
	}
	return out.join('\n');
}

/**
 * Extracts public uploaded post images from Markdown (`![alt](src)`), ignoring fenced code,
 * inline code, and spoilers (`||...||`). Linear time in the post length.
 * @param {string} md
 * @param {ImageResolveOptions} [o]
 * @returns {PostImage[]}
 */
export function extractPostImages(md, o) {
	if (!o || (!o.publicDmartUrl && !o.origin)) return [];
	const s = pipePairs(appSpoilers(codeSpans(stripCodeFences(md)).text));
	/** @type {PostImage[]} */
	const out = [];
	const seen = new Set();
	let close = -1;
	let paren = -1;
	/** @param {string} ch @param {number} from */
	const find = (ch, from) => {
		const i = s.indexOf(ch, from);
		return i < 0 ? Infinity : i;
	};
	for (let bang = s.indexOf('!['); bang >= 0; bang = s.indexOf('![', bang + 2)) {
		const open = bang + 1;
		if (close <= open) close = find(']', open + 1);
		if (close === Infinity) break;
		if (s[close + 1] !== '(') continue;
		if (paren <= close + 1) paren = find(')', close + 2);
		if (paren === Infinity) break;
		const alt = clip(decodeEntities(s.slice(open + 1, close)), 200);
		const rawSrc = s.slice(close + 2, paren);
		const url = resolvePostImageUrl(rawSrc, o);
		if (url && !seen.has(url)) {
			seen.add(url);
			out.push({ url, alt });
		}
		bang = paren;
	}
	return out;
}

/**
 * Removes verified public `![alt](src)` tokens from an inline text string (single pass),
 * returning both the remaining text and the extracted images.
 * @param {string} raw
 * @param {ImageResolveOptions} o
 * @returns {{ prose: string, images: PostImage[] }}
 */
function splitParagraphImages(raw, o) {
	const { text: withCode, code } = codeSpans(raw);
	const masked = pipePairs(appSpoilers(withCode));
	/** @type {PostImage[]} */
	const images = [];
	const seen = new Set();
	let out = '';
	let at = 0;
	let close = -1;
	let paren = -1;
	/** @param {string} ch @param {number} from */
	const find = (ch, from) => {
		const i = masked.indexOf(ch, from);
		return i < 0 ? Infinity : i;
	};
	for (let bang = masked.indexOf('!['); bang >= 0; bang = masked.indexOf('![', bang + 2)) {
		const open = bang + 1;
		if (close <= open) close = find(']', open + 1);
		if (close === Infinity) break;
		if (masked[close + 1] !== '(') continue;
		if (paren <= close + 1) paren = find(')', close + 2);
		if (paren === Infinity) break;
		const url = resolvePostImageUrl(masked.slice(close + 2, paren), o);
		if (url) {
			if (!seen.has(url)) {
				seen.add(url);
				images.push({ url, alt: clip(decodeEntities(masked.slice(open + 1, close)), 200) });
			}
			out += masked.slice(at, bang);
			at = paren + 1;
			bang = paren;
		}
	}
	const restored = (out + masked.slice(at)).replace(
		// eslint-disable-next-line no-control-regex -- code-span placeholders set above
		/\u0000(\d+)\u0000/g,
		(_m, i) => '`' + (code[Number(i)] ?? '') + '`'
	);
	return { prose: restored, images };
}

/**
 * @typedef {{ text: string, code: boolean, image?: PostImage }} RichBlock
 */

/**
 * Like `markdownBlocks`, plus standalone `image` blocks for verified public uploaded post photos
 * (used by snapshot/server HTML so Google Images can index post photos).
 * @param {string} md
 * @param {ImageResolveOptions} [imageOpts]
 * @returns {RichBlock[]}
 */
export function markdownRichBlocks(md, imageOpts) {
	if (!imageOpts || (!imageOpts.publicDmartUrl && !imageOpts.origin)) {
		return markdownBlocks(md);
	}
	const lines = String(md ?? '')
		.replace(/\r\n?/g, '\n')
		.split('\n');
	/** @type {RichBlock[]} */
	const out = [];
	/** @type {string[]} */
	let para = [];
	const flush = () => {
		if (!para.length) return;
		const joined = para.join('\n');
		para = [];
		const { prose, images } = splitParagraphImages(joined, imageOpts);
		const text = collapse(inlineText(prose));
		if (text) out.push({ text, code: false });
		for (const img of images) out.push({ text: img.alt, code: false, image: img });
	};
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
		if (fence) {
			flush();
			/** @type {string[]} */
			const body = [];
			for (i++; i < lines.length; i++) {
				if (lines[i].trimStart().startsWith(fence[1])) break;
				body.push(lines[i]);
			}
			const text = body.join('\n').trimEnd();
			const lang = line.slice(fence[0].length).trim().split(/\s/)[0].toLowerCase();
			if (lang === 'mermaid') out.push({ text: DIAGRAM_MASK, code: false });
			else if (text.trim()) out.push({ text: decodeEntities(text), code: true });
			continue;
		}
		const math = mathBlockEnd(lines, i);
		if (math >= 0) {
			flush();
			out.push({
				text: lines
					.slice(i, math + 1)
					.join('\n')
					.trim(),
				code: true
			});
			i = math;
			continue;
		}
		if (!line.trim()) {
			flush();
			continue;
		}
		if (
			/^\s{0,3}\[[^\]]+\]:\s*\S/.test(line) ||
			/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line) ||
			/^\s{0,3}=+\s*$/.test(line) ||
			/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)
		) {
			flush();
			continue;
		}
		const heading = /^\s{0,3}(>\s?)*#{1,6}\s/.test(line);
		let stripped = line.replace(/^\s{0,3}(>\s?)+/, '').replace(/^\s{0,3}#{1,6}\s+/, '');
		if (heading) stripped = closingHashes(stripped);
		const item = /^\s*([-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?/.exec(stripped);
		const row = /^\s*\|(?!\|).*[^|]\|\s*$/.test(stripped);
		if (heading || item || row) flush();
		let text = item ? stripped.slice(item[0].length) : stripped;
		if (row) {
			text = text
				.replace(/^\s*\|/, '')
				.replace(/\|\s*$/, '')
				.split(/(?<!\|)\|(?!\|)/)
				.map((c) => c.trim())
				.join(' · ');
		}
		para.push(text);
		if (heading || row) flush();
	}
	flush();
	return out;
}

/**
 * A post's Markdown as one paragraph of plain text per block, joined by blank lines.
 * @param {string} md
 */
export function markdownText(md) {
	return markdownBlocks(md)
		.map((b) => b.text)
		.join('\n\n');
}

/**
 * A post's Markdown as a description: one line, cut at DESCRIPTION_MAX. It reads the post's
 * first EXCERPT_SOURCE_MAX characters only, a spoiler the cut leaves open still hidden.
 * @param {string} md
 * @param {number} [max]
 */
export function excerptOf(md, max = DESCRIPTION_MAX) {
	let s = String(md ?? '');
	if (s.length > EXCERPT_SOURCE_MAX) {
		let end = EXCERPT_SOURCE_MAX;
		const c = s.charCodeAt(end - 1);
		if (c >= 0xd800 && c <= 0xdbff) end--;
		s = s.slice(0, end) + '||';
	}
	return clip(
		markdownBlocks(s)
			.map((b) => b.text)
			.join(' '),
		max
	);
}

/** @param {string} s */
export function escapeHtml(s) {
	return String(s)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

/**
 * JSON for a `<script type="application/ld+json">`: nothing in it can close the script or
 * start a comment, whatever the authors wrote.
 * @param {unknown} value
 */
export function jsonLdText(value) {
	return JSON.stringify(value)
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}

/** @param {Locale} locale */
export function ogLocale(locale) {
	return locale === 'ar' ? 'ar_AR' : 'en_US';
}

/**
 * @typedef {{ name: string, url: string }} Crumb
 */

/**
 * @param {Crumb[]} items
 * @returns {Record<string, unknown>}
 */
export function breadcrumbLd(items) {
	return {
		'@context': 'https://schema.org',
		'@type': 'BreadcrumbList',
		itemListElement: items.map((c, i) => ({
			'@type': 'ListItem',
			position: i + 1,
			name: c.name,
			item: c.url
		}))
	};
}

/**
 * @param {{ name: string, url: string, description: string, locale: Locale }} site
 * @returns {Record<string, unknown>}
 */
export function websiteLd(site) {
	return {
		'@context': 'https://schema.org',
		'@type': 'WebSite',
		name: site.name,
		url: site.url,
		...(site.description ? { description: site.description } : {}),
		inLanguage: site.locale,
		potentialAction: {
			'@type': 'SearchAction',
			target: {
				'@type': 'EntryPoint',
				urlTemplate: site.url.replace(/\/+$/, '') + '/search?q={search_term_string}'
			},
			'query-input': 'required name=search_term_string'
		}
	};
}

/**
 * @typedef {object} PersonRef
 * @property {string} shortname
 * @property {string} [name] the display name ('' or absent: the shortname)
 */

/**
 * @typedef {object} CommentInput
 * @property {string} shortname
 * @property {string} text plain text
 * @property {PersonRef} author
 * @property {string} published ISO instant
 * @property {string} [modified] ISO instant of last edit
 * @property {number} [upvotes] helpful / reaction count when known
 * @property {CommentInput[]} [comments] nested side replies
 */

/**
 * @typedef {object} EventInput
 * @property {number} start epoch ms
 * @property {number | null} [end] epoch ms
 * @property {string} [tz] IANA time zone
 * @property {string} [location] physical place
 * @property {string | null} [link] online URL
 */

/**
 * @typedef {object} ThreadInput
 * @property {string} category the category key
 * @property {string} shortname
 * @property {string} title
 * @property {string} body the opening post's Markdown
 * @property {PersonRef} author
 * @property {string} published ISO instant
 * @property {string} [modified] ISO instant of the last content edit
 * @property {number | null} [comments] the replies, when known
 * @property {number | null} [likes] reactions count, when known
 * @property {string[]} [tags]
 * @property {boolean} [qa] true for Q&A post types (emits QAPage instead of DiscussionForumPosting)
 * @property {CommentInput | null} [acceptedReply] accepted answer (when qa is true)
 * @property {EventInput | null} [event] event metadata when present
 * @property {string[]} [images] absolute URLs of verified public post images
 * @property {Locale} [locale] forum locale fallback for inLanguage
 */

/** @param {string} origin @param {PersonRef} p */
function personLd(origin, p) {
	return {
		'@type': 'Person',
		name: p.name || p.shortname,
		url: absoluteUrl(origin, userPagePath(p.shortname))
	};
}

/**
 * Recursive Comment JSON-LD node (top-level comments and nested side replies).
 * @param {string} origin
 * @param {string} threadUrl
 * @param {CommentInput} c
 * @returns {Record<string, unknown>}
 */
function commentLd(origin, threadUrl, c) {
	return {
		'@type': 'Comment',
		url: `${threadUrl}#${encodeURIComponent(c.shortname)}`,
		text: clip(c.text, COMMENT_TEXT_MAX),
		author: personLd(origin, c.author),
		datePublished: c.published,
		...(c.modified ? { dateModified: c.modified } : {}),
		...(c.comments?.length
			? { comment: c.comments.map((sub) => commentLd(origin, threadUrl, sub)) }
			: {})
	};
}

/**
 * Answer JSON-LD node for QAPage (acceptedAnswer or suggestedAnswer).
 * @param {string} origin
 * @param {string} threadUrl
 * @param {CommentInput} c
 * @returns {Record<string, unknown>}
 */
function answerLd(origin, threadUrl, c) {
	return {
		'@type': 'Answer',
		url: `${threadUrl}#${encodeURIComponent(c.shortname)}`,
		text: clip(c.text, COMMENT_TEXT_MAX),
		author: personLd(origin, c.author),
		dateCreated: c.published,
		datePublished: c.published,
		...(c.modified ? { dateModified: c.modified } : {}),
		...(typeof c.upvotes === 'number' && c.upvotes >= 0 ? { upvoteCount: c.upvotes } : {}),
		...(c.comments?.length
			? { comment: c.comments.map((sub) => commentLd(origin, threadUrl, sub)) }
			: {})
	};
}

/**
 * @param {string} origin
 * @param {ThreadInput} t
 * @param {CommentInput[]} [comments] the replies a page shows
 * @returns {Record<string, unknown>}
 */
export function postingLd(origin, t, comments = []) {
	const url = absoluteUrl(origin, threadPath(t.category, t.shortname));
	const text = excerptOf(t.body, OP_TEXT_MAX);
	const count = typeof t.comments === 'number' ? t.comments : null;
	const likes = typeof t.likes === 'number' && t.likes > 0 ? t.likes : null;
	const stats = [];
	if (count !== null) {
		stats.push({
			'@type': 'InteractionCounter',
			interactionType: 'https://schema.org/CommentAction',
			userInteractionCount: count
		});
	}
	if (likes !== null) {
		stats.push({
			'@type': 'InteractionCounter',
			interactionType: 'https://schema.org/LikeAction',
			userInteractionCount: likes
		});
	}
	return {
		'@context': 'https://schema.org',
		'@type': 'DiscussionForumPosting',
		'@id': url,
		url,
		mainEntityOfPage: url,
		headline: clip(t.title, 110),
		...(text ? { text } : {}),
		inLanguage: detectLanguage(`${t.title} ${t.body}`, t.locale ?? 'ar'),
		...(t.images?.length ? { image: t.images.length === 1 ? t.images[0] : t.images } : {}),
		author: personLd(origin, t.author),
		datePublished: t.published,
		dateModified: t.modified || t.published,
		...(t.tags?.length ? { keywords: t.tags.join(', ') } : {}),
		...(count === null ? {} : { commentCount: count }),
		...(stats.length === 1
			? { interactionStatistic: stats[0] }
			: stats.length > 1
				? { interactionStatistic: stats }
				: {}),
		...(comments.length ? { comment: comments.map((c) => commentLd(origin, url, c)) } : {})
	};
}

/**
 * QAPage structured data for Q&A threads (postType.qa === true). Never emitted alongside
 * DiscussionForumPosting on the same page.
 * @param {string} origin
 * @param {ThreadInput} t
 * @param {CommentInput[]} [comments]
 * @returns {Record<string, unknown>}
 */
export function qaPageLd(origin, t, comments = []) {
	const url = absoluteUrl(origin, threadPath(t.category, t.shortname));
	const text = excerptOf(t.body, OP_TEXT_MAX);
	const accepted = t.acceptedReply ?? null;
	const suggested = accepted
		? comments.filter((c) => c.shortname !== accepted.shortname)
		: comments;
	const answerCount =
		typeof t.comments === 'number' ? t.comments : suggested.length + (accepted ? 1 : 0);
	return {
		'@context': 'https://schema.org',
		'@type': 'QAPage',
		mainEntity: {
			'@type': 'Question',
			'@id': url,
			url,
			name: clip(t.title, 110),
			...(text ? { text } : {}),
			inLanguage: detectLanguage(`${t.title} ${t.body}`, t.locale ?? 'ar'),
			...(t.images?.length ? { image: t.images.length === 1 ? t.images[0] : t.images } : {}),
			author: personLd(origin, t.author),
			dateCreated: t.published,
			datePublished: t.published,
			dateModified: t.modified || t.published,
			answerCount,
			...(accepted ? { acceptedAnswer: answerLd(origin, url, accepted) } : {}),
			...(suggested.length
				? { suggestedAnswer: suggested.map((c) => answerLd(origin, url, c)) }
				: {})
		}
	};
}

/**
 * Event structured data for threads carrying `body.event`.
 * @param {string} origin
 * @param {ThreadInput} t
 * @returns {Record<string, unknown> | null}
 */
export function eventLd(origin, t) {
	const e = t.event;
	if (!e || typeof e.start !== 'number' || !Number.isFinite(e.start)) return null;
	const url = absoluteUrl(origin, threadPath(t.category, t.shortname));
	const startDate = new Date(e.start).toISOString();
	const endDate =
		typeof e.end === 'number' && Number.isFinite(e.end) && e.end > e.start
			? new Date(e.end).toISOString()
			: undefined;
	const loc = typeof e.location === 'string' ? e.location.trim() : '';
	const link =
		typeof e.link === 'string' && /^https?:\/\//i.test(e.link.trim()) ? e.link.trim() : '';
	let eventAttendanceMode;
	/** @type {unknown} */
	let location;
	if (loc && link) {
		eventAttendanceMode = 'https://schema.org/MixedEventAttendanceMode';
		location = [
			{ '@type': 'Place', name: loc },
			{ '@type': 'VirtualLocation', url: link }
		];
	} else if (link) {
		eventAttendanceMode = 'https://schema.org/OnlineEventAttendanceMode';
		location = { '@type': 'VirtualLocation', url: link };
	} else if (loc) {
		eventAttendanceMode = 'https://schema.org/OfflineEventAttendanceMode';
		location = { '@type': 'Place', name: loc };
	}
	const description = excerptOf(t.body, 500);
	return {
		'@context': 'https://schema.org',
		'@type': 'Event',
		name: clip(t.title, 110),
		url,
		startDate,
		...(endDate ? { endDate } : {}),
		...(description ? { description } : {}),
		...(eventAttendanceMode ? { eventAttendanceMode } : {}),
		...(location ? { location } : {}),
		...(t.images?.length ? { image: t.images.length === 1 ? t.images[0] : t.images } : {}),
		organizer: personLd(origin, t.author),
		eventStatus: 'https://schema.org/EventScheduled'
	};
}

/**
 * CollectionPage (with optional ItemList) for category, tag and events pages.
 * @param {{ name: string, url: string, description?: string, items?: { name: string, url: string }[] }} o
 * @returns {Record<string, unknown>}
 */
export function collectionPageLd(o) {
	const items = o.items ?? [];
	return {
		'@context': 'https://schema.org',
		'@type': 'CollectionPage',
		name: o.name,
		url: o.url,
		...(o.description ? { description: o.description } : {}),
		...(items.length
			? {
					mainEntity: {
						'@type': 'ItemList',
						numberOfItems: items.length,
						itemListElement: items.map((it, i) => ({
							'@type': 'ListItem',
							position: i + 1,
							name: it.name,
							url: it.url
						}))
					}
				}
			: {})
	};
}

/**
 * @typedef {object} SiteInput
 * @property {string} origin the site's origin, e.g. https://forum.example
 * @property {string} name the forum's name, in `locale`
 * @property {string} tagline in `locale`
 * @property {Locale} locale
 * @property {string | null} [image] absolute URL of the forum's icon or logo
 * @property {string | null} [socialImage] absolute URL of the custom 1200x630 social card image
 * @property {VerificationTokens | null} [verification] search console verification meta tokens
 */

/**
 * @typedef {object} PageInput
 * @property {string} path the page's own path (its canonical URL's)
 * @property {string[]} titleParts before the forum's name, most specific first
 * @property {string} [description] '' or absent: the tagline
 * @property {boolean} index
 * @property {string} [robots] custom robots content when index is false (default 'noindex')
 * @property {'website' | 'article'} [type]
 * @property {{ published?: string, modified?: string, section?: string, tags?: string[] }} [article]
 * @property {string | null} [image] page-specific hero image (first post image -> summary_large_image)
 * @property {Record<string, unknown>[]} [jsonLd]
 * @property {string | null} [feed] the path of the page's RSS feed, named (by the page's title)
 *   in a `rel="alternate"` link when the page may be indexed
 * @property {VerificationTokens | null} [verification] verification metas (home page only)
 */

/**
 * A page's head.
 * @param {SiteInput} site
 * @param {PageInput} p
 * @returns {HeadModel}
 */
export function pageHead(site, p) {
	const parts = p.titleParts.map(collapse).filter(Boolean);
	const name = collapse(site.name);
	const title = [...parts, name].filter(Boolean).join(TITLE_SEP);
	const description = clip(p.description || site.tagline || name);
	/** @type {MetaTag[]} */
	const meta = [{ name: 'description', content: description }];
	const head = {
		title,
		description,
		lang: site.locale,
		dir: dirOf(site.locale),
		index: p.index,
		canonical: /** @type {string | null} */ (null),
		meta,
		links: /** @type {LinkTag[]} */ ([]),
		jsonLd: /** @type {Record<string, unknown>[]} */ ([])
	};
	const v = p.verification;
	if (v) {
		if (typeof v.google === 'string' && v.google.trim())
			meta.push({ name: 'google-site-verification', content: v.google.trim() });
		if (typeof v.bing === 'string' && v.bing.trim())
			meta.push({ name: 'msvalidate.01', content: v.bing.trim() });
		if (typeof v.yandex === 'string' && v.yandex.trim())
			meta.push({ name: 'yandex-verification', content: v.yandex.trim() });
	}
	if (!p.index) {
		meta.push({ name: 'robots', content: p.robots || 'noindex' });
		return head;
	}
	const url = absoluteUrl(site.origin, p.path);
	head.canonical = url;
	head.links.push({ rel: 'canonical', href: url });
	if (p.feed) {
		head.links.push({
			rel: 'alternate',
			type: FEED_TYPE,
			title,
			href: absoluteUrl(site.origin, p.feed)
		});
	}
	const ogTitle = parts[0] || name;
	const chosenImage = p.image || site.socialImage || site.image || null;
	const largeCard = Boolean(p.image || site.socialImage);
	meta.push(
		{ property: 'og:site_name', content: name },
		{ property: 'og:type', content: p.type ?? 'website' },
		{ property: 'og:title', content: ogTitle },
		{ property: 'og:description', content: description },
		{ property: 'og:url', content: url },
		{ property: 'og:locale', content: ogLocale(site.locale) }
	);
	if (chosenImage) meta.push({ property: 'og:image', content: chosenImage });
	const a = p.article;
	if (p.type === 'article' && a) {
		if (a.published) meta.push({ property: 'article:published_time', content: a.published });
		if (a.modified) meta.push({ property: 'article:modified_time', content: a.modified });
		if (a.section) meta.push({ property: 'article:section', content: a.section });
		for (const tag of a.tags ?? []) meta.push({ property: 'article:tag', content: tag });
	}
	meta.push(
		{ name: 'twitter:card', content: largeCard ? 'summary_large_image' : 'summary' },
		{ name: 'twitter:title', content: ogTitle },
		{ name: 'twitter:description', content: description }
	);
	if (chosenImage) meta.push({ name: 'twitter:image', content: chosenImage });
	head.jsonLd = p.jsonLd ?? [];
	return head;
}

/**
 * The home page: the forum's name and tagline, WebSite with its search, and any ownership
 * verification meta tags; with `feed`, the forum's RSS feed (FEED_PATH) as an alternate.
 * @param {SiteInput} site
 * @param {{ index: boolean, feed?: boolean }} o
 */
export function homeHead(site, o) {
	return pageHead(site, {
		path: '/',
		titleParts: [],
		index: o.index,
		feed: o.feed ? FEED_PATH : null,
		verification: site.verification ?? null,
		jsonLd: [
			websiteLd({
				name: collapse(site.name),
				url: absoluteUrl(site.origin, '/'),
				description: collapse(site.tagline),
				locale: site.locale
			})
		]
	});
}

/**
 * @typedef {object} CategoryInput
 * @property {string} key
 * @property {string} name in the site's locale
 * @property {string} [description] in the site's locale
 */

/**
 * The trail of a category page: the forum, its readable parents, the category.
 * @param {SiteInput} site
 * @param {CategoryInput[]} trail parents first, the category last
 * @returns {Crumb[]}
 */
function crumbs(site, trail) {
	return [
		{ name: collapse(site.name), url: absoluteUrl(site.origin, '/') },
		...trail.map((c) => ({
			name: collapse(c.name) || c.key,
			url: absoluteUrl(site.origin, categoryPagePath(c.key))
		}))
	];
}

/**
 * A category page (page 1 or `?page=N`); with `feed`, the category's RSS feed (categoryFeedPath)
 * as an alternate. Emits BreadcrumbList and CollectionPage (+ ItemList when items are given).
 * @param {SiteInput} site
 * @param {{ category: CategoryInput, parents?: CategoryInput[], index: boolean, feed?: boolean, page?: number, items?: { name: string, url: string }[] }} o
 */
export function categoryHead(site, o) {
	const c = o.category;
	const pageNum =
		Number.isInteger(o.page) && /** @type {number} */ (o.page) > 1
			? /** @type {number} */ (o.page)
			: 1;
	const path = categoryPagePath(c.key, pageNum);
	const catName = c.name || c.key;
	const titleLead = pageNum > 1 ? `${catName} ${pageTitleSuffix(site.locale, pageNum)}` : catName;
	const url = absoluteUrl(site.origin, path);
	return pageHead(site, {
		path,
		titleParts: [titleLead],
		description: c.description,
		index: o.index,
		feed: o.feed ? categoryFeedPath(c.key) : null,
		jsonLd: [
			breadcrumbLd(crumbs(site, [...(o.parents ?? []), c])),
			collectionPageLd({
				name: titleLead,
				url,
				description: c.description,
				items: o.items
			})
		]
	});
}

/**
 * A thread page (page 1 or `?page=N`): DiscussionForumPosting or QAPage (with comments & nested
 * side replies), BreadcrumbList, and Event when the thread carries one.
 * Page 1 canonicalizes to `/t/<cat>/<thread>`; page 2+ self-canonicalizes to `?page=N`.
 * @param {SiteInput} site
 * @param {{ category: CategoryInput, parents?: CategoryInput[], thread: ThreadInput, comments?: CommentInput[], index: boolean, page?: number }} o
 */
export function threadHead(site, o) {
	const t = { ...o.thread, locale: o.thread.locale ?? site.locale };
	const c = o.category;
	const pageNum =
		Number.isInteger(o.page) && /** @type {number} */ (o.page) > 1
			? /** @type {number} */ (o.page)
			: 1;
	const barePath = threadPath(t.category, t.shortname);
	const path = threadPagePath(t.category, t.shortname, pageNum);
	const trail = crumbs(site, [...(o.parents ?? []), c]);
	trail.push({ name: clip(t.title, 110), url: absoluteUrl(site.origin, barePath) });
	const titleLead = pageNum > 1 ? `${t.title} ${pageTitleSuffix(site.locale, pageNum)}` : t.title;
	const primaryLd = t.qa
		? qaPageLd(site.origin, t, o.comments ?? [])
		: postingLd(site.origin, t, o.comments ?? []);
	const evLd = eventLd(site.origin, t);
	return pageHead(site, {
		path,
		titleParts: [titleLead, c.name || c.key],
		description: excerptOf(t.body) || t.title,
		index: o.index,
		type: 'article',
		image: t.images?.[0] ?? null,
		article: {
			published: t.published,
			modified: t.modified || t.published,
			section: c.name || c.key,
			tags: t.tags ?? []
		},
		jsonLd: [primaryLd, breadcrumbLd(trail), ...(evLd ? [evLd] : [])]
	});
}

/**
 * A tag page (`/tag/<tag>`): CollectionPage + BreadcrumbList. Below threshold tags pass
 * `index: false, robots: 'noindex, follow'`.
 * @param {SiteInput} site
 * @param {{ tag: string, title: string, index: boolean, robots?: string, items?: { name: string, url: string }[] }} o
 */
export function tagHead(site, o) {
	const path = tagPagePath(o.tag);
	const url = absoluteUrl(site.origin, path);
	return pageHead(site, {
		path,
		titleParts: [o.title],
		index: o.index,
		robots: o.robots,
		jsonLd: [
			breadcrumbLd([
				{ name: collapse(site.name), url: absoluteUrl(site.origin, '/') },
				{ name: o.title, url }
			]),
			collectionPageLd({ name: o.title, url, items: o.items })
		]
	});
}

/**
 * The public events page (`/events`): CollectionPage + BreadcrumbList.
 * @param {SiteInput} site
 * @param {{ title: string, index: boolean, items?: { name: string, url: string }[] }} o
 */
export function eventsHead(site, o) {
	const path = eventsPagePath();
	const url = absoluteUrl(site.origin, path);
	return pageHead(site, {
		path,
		titleParts: [o.title],
		index: o.index,
		jsonLd: [
			breadcrumbLd([
				{ name: collapse(site.name), url: absoluteUrl(site.origin, '/') },
				{ name: o.title, url }
			]),
			collectionPageLd({ name: o.title, url, items: o.items })
		]
	});
}

/**
 * The forum's own pages an admin writes (src/lib/model/forumPages.ts), each at `/<key>`.
 * @typedef {'rules' | 'about'} ForumPageKey
 */
/** @type {readonly ForumPageKey[]} */
export const FORUM_PAGE_KEYS = Object.freeze(/** @type {ForumPageKey[]} */ (['rules', 'about']));

/** @param {ForumPageKey} key */
export function forumPagePath(key) {
	return `/${key}`;
}

/**
 * The forum's Rules or About page: "Title · Forum", its text's start as the description.
 * @param {SiteInput} site
 * @param {{ key: ForumPageKey, title: string, text: string, index: boolean }} o
 */
export function forumPageHead(site, o) {
	return pageHead(site, {
		path: forumPagePath(o.key),
		titleParts: [o.title],
		description: excerptOf(o.text),
		index: o.index
	});
}

/**
 * A `<script type="application/ld+json">` element's HTML, with `attrs` (e.g. ' data-seo').
 * @param {unknown} value
 * @param {string} [attrs]
 */
export function jsonLdScript(value, attrs = '') {
	return `<script${attrs} type="application/ld+json">${jsonLdText(value)}</script>`;
}

/**
 * Sanitizes custom robots.txt rules: strips control characters (keeps LF/tab), caps length at
 * CUSTOM_ROBOTS_MAX, trims trailing blank lines.
 * @param {unknown} raw
 */
export function sanitizeCustomRobots(raw) {
	if (typeof raw !== 'string') return '';
	return (
		raw
			.replace(/\r\n?/g, '\n')
			// eslint-disable-next-line no-control-regex -- stripping control chars is the point
			.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
			.slice(0, CUSTOM_ROBOTS_MAX)
			.trim()
	);
}

/**
 * robots.txt: every private page disallowed, optional AI training crawler disallows, optional
 * custom rules, and the sitemap's absolute URL when there is one.
 * `closed` (the forum requires sign-in, or `allow_indexing` is false): everything disallowed, no sitemap.
 * @param {{ sitemap?: string | null, closed?: boolean, aiCrawlers?: 'allow' | 'disallow', customRobots?: string | null }} [o]
 */
export function robotsTxt(o = {}) {
	if (o.closed) return 'User-agent: *\nDisallow: /\n';
	const lines = ['User-agent: *', ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`), 'Allow: /'];
	if (o.aiCrawlers === 'disallow') {
		for (const bot of AI_CRAWLERS) {
			lines.push('', `User-agent: ${bot}`, 'Disallow: /');
		}
	}
	const custom = sanitizeCustomRobots(o.customRobots);
	if (custom) lines.push('', custom);
	if (o.sitemap) lines.push('', `Sitemap: ${o.sitemap}`);
	return lines.join('\n') + '\n';
}

/** @param {MetaTag | LinkTag} tag */
function attrs(tag) {
	return Object.entries(tag)
		.filter(([, v]) => typeof v === 'string')
		.map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
		.join('');
}

/**
 * The head as HTML (the generator's snapshots). Every tag carries `data-seo`, so the app drops
 * them all as it boots and draws its own.
 * @param {HeadModel} head
 */
export function renderHead(head) {
	return [
		`<title data-seo>${escapeHtml(head.title)}</title>`,
		...head.meta.map((m) => `<meta data-seo${attrs(m)} />`),
		...head.links.map((l) => `<link data-seo${attrs(l)} />`),
		...head.jsonLd.map((ld) => jsonLdScript(ld, ' data-seo'))
	].join('\n\t\t');
}
