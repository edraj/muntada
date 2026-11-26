/**
 * Video embeds: a YouTube or Vimeo link that stands alone on its own line or paragraph of a post
 * becomes a 16:9 click-to-play card. Nothing loads from the provider until the reader clicks: the
 * card holds the provider's name, the link and a Play button, no thumbnail and no iframe. The
 * click builds the iframe (youtube-nocookie.com, or Vimeo's player with Do Not Track) from the
 * video's id alone, parsed again from the card's link by the strict parser below: never from a
 * URL or an attribute as found on the page.
 *
 * The cards are made by the post renderer (markdown.ts) after sanitizing, with DOM calls, and
 * their marker attributes are forbidden to authors there, so an author's own HTML can neither
 * make one nor embed anything (iframes stay forbidden). The one delegated listener is installed
 * by the root layout, beside the spoilers'.
 */

export type VideoProvider = 'youtube' | 'vimeo';

export interface VideoEmbed {
	provider: VideoProvider;
	/** YouTube: 11 characters of [A-Za-z0-9_-]; Vimeo: digits. */
	id: string;
	/** Where to start, in whole seconds (`t` / `start`), or null. */
	start: number | null;
	/** Vimeo's hash of an unlisted video (`vimeo.com/<id>/<hash>`, `?h=`), or null. */
	hash: string | null;
}

/** The providers' names, as their cards show them (brand names: never translated). */
export const PROVIDER_NAMES: Record<VideoProvider, string> = { youtube: 'YouTube', vimeo: 'Vimeo' };

/** The id of the root layout's hidden "Play video" label the Play buttons point at. */
export const VIDEO_PLAY_LABEL_ID = 'montada-video-play-label';
/** The id of the root layout's hidden "Video player" label the iframe's title is made of. */
export const VIDEO_TITLE_LABEL_ID = 'montada-video-title-label';

/** The marker attributes of a card (markdown.ts forbids them in an author's HTML). */
export const EMBED_ATTRS = [
	'data-video-embed',
	'data-video-frame',
	'data-video-play',
	'data-video-provider'
] as const;

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d{1,12}$/;
const VIMEO_HASH = /^[0-9a-f]{6,20}$/i;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const NOCOOKIE_HOSTS = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);
const VIMEO_HOSTS = new Set(['vimeo.com', 'www.vimeo.com']);
/** Longest start offset kept: a day. */
const MAX_START = 86_400;

/** `90`, `90s`, `1m30s`, `1h2m3s` as seconds; null when it is none of those (or 0). */
export function parseStart(v: string | null | undefined): number | null {
	if (!v) return null;
	const s = v.trim().toLowerCase();
	let n: number;
	if (/^\d+s?$/.test(s)) n = parseInt(s, 10);
	else {
		const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
		if (!m || (!m[1] && !m[2] && !m[3])) return null;
		n = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
	}
	return Number.isFinite(n) && n > 0 && n <= MAX_START ? n : null;
}

function youtube(id: string | undefined, start: number | null): VideoEmbed | null {
	return id && YOUTUBE_ID.test(id) ? { provider: 'youtube', id, start, hash: null } : null;
}

function vimeo(id: string | undefined, hash: string | null, start: number | null) {
	if (!id || !VIMEO_ID.test(id)) return null;
	const h = hash && VIMEO_HASH.test(hash) ? hash : null;
	return { provider: 'vimeo', id, start, hash: h } satisfies VideoEmbed;
}

/**
 * The video a link points at, or null: YouTube's `watch?v=`, `youtu.be/`, `shorts/`, `embed/`
 * and `live/` links (youtube-nocookie's too) and Vimeo's `vimeo.com/<id>` (with an unlisted
 * video's hash, or a channel's path) and `player.vimeo.com/video/<id>`, over http or https, with
 * no user or port. Anything else (another host, a playlist, a malformed id) is null.
 */
export function parseVideoUrl(raw: string): VideoEmbed | null {
	let u: URL;
	try {
		u = new URL(raw.trim());
	} catch {
		return null;
	}
	if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || u.port)
		return null;
	const host = u.hostname.toLowerCase();
	const parts = u.pathname.split('/').filter(Boolean);
	const q = u.searchParams;
	const start = parseStart(q.get('t') ?? q.get('start'));
	if (YOUTUBE_HOSTS.has(host)) {
		if (parts.length === 1 && parts[0] === 'watch') return youtube(q.get('v') ?? undefined, start);
		if (parts.length === 2 && ['shorts', 'embed', 'live'].includes(parts[0]))
			return youtube(parts[1], start);
		return null;
	}
	if (host === 'youtu.be') return parts.length === 1 ? youtube(parts[0], start) : null;
	if (NOCOOKIE_HOSTS.has(host))
		return parts.length === 2 && parts[0] === 'embed' ? youtube(parts[1], start) : null;
	const vimeoStart = parseStart(/^#t=(.+)$/.exec(u.hash)?.[1]);
	if (VIMEO_HOSTS.has(host)) {
		if (parts.length === 1) return vimeo(parts[0], null, vimeoStart);
		if (parts.length === 2 && VIMEO_HASH.test(parts[1]))
			return vimeo(parts[0], parts[1], vimeoStart);
		if (parts.length === 3 && parts[0] === 'channels') return vimeo(parts[2], null, vimeoStart);
		return null;
	}
	if (host === 'player.vimeo.com')
		return parts.length === 2 && parts[0] === 'video'
			? vimeo(parts[1], q.get('h'), vimeoStart)
			: null;
	return null;
}

/** The player's address for `v`, built from constants and the parsed id alone; it autoplays (the reader clicked Play). */
export function embedSrc(v: VideoEmbed): string {
	if (v.provider === 'youtube') {
		const start = v.start ? `&start=${v.start}` : '';
		return `https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&rel=0${start}`;
	}
	const hash = v.hash ? `&h=${v.hash}` : '';
	const start = v.start ? `#t=${v.start}s` : '';
	return `https://player.vimeo.com/video/${v.id}?dnt=1&autoplay=1${hash}${start}`;
}

/** What the iframe may do: play, go full screen, picture in picture; nothing else. */
export const PLAYER_ALLOW = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
/** The sandbox the player runs in (its own scripts and origin, its "watch on" links in a tab). */
export const PLAYER_SANDBOX =
	'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox';

/**
 * The video a link alone on its line stands for: an `<a>` whose text is its own address (a bare
 * link as typed, not a link with words of the author's), pointing at a video. Null otherwise.
 */
export function bareVideoLink(a: Element): VideoEmbed | null {
	const href = a.getAttribute('href');
	if (!href) return null;
	const v = parseVideoUrl(href);
	if (!v) return null;
	const text = (a.textContent ?? '').trim();
	const typed = parseVideoUrl(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
	return typed && typed.provider === v.provider && typed.id === v.id ? v : null;
}

const SVG = 'http://www.w3.org/2000/svg';

/** A card for `v`, linking to `url` (built with DOM calls: nothing of the author's markup in it). */
function card(doc: Document, v: VideoEmbed, url: string): HTMLElement {
	const box = doc.createElement('div');
	box.setAttribute('data-video-embed', v.provider);
	const frame = doc.createElement('div');
	frame.setAttribute('data-video-frame', '');
	const name = doc.createElement('span');
	name.setAttribute('data-video-provider', '');
	name.textContent = PROVIDER_NAMES[v.provider];
	const play = doc.createElement('button');
	play.setAttribute('type', 'button');
	play.setAttribute('data-video-play', '');
	play.setAttribute('aria-labelledby', VIDEO_PLAY_LABEL_ID);
	const icon = doc.createElementNS(SVG, 'svg');
	icon.setAttribute('viewBox', '0 0 24 24');
	icon.setAttribute('aria-hidden', 'true');
	icon.setAttribute('focusable', 'false');
	const path = doc.createElementNS(SVG, 'path');
	path.setAttribute('d', 'M8 5.5v13l11-6.5z');
	path.setAttribute('fill', 'currentColor');
	icon.append(path);
	play.append(icon);
	frame.append(name, play);
	const link = doc.createElement('a');
	link.setAttribute('href', url);
	link.setAttribute('rel', 'nofollow noopener noreferrer');
	link.setAttribute('target', '_blank');
	link.setAttribute('dir', 'ltr');
	link.textContent = url;
	box.append(frame, link);
	return box;
}

/** Whether a node is whitespace only (a line's padding). */
const blank = (n: Node) => n.nodeType === 3 && !(n.textContent ?? '').trim();

/** The video of a line: its only non-blank node is a bare video link. */
function lineVideo(line: Node[]): { v: VideoEmbed; url: string } | null {
	const filled = line.filter((n) => !blank(n));
	if (filled.length !== 1 || filled[0].nodeName !== 'A') return null;
	const a = filled[0] as Element;
	const v = bareVideoLink(a);
	return v ? { v, url: a.getAttribute('href') ?? '' } : null;
}

/** Elements under which a link is never made a card (quotes, lists, tables, spoilers). */
const NO_EMBEDS = 'blockquote, li, td, th, [data-spoiler]';

/**
 * Turns every bare video link alone on its line (between line breaks) or in its paragraph into
 * a card, on the sanitized tree: a paragraph with one is split around it. Links in a sentence,
 * in a quote, a list or a table stay links.
 */
export function embedVideos(root: HTMLElement): void {
	const doc = root.ownerDocument;
	for (const p of Array.from(root.querySelectorAll('p'))) {
		if (p.parentElement?.closest(NO_EMBEDS) || !p.querySelector('a[href]')) continue;
		const lines: Node[][] = [[]];
		for (const n of Array.from(p.childNodes)) {
			if (n.nodeName === 'BR') lines.push([]);
			else lines[lines.length - 1].push(n);
		}
		const videos = lines.map(lineVideo);
		if (!videos.some(Boolean)) continue;
		const out: Node[] = [];
		let para: HTMLElement | null = null;
		lines.forEach((line, i) => {
			const found = videos[i];
			if (found) {
				para = null;
				out.push(card(doc, found.v, found.url));
				return;
			}
			if (line.every(blank)) return;
			if (para) para.append(doc.createElement('br'));
			else {
				para = doc.createElement('p');
				out.push(para);
			}
			para.append(...line);
		});
		p.replaceWith(...out);
	}
}

/**
 * Plays a card: replaces its frame's content with the player for the video its link names, as
 * parsed again here. A card whose link is not a video (or a Play button outside a card) does
 * nothing. The player gets the focus.
 */
export function playVideo(button: Element): HTMLIFrameElement | null {
	const box = button.closest('[data-video-embed]');
	const frame = button.closest('[data-video-frame]');
	const link = box?.querySelector(':scope > a[href]');
	if (!box || !frame || !link || frame.parentElement !== box) return null;
	const v = parseVideoUrl(link.getAttribute('href') ?? '');
	if (!v) return null;
	const doc = box.ownerDocument;
	const f = doc.createElement('iframe');
	f.setAttribute('src', embedSrc(v));
	f.setAttribute('allow', PLAYER_ALLOW);
	f.setAttribute('sandbox', PLAYER_SANDBOX);
	f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
	f.setAttribute('allowfullscreen', '');
	const label = doc.getElementById(VIDEO_TITLE_LABEL_ID)?.textContent?.trim();
	f.setAttribute(
		'title',
		label ? `${PROVIDER_NAMES[v.provider]}: ${label}` : PROVIDER_NAMES[v.provider]
	);
	frame.replaceChildren(f);
	frame.setAttribute('data-playing', '');
	f.focus();
	return f;
}

/** One listener for every card on the page (they live inside `{@html}`). Returns the cleanup. */
export function installVideoEmbeds(doc: Document): () => void {
	const click = (e: MouseEvent) => {
		const t = e.target as Element | null;
		const button = t?.closest?.('button[data-video-play]');
		if (!button) return;
		e.preventDefault();
		playVideo(button);
	};
	doc.addEventListener('click', click);
	return () => doc.removeEventListener('click', click);
}
