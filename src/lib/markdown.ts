import { marked, type TokenizerAndRendererExtension } from 'marked';
import createDOMPurify from 'dompurify';
import { getConfig } from './config';
import { hasToken } from './dmart/client';
import { EMBED_ATTRS, embedVideos } from './embeds';
import { FILE_CARD_ATTRS, fileCards } from './fileCards';
import { codeLanguage } from './highlight/languages';
import { highlighter } from './highlight/loader.svelte';
import { userUrl } from './model/paths';
import type { PostRef } from './model/types';
import { href } from './nav';
import { DIAGRAM_MASK, isDiagramLang, isMathLang } from './rich/placeholders';
import { blockMath, blockMathStart, inlineMath, maskMath, withoutMath } from './rich/syntax';
import { SPOILER_LABEL_ID, SPOILER_MASK, spoilerClosers, spoilerEnd } from './spoilers';

/**
 * The posts' sanitizer: an instance of its own, not DOMPurify's shared default one. Mermaid
 * (rich/mermaid.ts, loaded with a post's first diagram) adds hooks to that default instance for
 * good, and one of them would give an author's link back its own `target` and a weaker `rel`.
 */
const DOMPurify = createDOMPurify();

const SAFE_HREF = /^(?:https?:|mailto:|\/(?!\/)|#|\.{0,2}\/)/i;

const pageBase = () => (typeof location !== 'undefined' ? location.href : 'http://localhost/');

/**
 * Where dmart lives: its origin, and its base path without a trailing slash ('' at the origin
 * root, '/api' behind a reverse proxy, spec §6). A relative dmartUrl resolves against the page.
 * Null when the config is not loaded.
 */
function dmartBase(): { origin: string; path: string } | null {
	try {
		const d = new URL(getConfig().dmartUrl, pageBase());
		return { origin: d.origin, path: d.pathname.replace(/\/+$/, '') };
	} catch {
		return null;
	}
}

function allowedOrigins(): Set<string> {
	const set = new Set<string>();
	if (typeof location !== 'undefined') set.add(location.origin);
	// config not loaded: relative/same-origin only
	const dm = dmartBase();
	if (dm) set.add(dm.origin);
	return set;
}

function allowedUrl(v: string, origins: Set<string>): boolean {
	try {
		const u = new URL(v.trim(), pageBase());
		return /^https?:$/.test(u.protocol) && origins.has(u.origin);
	} catch {
		return false;
	}
}

function srcsetUrls(v: string): string[] {
	return v
		.split(',')
		.map((c) => c.trim().split(/\s+/)[0])
		.filter(Boolean);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const escapeHtml = (s: string) =>
	s
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');

/**
 * A block's spoiler closers (spoilers.ts), by the lexer's token list for the block's inline text:
 * that list sees its text only shrink from the front, so one scan serves every `||` in it (a
 * post of many lone `||` costs one pass, not one per `||`).
 */
const closersByRun = new WeakMap<object, { length: number; closers: number[] }>();

/** `||hidden text||` (spoilers.ts has the rule): a `span[data-spoiler]`, set up by prepareSpoilers. */
const spoiler: TokenizerAndRendererExtension = {
	name: 'spoiler',
	level: 'inline',
	start(src) {
		const i = src.indexOf('||');
		return i < 0 ? undefined : i;
	},
	tokenizer(src, tokens) {
		if (!src.startsWith('||')) return undefined;
		let run = closersByRun.get(tokens);
		if (!run || run.length < src.length) {
			run = { length: src.length, closers: spoilerClosers(src) };
			closersByRun.set(tokens, run);
		}
		const end = spoilerEnd(src, run.closers, run.length - src.length);
		if (end < 0) return undefined;
		return {
			type: 'spoiler',
			raw: src.slice(0, end + 2),
			tokens: this.lexer.inlineTokens(src.slice(2, end))
		};
	},
	renderer(token) {
		return `<span data-spoiler="">${this.parser.parseInline(token.tokens ?? [])}</span>`;
	}
};

/**
 * A formula (rich/syntax.ts has the rules): `$…$`, or `$$…$$` inside a paragraph as display math.
 * Its placeholder holds the source as written, so wherever it is not drawn (a signature, an
 * excerpt, a post before the math code is in) it reads as the author typed it. rich/draw.ts
 * draws it after sanitizing.
 */
const mathInline: TokenizerAndRendererExtension = {
	name: 'mathInline',
	level: 'inline',
	start(src) {
		const i = src.indexOf('$');
		return i < 0 ? undefined : i;
	},
	tokenizer(src) {
		const m = inlineMath(src);
		if (!m) return undefined;
		return { type: 'mathInline', raw: m.raw, text: m.raw, display: m.display };
	},
	renderer(token) {
		const kind = token.display ? 'display' : 'inline';
		return `<span data-math="${kind}" dir="ltr" data-no-translate="">${escapeHtml(token.text)}</span>`;
	}
};

/** A `$$` display block: its source in a code block (the look it keeps if it can't be drawn). */
const mathBlock: TokenizerAndRendererExtension = {
	name: 'mathBlock',
	level: 'block',
	start: blockMathStart,
	tokenizer(src) {
		const m = blockMath(src);
		if (!m) return undefined;
		return { type: 'mathBlock', raw: m.raw, text: m.raw.trim() };
	},
	renderer(token) {
		return `<div data-math="display" dir="ltr" data-no-translate=""><pre><code>${escapeHtml(token.text)}\n</code></pre></div>\n`;
	}
};

marked.use({
	extensions: [spoiler, mathInline, mathBlock],
	hooks: {
		// a `*` or `_` inside a formula never pairs with one outside it
		emStrongMask: maskMath
	},
	renderer: {
		// The language goes in `data-lang`, not a class (the sanitizer drops classes): colourCode
		// reads it after sanitizing. A ```math or ```mermaid fence is that code block in a
		// placeholder rich/draw.ts draws (the block stays as the source if it can't).
		code({ text, lang, escaped }) {
			const language = /^\S*/.exec(lang ?? '')?.[0] ?? '';
			const body = text ? text.replace(/\n$/, '') + '\n' : '';
			const attr = language ? ` data-lang="${escapeHtml(language)}"` : '';
			const block = `<pre><code${attr}>${escaped ? body : escapeHtml(body)}</code></pre>`;
			if (isMathLang(language))
				return `<div data-math="fence" dir="ltr" data-no-translate="">${block}</div>\n`;
			if (isDiagramLang(language))
				return `<div data-diagram="" dir="ltr" data-no-translate="">${block}</div>\n`;
			return `${block}\n`;
		}
	}
});

/**
 * A dmart payload URL in the current viewer's scope (`/managed/` when signed in, else
 * `/public/`): stored posts keep whichever scope their author had. Only
 * `<dmart origin><base path>/(managed|public)/payload/…` is a payload URL; other URLs are
 * unchanged.
 */
function inViewerScope(v: string): string {
	const dm = dmartBase();
	if (!dm) return v;
	const segment = `${escapeRe(dm.path)}/(?:managed|public)/payload/`;
	try {
		const u = new URL(v.trim(), pageBase());
		if (u.origin !== dm.origin || !new RegExp(`^${segment}`).test(u.pathname)) return v;
	} catch {
		return v;
	}
	// An authority cannot contain '/', so the first match is where the path starts.
	const scope = hasToken() ? 'managed' : 'public';
	return v.replace(new RegExp(segment), () => `${dm.path}/${scope}/payload/`);
}

/**
 * A URL of the post's own attachment, pointed at where the post is now. A post's files sit under
 * it (`…/payload/media/<space>/<its subpath>/<its shortname>/<file>`) and move with it ("Move
 * thread", a reply moved to another thread), but its text keeps the URL it was written with. So a
 * payload URL whose folder is the post's own shortname gets the post's current subpath; any other
 * URL (another post's file, another space, no post given) is unchanged.
 */
function atPost(v: string, at: PostRef | undefined): string {
	if (!at) return v;
	const dm = dmartBase();
	let space: string;
	try {
		space = getConfig().space;
	} catch {
		return v; // config not loaded: no dmart URLs to recognise
	}
	if (!dm || !space) return v;
	let u: URL;
	try {
		u = new URL(v.trim(), pageBase());
	} catch {
		return v;
	}
	const media = new RegExp(
		`^(${escapeRe(dm.path)}/(?:managed|public)/payload/media/${escapeRe(encodeURIComponent(space))}/)(.+)$`
	).exec(u.pathname);
	if (u.origin !== dm.origin || !media) return v;
	const parts = media[2].split('/');
	if (parts.length < 3 || decodeSegment(parts[parts.length - 2]) !== at.shortname) return v;
	const here = at.subpath
		.split('/')
		.filter(Boolean)
		.map((s) => encodeURIComponent(s));
	const now = [...here, parts[parts.length - 2], parts[parts.length - 1]].join('/');
	if (now === media[2]) return v;
	u.pathname = media[1] + now;
	return u.toString();
}

function decodeSegment(s: string): string {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

/** The post whose text is being rendered (renderMarkdown), for the sanitizer hook's atPost. */
let renderingAt: PostRef | undefined;

/** A stored URL as the post view loads it: moved with its post, in the viewer's scope. */
const shownUrl = (v: string) => inViewerScope(atPost(v, renderingAt));

function srcsetInViewerScope(v: string): string {
	return v
		.split(',')
		.map((c) => c.replace(/\S+/, (url) => shownUrl(url)))
		.join(',');
}

/**
 * The URL an image may load from (the post view's allowlist, in the viewer's scope), or null.
 * `at` is the post the image belongs to, so its own files load from where it is now.
 */
export function mediaSrc(url: string, at?: PostRef): string | null {
	const v = inViewerScope(atPost(url, at));
	return allowedUrl(v, allowedOrigins()) ? v : null;
}

/**
 * Whether `url` is a media payload URL of this forum's space under dmart's base (a file of one of
 * its posts): `<dmart origin><base path>/(managed|public)/payload/media/<space>/…`.
 */
function isForumMedia(url: string): boolean {
	const dm = dmartBase();
	let space: string;
	try {
		space = getConfig().space;
	} catch {
		return false; // config not loaded: no dmart URLs to recognise
	}
	if (!dm || !space) return false;
	let u: URL;
	try {
		u = new URL(url.trim(), pageBase());
	} catch {
		return false;
	}
	const prefix = `${dm.path}/(?:managed|public)/payload/media/${escapeRe(encodeURIComponent(space))}/`;
	return u.origin === dm.origin && new RegExp(`^${prefix}`).test(u.pathname);
}

let hooked = false;
function ensureHook() {
	if (hooked) return;
	hooked = true;
	DOMPurify.addHook('afterSanitizeAttributes', (node) => {
		if (node.tagName !== 'A') {
			const origins = allowedOrigins();
			let blocked: string | null = null;
			for (const attr of ['src', 'poster', 'srcset']) {
				const stored = node.getAttribute?.(attr);
				if (stored == null) continue;
				const v = attr === 'srcset' ? srcsetInViewerScope(stored) : shownUrl(stored);
				if (v !== stored) node.setAttribute(attr, v);
				const urls = attr === 'srcset' ? srcsetUrls(v) : [v];
				if (!urls.every((u) => allowedUrl(u, origins))) {
					blocked ??= urls[0] ?? v;
					node.removeAttribute(attr);
				}
			}
			if (blocked !== null && node.tagName === 'IMG')
				node.setAttribute('data-blocked-src', blocked);
			// images load as they near the viewport and decode off the main thread; media
			// fetches only its metadata until played
			if (node.tagName === 'IMG' && node.hasAttribute('src')) {
				node.setAttribute('loading', 'lazy');
				node.setAttribute('decoding', 'async');
			}
			if (node.tagName === 'VIDEO' || node.tagName === 'AUDIO')
				node.setAttribute('preload', 'metadata');
			return;
		}
		const stored = node.getAttribute('href');
		const href = stored === null ? null : shownUrl(stored);
		if (href !== null && href !== stored) node.setAttribute('href', href);
		if (href !== null && !SAFE_HREF.test(href.trim())) node.removeAttribute('href');
		if (node.hasAttribute('href')) {
			node.setAttribute('rel', 'nofollow noopener noreferrer');
			node.setAttribute('target', '_blank');
		} else {
			node.removeAttribute('rel');
			node.removeAttribute('target');
		}
	});
}

/**
 * One @mention character: Latin/Arabic letters and digits, _ and Arabic marks (dmart's shortname
 * rule). Shared with the editor's autocomplete (posting.ts).
 */
export const MENTION_CH = '(?:[A-Za-z0-9_\\u0621-\\u064A\\u0660-\\u0669]|[\\u064B-\\u065F])';
/** `@name` not preceded by a mention character or `@` (so `a@b.co` and `@@x` are not mentions). */
const MENTION = new RegExp(`(?<!${MENTION_CH}|@)@(${MENTION_CH}{1,64})`, 'g');

/** Mentions are never linked inside these (nor inside a link of the author's, or a formula). */
const NO_MENTIONS = 'a, code, pre, kbd, samp, [data-math]';

/**
 * Turns each `@name` in the sanitized tree's text into a link to that member's profile, marked
 * `data-mention` for the hover card. Runs after DOMPurify: the anchor is built with DOM calls from
 * a name of mention characters only, so it adds no markup of the author's.
 */
function linkMentions(root: HTMLElement): void {
	const doc = root.ownerDocument;
	const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const texts: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const t = n as Text;
		if (t.data.includes('@') && !t.parentElement?.closest(NO_MENTIONS)) texts.push(t);
	}
	for (const t of texts) {
		const parts = mentionParts(t.data);
		if (!parts.some((p) => p.mention)) continue;
		t.replaceWith(
			...parts.map((p) => {
				if (!p.mention) return p.text;
				const a = doc.createElement('a');
				a.setAttribute('href', href(userUrl(p.mention) as `/${string}`));
				a.setAttribute('data-mention', p.mention);
				// isolated, so `@name` reads as one unit in a paragraph of the other direction
				a.setAttribute('dir', 'auto');
				a.textContent = p.text;
				return a;
			})
		);
	}
}

/** A piece of plain text: either text, or an `@name` mention (`mention` is the name). */
export interface TextPart {
	text: string;
	mention?: string;
}

/**
 * Splits plain text into text and `@name` mentions. With `only`, other names stay text (e.g. the
 * names extractMentions found outside code, for an excerpt).
 */
export function mentionParts(text: string, only?: ReadonlySet<string>): TextPart[] {
	const parts: TextPart[] = [];
	let last = 0;
	for (const m of text.matchAll(MENTION)) {
		if (only && !only.has(m[1])) continue;
		if (m.index > last) parts.push({ text: text.slice(last, m.index) });
		parts.push({ text: m[0], mention: m[1] });
		last = m.index + m[0].length;
	}
	if (last < text.length) parts.push({ text: text.slice(last) });
	// Adjacent text pieces (a skipped name) read as one.
	return parts.reduce<TextPart[]>((out, p) => {
		const prev = out.at(-1);
		if (prev && !prev.mention && !p.mention) prev.text += p.text;
		else out.push({ ...p });
		return out;
	}, []);
}

/**
 * Sets up every spoiler of the sanitized tree, `||…||` and an author's own `<span data-spoiler>`
 * alike: covered (no `data-revealed`), a button in the tab order named by the root layout's
 * "Spoiler, press to reveal" label (by id: the cached HTML holds no language). The data-spoiler
 * attribute counts on a span only. spoilers.ts reveals them.
 */
function prepareSpoilers(root: HTMLElement): void {
	for (const el of Array.from(root.querySelectorAll('[data-spoiler]'))) {
		if (el.tagName !== 'SPAN') {
			el.removeAttribute('data-spoiler');
			continue;
		}
		for (const a of Array.from(el.attributes))
			if (a.name.startsWith('aria-') || a.name === 'data-revealed') el.removeAttribute(a.name);
		el.setAttribute('data-spoiler', '');
		el.setAttribute('role', 'button');
		el.setAttribute('tabindex', '0');
		el.setAttribute('aria-labelledby', SPOILER_LABEL_ID);
	}
}

/**
 * Colours the fenced blocks in a known language (`pre > code[data-lang]`) with the lazy
 * highlighter, on the sanitized tree: their text in, `<span class="hljs-…">` out (hljs.ts).
 * False when such a block waits for the highlighter to load: the render is then not cached.
 */
function colourCode(root: HTMLElement): boolean {
	const blocks = Array.from(root.querySelectorAll('pre > code[data-lang]')).flatMap((code) => {
		const lang = codeLanguage(code.getAttribute('data-lang'));
		return lang ? [{ code, lang }] : [];
	});
	if (blocks.length === 0) return true;
	const hl = highlighter();
	if (hl === null) return false;
	if (hl !== 'unavailable') for (const b of blocks) hl.colour(b.code, b.lang);
	return true;
}

/**
 * The last RENDERED_MAX renders, by everything the output depends on: the markdown, the payload
 * scope (signed in or not) and dmart's URL (the page origin is fixed). A refetched reply page
 * hands over new objects with the same text; their posts then cost a lookup, not a render.
 * Coloured code is part of the cached HTML: a post whose code waits for the highlighter is
 * rendered plain and not cached, and its `$derived` renders it again, coloured, once the
 * highlighter has loaded (loader.svelte.ts). A shown post is never re-coloured, and a post with
 * code costs the highlighter once.
 */
const rendered = new Map<string, string>();
const RENDERED_MAX = 500;

function renderKey(md: string, at?: PostRef): string {
	let dmart = '';
	try {
		dmart = getConfig().dmartUrl;
	} catch {
		// config not loaded: dmart URLs are left as they are, which the key records as ''
	}
	// where the post is: its own files load from there (atPost)
	const place = at ? `${at.subpath}/${at.shortname}` : '';
	return `${hasToken() ? 'm' : 'p'}|${dmart}|${place}|${md}`;
}

/** A post's (or a bio's) Markdown as safe HTML; `at` is the post, so its own files load from where it is now. */
export function renderMarkdown(md: string, at?: PostRef): string {
	const key = renderKey(md ?? '', at);
	const hit = rendered.get(key);
	if (hit !== undefined) {
		rendered.delete(key); // most recently used goes last
		rendered.set(key, hit);
		return hit;
	}
	const { html, complete } = render(md, at);
	if (!complete) return html;
	rendered.set(key, html);
	if (rendered.size > RENDERED_MAX) rendered.delete(rendered.keys().next().value!);
	return html;
}

/** Signatures kept rendered, apart from the posts' (their own small map). */
const signatures = new Map<string, string>();
const SIGNATURES_MAX = 200;

/**
 * A member's signature: inline markdown only (marks, links, line breaks). No images, blocks,
 * mentions or spoilers; links follow the posts' rules (safe hrefs, nofollow, new tab).
 */
export function renderSignature(md: string): string {
	if (!(md ?? '').trim()) return '';
	const key = `sig|${renderKey(md)}`;
	const hit = signatures.get(key);
	if (hit !== undefined) {
		signatures.delete(key);
		signatures.set(key, hit);
		return hit;
	}
	ensureHook();
	const html = marked.parseInline(md, { gfm: true, breaks: true, async: false }) as string;
	const out = DOMPurify.sanitize(html, {
		ALLOWED_TAGS: ['a', 'strong', 'em', 'del', 'code', 'br'],
		ALLOWED_ATTR: ['href', 'target', 'rel'],
		// data-* and aria-* would pass the allow-list otherwise (data-mention, data-spoiler, labels)
		ALLOW_DATA_ATTR: false,
		ALLOW_ARIA_ATTR: false
	});
	signatures.set(key, out);
	if (signatures.size > SIGNATURES_MAX) signatures.delete(signatures.keys().next().value!);
	return out;
}

/**
 * The announcement bar's text: inline markdown, bold, italic and links only, on one line. Links
 * follow the posts' rules (safe hrefs, nofollow, new tab); no images, mentions or spoilers.
 */
export function renderAnnouncement(md: string): string {
	if (!(md ?? '').trim()) return '';
	ensureHook();
	const html = marked.parseInline(md, { gfm: true, breaks: false, async: false }) as string;
	return DOMPurify.sanitize(html, {
		ALLOWED_TAGS: ['a', 'strong', 'em'],
		ALLOWED_ATTR: ['href', 'target', 'rel'],
		ALLOW_DATA_ATTR: false,
		ALLOW_ARIA_ATTR: false
	});
}

/** Runs `fn` (a sanitize) with the sanitizer hook knowing which post it is rendering. */
function withPost<T>(at: PostRef | undefined, fn: () => T): T {
	renderingAt = at;
	try {
		return fn();
	} finally {
		renderingAt = undefined;
	}
}

function render(md: string, at?: PostRef): { html: string; complete: boolean } {
	ensureHook();
	const html = marked.parse(md ?? '', { gfm: true, breaks: true, async: false }) as string;
	const body = withPost(
		at,
		() =>
			DOMPurify.sanitize(html, {
				RETURN_DOM: true,
				USE_PROFILES: { html: true },
				ADD_ATTR: ['target'],
				FORBID_TAGS: [
					'style',
					'form',
					'input',
					'button',
					'textarea',
					'select',
					'iframe',
					'object',
					'embed',
					// an open, non-modal dialog is positioned and opaque: it covers the posts below
					'dialog'
				],
				// class/id would reach the app's own CSS (Tailwind ships fixed/inset-0/z-50/bg-*): a
				// post could overlay the whole page for every viewer. autoplay: media plays on click only.
				// name: `window.<name>` resolves to such an element (DOM clobbering of app globals).
				// data-mention: only linkMentions marks a mention (a raw anchor cannot pose as one).
				// data-video-*: only embedVideos makes a video card (embeds.ts); data-file-*: only
				// fileCards makes a file's placeholder (fileCards.ts).
				FORBID_ATTR: [
					'style',
					'background',
					'class',
					'id',
					'autoplay',
					'name',
					'data-mention',
					...EMBED_ATTRS,
					...FILE_CARD_ATTRS
				]
			}) as HTMLElement
	);
	// Third-party images are never fetched: show a deliberate link instead.
	for (const img of Array.from(body.querySelectorAll('img[data-blocked-src]'))) {
		const url = img.getAttribute('data-blocked-src') ?? '';
		const label = img.getAttribute('alt') || url;
		if (SAFE_HREF.test(url.trim()) || /^\/\//.test(url.trim())) {
			const a = img.ownerDocument.createElement('a');
			const href = url.trim().startsWith('//') ? 'https:' + url.trim() : url.trim();
			if (/^https?:/i.test(href)) {
				a.setAttribute('href', href);
				a.setAttribute('rel', 'nofollow noopener noreferrer');
				a.setAttribute('target', '_blank');
			}
			a.textContent = label;
			img.replaceWith(a);
		} else {
			img.replaceWith(img.ownerDocument.createTextNode(label));
		}
	}
	// a bare YouTube or Vimeo link alone on its line: a click-to-play card (embeds.ts)
	embedVideos(body);
	// a link to one of the forum's files, marked as one: a placeholder for its card (fileCards.ts)
	fileCards(body, isForumMedia);
	linkMentions(body);
	prepareSpoilers(body);
	const complete = colourCode(body);
	return { html: body.innerHTML, complete };
}

function stripCode(md: string): string {
	return withoutMath(md.replace(/(```|~~~)[\s\S]*?(\1|$)/g, ' ').replace(/`[^`\n]*`/g, ' '));
}

export function extractMentions(md: string): string[] {
	const out = new Set<string>();
	for (const m of stripCode(md ?? '').matchAll(MENTION)) out.add(m[1]);
	return [...out];
}

/**
 * A post as one line of plain text, cut at `max` characters (notifications, search results, list
 * previews). A spoiler's text never shows: each reads as SPOILER_MASK. A formula reads as its
 * source, a diagram as DIAGRAM_MASK.
 */
export function excerpt(md: string, max = 140): string {
	const html = marked.parse(md ?? '', { gfm: true, async: false }) as string;
	const doc = new DOMParser().parseFromString(DOMPurify.sanitize(html), 'text/html');
	for (const s of Array.from(doc.body.querySelectorAll('span[data-spoiler]')))
		s.replaceWith(SPOILER_MASK);
	// a formula reads as its source (its placeholder's text); a diagram as DIAGRAM_MASK
	for (const d of Array.from(doc.body.querySelectorAll('[data-diagram]')))
		d.replaceWith(` ${DIAGRAM_MASK} `);
	const text = (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
	if (text.length <= max) return text;
	return text.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}
