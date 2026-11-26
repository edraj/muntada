/*
 * Link previews (round 3, feature 14), the stored side. A link alone on its line of a post gets a
 * card: the site's name, the page's title and description, and its picture. The composer asks
 * Montada's montada_api plugin for them while the member writes (forum/previews.ts), and the post
 * keeps them in its body, `previews`, with the picture uploaded as the post's own attachment:
 * readers, visitors included, load nothing from the other site.
 *
 * What is stored is written by the author's browser and can be written by hand through dmart's
 * API, so it is read as untrusted: text only (never HTML), a picture only as the name of one of
 * the post's own attachments (never an address), and a card only for a link that is still alone
 * on a line of the post's current text.
 */
import { parseVideoUrl } from '$lib/embeds';

/** Previews a post keeps, at most. */
export const PREVIEWS_MAX = 3;
/** The longest title, description and site name shown (characters). */
export const PREVIEW_TITLE_MAX = 200;
export const PREVIEW_DESCRIPTION_MAX = 300;
export const PREVIEW_SITE_MAX = 100;
/** The longest link previewed. */
export const PREVIEW_URL_MAX = 2048;

/**
 * A preview's picture: the file of one of the post's media attachments, `<shortname>.<ext>`
 * (dmart's stored name), a raster type only.
 */
export const PREVIEW_IMAGE_FILE = /^[A-Za-z0-9_-]{1,64}\.(?:png|jpg|gif|webp)$/;

export interface LinkPreview {
	/** The link as written in the post (the line it stands on). */
	url: string;
	site: string;
	title: string;
	description: string;
	/** The picture, as the post's own attachment file (`<shortname>.<ext>`), or null. */
	image: string | null;
}

/** Bidi embeddings, overrides and isolates, and control characters: never shown. */
// eslint-disable-next-line no-control-regex
const UNWANTED = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** `v` as one line of text, at most `max` characters ('' for anything not a string). */
export function previewText(v: unknown, max: number): string {
	if (typeof v !== 'string') return '';
	const chars = [...v.replace(UNWANTED, ' ').replace(/\s+/g, ' ').trim()];
	return chars.length <= max
		? chars.join('')
		: chars
				.slice(0, max - 1)
				.join('')
				.trimEnd() + '…';
}

/** An absolute http(s) address of at most PREVIEW_URL_MAX characters, without user or password. */
export function previewableUrl(raw: string): boolean {
	if (raw.length > PREVIEW_URL_MAX) return false;
	try {
		const u = new URL(raw);
		return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
	} catch {
		return false;
	}
}

/** GFM leaves trailing punctuation out of an autolink; a closing parenthesis only when unbalanced. */
function bareUrlEnd(url: string): boolean {
	if (/[.,:;!?'"*_~\]]$/.test(url)) return false;
	if (url.endsWith(')')) return (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0);
	return true;
}

/**
 * The links that stand alone on a line of `md`, as typed (a bare address or `<address>`), in
 * order, each once, PREVIEWS_MAX at most: not in a code block, a quote or a list, and not a
 * YouTube or Vimeo link (those become video cards).
 */
export function previewLinks(md: string): string[] {
	const out: string[] = [];
	let fence: string | null = null;
	for (const line of (md ?? '').split(/\r?\n/)) {
		const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
		if (fence !== null) {
			if (open && open[1][0] === fence[0] && open[1].length >= fence.length) fence = null;
			continue;
		}
		if (open) {
			fence = open[1];
			continue;
		}
		if (/^( {4}|\t)/.test(line)) continue; // indented code
		const m = /^ {0,3}<?(https?:\/\/[^\s<>]+?)>?\s*$/i.exec(line);
		if (!m) continue;
		const url = m[1];
		const angled = /^ {0,3}</.test(line);
		if (angled !== /> *$/.test(line.trimEnd())) continue;
		if (!angled && !bareUrlEnd(url)) continue;
		if (!previewableUrl(url) || parseVideoUrl(url) || out.includes(url)) continue;
		out.push(url);
		if (out.length >= PREVIEWS_MAX) break;
	}
	return out;
}

/** A stored `previews` value as LinkPreview[]: what doesn't fit is left out, never thrown. */
export function toPreviews(raw: unknown): LinkPreview[] {
	if (!Array.isArray(raw)) return [];
	const out: LinkPreview[] = [];
	for (const p of raw) {
		if (!p || typeof p !== 'object') continue;
		const v = p as Record<string, unknown>;
		const url = typeof v.url === 'string' ? v.url.trim() : '';
		if (!previewableUrl(url) || out.some((o) => o.url === url)) continue;
		const title = previewText(v.title, PREVIEW_TITLE_MAX);
		const description = previewText(v.description, PREVIEW_DESCRIPTION_MAX);
		if (!title && !description) continue;
		out.push({
			url,
			site: previewText(v.site, PREVIEW_SITE_MAX),
			title,
			description,
			image: typeof v.image === 'string' && PREVIEW_IMAGE_FILE.test(v.image) ? v.image : null
		});
		if (out.length >= PREVIEWS_MAX) break;
	}
	return out;
}

/** The stored previews a post shows: those whose link still stands alone on a line of `md`. */
export function shownPreviews(md: string, stored: readonly LinkPreview[]): LinkPreview[] {
	if (!stored.length) return [];
	const links = previewLinks(md);
	return links.map((url) => stored.find((p) => p.url === url)).filter((p): p is LinkPreview => !!p);
}

/** A preview as the post stores it: empty texts left out (dmart drops them on the way back). */
export function storedPreview(p: LinkPreview): Record<string, string | null> {
	return {
		url: p.url,
		...(p.site ? { site: p.site } : {}),
		...(p.title ? { title: p.title } : {}),
		...(p.description ? { description: p.description } : {}),
		image: p.image
	};
}

/** The first montada_api version with the preview route. */
export const PREVIEW_API_VERSION = [1, 2, 0] as const;

/**
 * Whether montada_api makes link previews for `space`, as its status says (it lists itself):
 * installed for this space, on, and of a version with the route.
 */
export function previewRouteRunning(
	s: { space: string; plugins: Record<string, { active: boolean; version: string | null }> } | null,
	space: string
): boolean {
	if (!s || s.space !== space) return false;
	const api = s.plugins.montada_api;
	if (!api?.active || typeof api.version !== 'string') return false;
	const v = /^(\d+)\.(\d+)\.(\d+)/.exec(api.version)?.slice(1).map(Number);
	if (!v) return false;
	for (let i = 0; i < 3; i++)
		if (v[i] !== PREVIEW_API_VERSION[i]) return v[i] > PREVIEW_API_VERSION[i];
	return true;
}

/** The site's own domain, as a card shows it beside the site's name. */
export function previewHost(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return '';
	}
}
