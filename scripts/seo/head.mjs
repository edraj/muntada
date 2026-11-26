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
	'/drafts'
]);

/** Between a title's parts: "Thread · Category · Forum". */
export const TITLE_SEP = ' · ';
/** A description's length (search engines show about this much). */
export const DESCRIPTION_MAX = 160;
/** A description reads a post's first this many characters (enough, and a bound on the work). */
export const EXCERPT_SOURCE_MAX = 20_000;
/** What plain text shows in place of a spoiler (src/lib/spoilers.ts SPOILER_MASK). */
export const SPOILER_MASK = '░░░░';

/** @typedef {'ar' | 'en'} Locale */
/** @typedef {{ en?: string, ar?: string }} I18nText */
/** @typedef {{ name?: string, property?: string, content: string }} MetaTag */
/** @typedef {{ rel: string, href: string }} LinkTag */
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

/** @param {string} key */
export function categoryPagePath(key) {
	return `/c/${encodeURIComponent(key)}`;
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

/**
 * One paragraph's inline Markdown as text: code spans kept as written, spoilers masked, links
 * and images as their text, emphasis and HTML tags dropped. Linear in the text's length: an
 * author's post never stalls a page or a run.
 * @param {string} s
 */
function inlineText(s) {
	const { text, code } = codeSpans(s);
	let t = pipePairs(appSpoilers(text));
	t = dropHidden(t)
		.replace(/<(https?:\/\/[^\s<>]+|mailto:[^\s<>]+)>/gi, '$1')
		.replace(/<br\s*\/?>/gi, ' ')
		.replace(/<\/?[A-Za-z][^<>]*>/g, '');
	t = linkText(t)
		.replace(/\*\*|__|~~/g, '')
		.replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/g, '$1$2')
		.replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1$2')
		.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1');
	t = decodeEntities(t);
	// eslint-disable-next-line no-control-regex -- the code-span placeholders set above
	return t.replace(/\u0000(\d+)\u0000/g, (_m, i) => code[Number(i)] ?? '');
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
			if (text.trim()) out.push({ text: decodeEntities(text), code: true });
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
 * @property {string[]} [tags]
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
 * @param {string} origin
 * @param {ThreadInput} t
 * @param {CommentInput[]} [comments] the replies a snapshot shows
 * @returns {Record<string, unknown>}
 */
export function postingLd(origin, t, comments = []) {
	const url = absoluteUrl(origin, threadPath(t.category, t.shortname));
	const text = excerptOf(t.body, 500);
	const count = typeof t.comments === 'number' ? t.comments : null;
	return {
		'@context': 'https://schema.org',
		'@type': 'DiscussionForumPosting',
		'@id': url,
		url,
		mainEntityOfPage: url,
		headline: clip(t.title, 110),
		...(text ? { text } : {}),
		author: personLd(origin, t.author),
		datePublished: t.published,
		dateModified: t.modified || t.published,
		...(t.tags?.length ? { keywords: t.tags.join(', ') } : {}),
		...(count === null
			? {}
			: {
					commentCount: count,
					interactionStatistic: {
						'@type': 'InteractionCounter',
						interactionType: 'https://schema.org/CommentAction',
						userInteractionCount: count
					}
				}),
		...(comments.length
			? {
					comment: comments.map((c) => ({
						'@type': 'Comment',
						url: `${url}#${encodeURIComponent(c.shortname)}`,
						text: clip(c.text, 500),
						author: personLd(origin, c.author),
						datePublished: c.published
					}))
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
 */

/**
 * @typedef {object} PageInput
 * @property {string} path the page's own path (its canonical URL's)
 * @property {string[]} titleParts before the forum's name, most specific first
 * @property {string} [description] '' or absent: the tagline
 * @property {boolean} index
 * @property {'website' | 'article'} [type]
 * @property {{ published?: string, modified?: string, section?: string, tags?: string[] }} [article]
 * @property {Record<string, unknown>[]} [jsonLd]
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
	if (!p.index) {
		meta.push({ name: 'robots', content: 'noindex' });
		return head;
	}
	const url = absoluteUrl(site.origin, p.path);
	head.canonical = url;
	head.links.push({ rel: 'canonical', href: url });
	const ogTitle = parts[0] || name;
	meta.push(
		{ property: 'og:site_name', content: name },
		{ property: 'og:type', content: p.type ?? 'website' },
		{ property: 'og:title', content: ogTitle },
		{ property: 'og:description', content: description },
		{ property: 'og:url', content: url },
		{ property: 'og:locale', content: ogLocale(site.locale) }
	);
	if (site.image) meta.push({ property: 'og:image', content: site.image });
	const a = p.article;
	if (p.type === 'article' && a) {
		if (a.published) meta.push({ property: 'article:published_time', content: a.published });
		if (a.modified) meta.push({ property: 'article:modified_time', content: a.modified });
		if (a.section) meta.push({ property: 'article:section', content: a.section });
		for (const tag of a.tags ?? []) meta.push({ property: 'article:tag', content: tag });
	}
	meta.push(
		{ name: 'twitter:card', content: 'summary' },
		{ name: 'twitter:title', content: ogTitle },
		{ name: 'twitter:description', content: description }
	);
	if (site.image) meta.push({ name: 'twitter:image', content: site.image });
	head.jsonLd = p.jsonLd ?? [];
	return head;
}

/**
 * The home page: the forum's name and tagline, and WebSite with its search.
 * @param {SiteInput} site
 * @param {{ index: boolean }} o
 */
export function homeHead(site, o) {
	return pageHead(site, {
		path: '/',
		titleParts: [],
		index: o.index,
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
 * A category page.
 * @param {SiteInput} site
 * @param {{ category: CategoryInput, parents?: CategoryInput[], index: boolean }} o
 */
export function categoryHead(site, o) {
	const c = o.category;
	return pageHead(site, {
		path: categoryPagePath(c.key),
		titleParts: [c.name || c.key],
		description: c.description,
		index: o.index,
		jsonLd: [breadcrumbLd(crumbs(site, [...(o.parents ?? []), c]))]
	});
}

/**
 * A thread page: DiscussionForumPosting (with the replies a snapshot shows) and its trail.
 * @param {SiteInput} site
 * @param {{ category: CategoryInput, parents?: CategoryInput[], thread: ThreadInput, comments?: CommentInput[], index: boolean }} o
 */
export function threadHead(site, o) {
	const t = o.thread;
	const c = o.category;
	const path = threadPath(t.category, t.shortname);
	const trail = crumbs(site, [...(o.parents ?? []), c]);
	trail.push({ name: clip(t.title, 110), url: absoluteUrl(site.origin, path) });
	return pageHead(site, {
		path,
		titleParts: [t.title, c.name || c.key],
		description: excerptOf(t.body) || t.title,
		index: o.index,
		type: 'article',
		article: {
			published: t.published,
			modified: t.modified || t.published,
			section: c.name || c.key,
			tags: t.tags ?? []
		},
		jsonLd: [postingLd(site.origin, t, o.comments ?? []), breadcrumbLd(trail)]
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
 * robots.txt: every private page disallowed, and the sitemap's absolute URL when there is one.
 * `closed` (the forum requires sign-in): everything disallowed, no sitemap.
 * @param {{ sitemap?: string | null, closed?: boolean }} [o]
 */
export function robotsTxt(o = {}) {
	if (o.closed) return 'User-agent: *\nDisallow: /\n';
	const lines = ['User-agent: *', ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`), 'Allow: /'];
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
