// Link previews (round 3, feature 14), montada_api's `GET /montada_api/preview?url=<address>`.
// While a member writes, the composer asks for the card of each link alone on its line: the
// page's site name, title, description and picture. This route fetches the page from here
// (netguard.mjs: public addresses only, ports 80/443, ≤ 3 redirects each checked again, 5 s in
// all, ≤ 1 MB of HTML), reads its meta tags as text (linkmeta.mjs), and fetches the picture too,
// within the same 5 s (≤ 2 MB; PNG, JPEG, WebP or GIF by its bytes). The answer carries the
// picture's bytes (base64): the composer uploads them as the post's own attachment, so readers
// never load anything from the other site.
//
// - Members only (dmart answers a plugin route to a signed-in account only), and only while the
//   forum has them: "Update forum" wrote /settings/previews_ready and the admin left
//   `features.link_previews` on.
// - Every failure looks the same to the member ("no preview"): which address was refused, timed
//   out or answered what is said in dmart's log only, so the route is no network scanner.
// - 30 fetches a minute per member, one at a time, counted across montada_api's workers
//   (files under the plugin folder's rate/, made with O_EXCL); a cached answer is free.
// - Answers (also failures, for less time) are kept in memory, per worker, an hour.
import { closeSync, mkdirSync, openSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { isShortname } from './forum.mjs';
import { PICTURE_TYPES, URL_MAX, decodePage, pageMeta, pictureType } from './linkmeta.mjs';
import { FetchRefused, safeFetch } from './netguard.mjs';

/** The marker "Update forum" writes once posts can store previews. */
export const PREVIEWS_READY = 'previews_ready';
/** Fetches a member may start in a minute. */
export const PER_MINUTE = 30;
/** All of one preview (page, redirects, picture) takes at most this long. */
export const TIMEOUT_MS = 5_000;
export const HTML_MAX = 1024 * 1024;
export const PICTURE_MAX = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 3;
/** How long an answer is kept; a failure, less. */
export const KEEP_MS = 60 * 60_000;
export const KEEP_FAILED_MS = 10 * 60_000;
/** The cache's bounds (per worker). */
export const CACHE_ENTRIES = 500;
export const CACHE_BYTES = 48 * 1024 * 1024;
/** A busy mark older than this is from a worker that died mid-fetch. */
const STALE_BUSY_MS = 15_000;

/** The User-Agent of the fetches: a plain name, no browser's. */
export const USER_AGENT = 'MontadaLinkPreview/1.0';

const PAGE_TYPES = Object.freeze(['text/html', 'application/xhtml+xml']);

/**
 * @typedef {object} Preview what the route answers
 * @property {string} url the address asked about
 * @property {string} site
 * @property {string} title
 * @property {string} description
 * @property {{ type: string, data: string } | null} image the picture's type and bytes (base64)
 */

const failed = (/** @type {number} */ code, /** @type {string} */ message) => ({
	status: 'failed',
	error: { type: 'request', code, message }
});
/** The one answer for every fetch that gave nothing (see the header). */
export const NO_PREVIEW = Object.freeze(failed(404, 'no preview for this link'));
export const PREVIEWS_OFF = Object.freeze(failed(403, 'link previews are off'));
export const TOO_MANY = Object.freeze(failed(429, 'too many previews: try again in a minute'));
/** Another fetch of the member's runs (another box or tab): ask again in a moment. */
export const BUSY = Object.freeze(failed(409, 'a preview of yours is still being made'));

/**
 * The address to preview from the route's query: an absolute http(s) URL of at most URL_MAX
 * characters, its fragment dropped (the page is the same); null otherwise.
 * @param {unknown} raw
 */
export function previewTarget(raw) {
	if (typeof raw !== 'string' || !raw.trim() || raw.length > URL_MAX) return null;
	let u;
	try {
		u = new URL(raw.trim());
	} catch {
		return null;
	}
	if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
	if (u.username || u.password) return null;
	u.hash = '';
	return u.href;
}

/** @typedef {{ at: number, ok: boolean, preview: Preview | null, bytes: number }} Kept */

/** Answers kept by address (insertion order: the oldest first). */
const cache = /** @type {Map<string, Kept>} */ (new Map());
let cacheBytes = 0;

/** A kept answer for `key`, or undefined (an old one is dropped). */
function kept(/** @type {string} */ key, /** @type {number} */ now) {
	const hit = cache.get(key);
	if (!hit) return undefined;
	if (now - hit.at > (hit.ok ? KEEP_MS : KEEP_FAILED_MS)) {
		cache.delete(key);
		cacheBytes -= hit.bytes;
		return undefined;
	}
	return hit;
}

/** Keeps an answer, dropping the oldest past CACHE_ENTRIES or CACHE_BYTES. */
function keep(/** @type {string} */ key, /** @type {Kept} */ value) {
	const old = cache.get(key);
	if (old) {
		cache.delete(key);
		cacheBytes -= old.bytes;
	}
	if (value.bytes > CACHE_BYTES) return;
	cache.set(key, value);
	cacheBytes += value.bytes;
	for (const [k, v] of cache) {
		if (cache.size <= CACHE_ENTRIES && cacheBytes <= CACHE_BYTES) break;
		cache.delete(k);
		cacheBytes -= v.bytes;
	}
}

/** In-memory counts, when the plugin folder can't be written (each worker counts its own). */
const memoryCounts = /** @type {Map<string, number>} */ (new Map());
let sweptMinute = -1;

/**
 * Takes one of `member`'s fetches for this minute: true when they had one left. Counted in files
 * under `<dir>/rate` (`<minute>.<member>.<n>`, made with O_EXCL), so every worker sees the same
 * count; older minutes are swept as a new one starts.
 * @param {string} dir @param {string} member @param {number} now @param {number} [limit]
 */
export function takeSlot(dir, member, now, limit = PER_MINUTE) {
	const minute = Math.floor(now / 60_000);
	const root = join(dir, 'rate');
	try {
		mkdirSync(root, { recursive: true });
		if (minute !== sweptMinute) {
			sweptMinute = minute;
			for (const f of readdirSync(root)) {
				const m = /^(\d+)\./.exec(f);
				if (m && Number(m[1]) < minute) {
					try {
						unlinkSync(join(root, f));
					} catch {
						// another worker swept it
					}
				}
			}
		}
		for (let n = 0; n < limit; n++) {
			try {
				closeSync(openSync(join(root, `${minute}.${member}.${n}`), 'wx'));
				return true;
			} catch (e) {
				if (/** @type {any} */ (e)?.code !== 'EEXIST') throw e;
			}
		}
		return false;
	} catch (e) {
		if (/** @type {any} */ (e)?.code === 'EEXIST') return false;
		const key = `${minute}.${member}`;
		const n = memoryCounts.get(key) ?? 0;
		if (memoryCounts.size > 10_000) memoryCounts.clear();
		memoryCounts.set(key, n + 1);
		return n < limit;
	}
}

/**
 * Marks `member` busy (one fetch at a time, across workers): a release function, or null when
 * another of their fetches runs. A mark left by a worker that died goes after STALE_BUSY_MS.
 * @param {string} dir @param {string} member @param {number} now
 * @returns {(() => void) | null}
 */
export function markBusy(dir, member, now) {
	const file = join(dir, 'rate', `busy.${member}`);
	for (let tries = 0; tries < 2; tries++) {
		try {
			mkdirSync(join(dir, 'rate'), { recursive: true });
			closeSync(openSync(file, 'wx'));
			return () => {
				try {
					unlinkSync(file);
				} catch {
					// gone already
				}
			};
		} catch (e) {
			if (/** @type {any} */ (e)?.code !== 'EEXIST') return () => {}; // can't mark: let it run
			try {
				if (now - statSync(file).mtimeMs < STALE_BUSY_MS) return null;
				unlinkSync(file);
			} catch {
				// released meanwhile: try again
			}
		}
	}
	return null;
}

/**
 * Fetches `url` and makes its preview (see the header); rejects with FetchRefused when there is
 * none.
 * @param {string} url
 * @param {{ allowHosts?: readonly string[], now?: () => number,
 *   resolve?: import('./netguard.mjs').FetchRules['resolve'] }} [o]
 * @returns {Promise<Preview>}
 */
export async function makePreview(url, o = {}) {
	const now = o.now ?? Date.now;
	const deadline = now() + TIMEOUT_MS;
	const common = {
		deadline,
		maxRedirects: MAX_REDIRECTS,
		userAgent: USER_AGENT,
		allowHosts: o.allowHosts ?? [],
		now,
		...(o.resolve ? { resolve: o.resolve } : {})
	};
	const page = await safeFetch(url, {
		...common,
		maxBytes: HTML_MAX,
		truncate: true,
		types: PAGE_TYPES,
		accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1'
	});
	const meta = pageMeta(decodePage(page.body, page.charset), page.url);
	if (!meta.title && !meta.description)
		throw new FetchRefused(`${page.url} says nothing of itself`);
	/** @type {Preview['image']} */
	let image = null;
	if (meta.image) {
		try {
			const pic = await safeFetch(meta.image, {
				...common,
				maxBytes: PICTURE_MAX,
				truncate: false,
				// the bytes decide; a server's type is only a first filter
				types: [...PICTURE_TYPES, 'image/jpg', 'image/pjpeg', 'application/octet-stream'],
				accept: 'image/webp,image/png,image/jpeg,image/gif;q=0.9'
			});
			const type = pictureType(pic.body);
			if (type) image = { type, data: pic.body.toString('base64') };
		} catch {
			// a preview without its picture
		}
	}
	// pageMeta's values are plain text already, cut to their lengths (never decoded twice)
	return { url, site: meta.site, title: meta.title, description: meta.description, image };
}

/**
 * The route: `GET /montada_api/preview?url=<address>` (see the header).
 * @param {any} r the request envelope
 * @param {import('./context.mjs').Ctx} ctx
 */
export async function previewRoute(r, ctx) {
	const member = r?.user;
	if (typeof member !== 'string' || !isShortname(member))
		return failed(401, 'sign in to see link previews');
	const url = previewTarget(r?.query?.url);
	if (!url) return failed(400, 'url: an http(s) address');
	const settings = await ctx.settings();
	if (settings?.features?.link_previews === false || !(await ctx.marker(PREVIEWS_READY)))
		return PREVIEWS_OFF;
	const now = ctx.now();
	const hit = kept(url, now);
	if (hit) return hit.ok ? { status: 'success', attributes: hit.preview } : NO_PREVIEW;
	if (!takeSlot(ctx.dir, member, now)) return TOO_MANY;
	const release = markBusy(ctx.dir, member, now);
	if (!release) return BUSY;
	try {
		const allowHosts = Array.isArray(ctx.conf.preview_hosts) ? ctx.conf.preview_hosts : [];
		const preview = await makePreview(url, { allowHosts, now: ctx.now });
		keep(url, {
			at: ctx.now(),
			ok: true,
			preview,
			bytes: 1024 + (preview.image?.data.length ?? 0)
		});
		return { status: 'success', attributes: preview };
	} catch (e) {
		ctx.log(`no preview of ${url}: ${e instanceof Error ? e.message : String(e)}`);
		keep(url, { at: ctx.now(), ok: false, preview: null, bytes: 256 });
		return NO_PREVIEW;
	} finally {
		release();
	}
}

/** Test seam: forgets kept answers and counts. */
export function resetForTests() {
	cache.clear();
	cacheBytes = 0;
	memoryCounts.clear();
	sweptMinute = -1;
}
