// montada_seo: an after-hook on `/c` and `/settings` of the forum space.
// Keeps `montada-serve` caches fresh (via POST /_seo/invalidate) and notifies search engines
// via IndexNow (Bing, Yandex, DuckDuckGo, Seznam, Naver) whenever public forum content changes.
//
// Privacy & safety invariants:
// - Strictly public tiers only (`pub`, `pubreply`, `pubstaff`). Private tiers (`mem`, `memreply`,
//   `memstaff`, `staff`, `priv`), `/pending` approval queue items, `/scheduled` drafts, and
//   forums with `require_login_to_read: true` or `seo.allow_indexing: false` are NEVER pinged.
// - Never sends post text externally — IndexNow payloads contain ONLY public URLs.
// - Changing `/settings/forum` (e.g. `replies_per_page`) triggers full cache invalidation
//   (`{ all: true }`) on `montada-serve` and sends NO bulk IndexNow pings.
// - Leading + trailing debounced IndexNow batching (at most 1 batch per FLUSH_MS = 30 s, up to
//   BATCH_MAX = 100 URLs per POST), strictly fail-open (always answers `{ status: 'ok' }`).
import { randomUUID } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PUBLIC_TIERS, isShortname, isThreadSchema, notifierAccount, postPlace } from './forum.mjs';

export const VERSION = '1.0.0';
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
export const FLUSH_MS = 30_000;
export const BATCH_MAX = 100;
export const PENDING_CAP = 10_000;
const HTTP_TIMEOUT_MS = 4_000;
const INDEXNOW_KEY_RE = /^[A-Za-z0-9-]{8,128}$/;
const OK = Object.freeze({ status: 'ok' });

/**
 * Normalizes a bare http(s) origin (mirrors scripts/seo/head.mjs normalizeOrigin).
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeOrigin(raw) {
	if (typeof raw !== 'string') return null;
	const s = raw.trim().replace(/\/+$/, '');
	if (!s || s.length > 256) return null;
	try {
		const u = new URL(s);
		if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return null;
		if ((u.pathname && u.pathname !== '/') || u.search || u.hash || u.username || u.password)
			return null;
		return u.origin;
	} catch {
		return null;
	}
}

/** A time as dmart writes its own dates: local, without a zone. */
function dmartDate(/** @type {number} */ ms) {
	const d = new Date(ms);
	const p = (/** @type {number} */ n, w = 2) => String(n).padStart(w, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(
		d.getMinutes()
	)}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/**
 * Classifies a dmart content hook event into an SEO action, enforcing strict public-tier gating.
 * Returns null for private tiers, pending/scheduled/drafts, non-content, or unknown actions.
 * @param {any} e
 * @param {string} space
 * @returns {
 *   | { kind: 'settings' }
 *   | { kind: 'pages', pingPaths: string[], invalidatePaths: string[] }
 *   | { kind: 'post', pingPaths: string[], invalidatePaths: string[] }
 *   | null
 * }
 */
export function classifyEvent(e, space) {
	if (!e || e.space_name !== space || e.resource_type !== 'content') return null;
	const action = String(e.action_type ?? '');
	if (!['create', 'update', 'move', 'delete'].includes(action)) return null;
	const sub = String(e.subpath ?? '').replace(/^\/+|\/+$/g, '');

	if (sub === 'settings') {
		if (e.shortname === 'forum') return { kind: 'settings' };
		if (e.shortname === 'pages') {
			return {
				kind: 'pages',
				pingPaths: ['/rules', '/about'],
				invalidatePaths: ['/rules', '/about']
			};
		}
		return null;
	}

	const dst = postPlace(e.subpath);
	const src = action === 'move' ? postPlace(e.attributes?.src_subpath) : null;
	const dstPublic = dst !== null && PUBLIC_TIERS.includes(dst.tier);
	const srcPublic = src !== null && PUBLIC_TIERS.includes(src.tier);
	if (!dstPublic && !srcPublic) return null;

	const schema = String(e.schema_shortname ?? '');
	const pingSet = new Set();
	const invSet = new Set();

	/** @param {{ tier: string, category: string, thread: string | null }} place */
	const addPlace = (place) => {
		if (place.thread === null) {
			if (!isShortname(e.shortname)) return;
			if (schema && !isThreadSchema(schema)) return;
			const tPath = `/t/${place.category}/${e.shortname}`;
			pingSet.add(tPath);
			invSet.add(tPath);
			invSet.add(`/c/${place.category}`);
		} else {
			if (!isShortname(place.thread)) return;
			if (schema && schema !== 'reply') return;
			const tPath = `/t/${place.category}/${place.thread}`;
			pingSet.add(tPath);
			invSet.add(tPath);
			invSet.add(`/c/${place.category}`);
		}
	};

	if (dstPublic && dst) addPlace(dst);
	if (srcPublic && src) addPlace(src);
	if (!invSet.size) return null;

	return {
		kind: 'post',
		pingPaths: [...pingSet],
		invalidatePaths: [...invSet]
	};
}

/**
 * Extracts active IndexNow configuration from stored settings + plugin conf, or null when disabled
 * or the forum is not public/indexable.
 * @param {any} settings
 * @param {any} conf
 */
export function activeIndexNow(settings, conf) {
	if (!settings || typeof settings !== 'object') return null;
	if (settings.access?.require_login_to_read === true) return null;
	if (settings.seo?.allow_indexing === false) return null;
	const idx = settings.seo?.indexnow;
	if (!idx || idx.enabled !== true) return null;
	const key = typeof idx.key === 'string' ? idx.key.trim() : '';
	if (!INDEXNOW_KEY_RE.test(key)) return null;
	const origin = normalizeOrigin(settings.seo?.public_url) ?? normalizeOrigin(conf?.origin);
	if (!origin) return null;
	const host = new URL(origin).host;
	return { origin, host, key, keyLocation: `${origin}/${key}.txt` };
}

/**
 * Writes `state.json` atomically into the plugin's folder so `montada_api/status` sees the last
 * run timestamp & status. Fails silently when the folder isn't writable (e.g. unit tests).
 * @param {string | undefined} dir
 * @param {{ at: string, ok: boolean, count: number, error: string | null }} info
 */
function writeState(dir, info) {
	if (!dir) return;
	try {
		const tmp = join(dir, `.state-${process.pid}-${Date.now()}.tmp`);
		writeFileSync(
			tmp,
			JSON.stringify(
				{
					at: info.at,
					ok: info.ok,
					ready: true,
					last_count: info.count,
					last_error: info.error
				},
				null,
				'\t'
			) + '\n',
			{ mode: 0o644 }
		);
		renameSync(tmp, join(dir, 'state.json'));
	} catch {
		// ignore in read-only or mock-dir environments
	}
}

/**
 * Stamps `/settings/seo_status` inside an active exchange via `save_entry`.
 * @param {import('./context.mjs').Ctx} ctx
 * @param {{ last_ping_at: string, last_count: number, last_ok: boolean, last_error: string | null }} status
 */
async function stampSeoStatus(ctx, status) {
	try {
		const now = ctx.now();
		const cur = await ctx.loadEntry('/settings', 'seo_status');
		const payload = {
			content_type: 'json',
			schema_shortname: 'seo_status',
			body: status
		};
		const entry = cur
			? { ...cur, updated_at: dmartDate(now), payload: { ...(cur.payload ?? {}), ...payload } }
			: {
					uuid: randomUUID(),
					space_name: ctx.space,
					subpath: '/settings',
					shortname: 'seo_status',
					resource_type: 'content',
					is_active: true,
					owner_shortname: ctx.conf.bot || notifierAccount(ctx.space),
					tags: [],
					created_at: dmartDate(now),
					updated_at: dmartDate(now),
					payload
				};
		const r = await ctx.callback('save_entry', { entry });
		if (r && r.code !== undefined && r.code !== 0) {
			ctx.log(`stamping seo_status failed: ${JSON.stringify(r)}`);
		}
	} catch (e) {
		ctx.log(`stamping seo_status failed: ${String(e)}`);
	}
}

/**
 * Sends a cache invalidation POST to `montada-serve` (`/_seo/invalidate`) when configured.
 * Strictly fail-open (logs and swallows failures).
 * @param {import('./context.mjs').Ctx} ctx
 * @param {{ paths?: string[], all?: boolean }} body
 */
async function sendInvalidate(ctx, body) {
	const conf = /** @type {any} */ (ctx.conf);
	const url = (conf?.seo_invalidate_url || process.env.SEO_INVALIDATE_URL || '').trim();
	if (!url) return false;
	const secret = (conf?.seo_invalidate_secret || process.env.SEO_INVALIDATE_SECRET || '').trim();
	try {
		const res = await ctx.fetch(url, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				...(secret ? { 'x-seo-secret': secret } : {})
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
		});
		if (!res.ok) ctx.log(`seo invalidate HTTP ${res.status}`);
		return res.ok;
	} catch (e) {
		ctx.log(`seo invalidate failed: ${String(e)}`);
		return false;
	}
}

/** Module-level debounced IndexNow queue state (one plugin process per forum space). */
/** @type {Set<string>} */
const pendingUrls = new Set();
/** @type {ReturnType<typeof setTimeout> | null} */
let flushTimer = null;
let lastFlushAt = -Infinity;
/** @type {{ origin: string, host: string, key: string, keyLocation: string } | null} */
let lastIndexNowCfg = null;
/** @type {import('./context.mjs').Ctx | null} */
let lastCtx = null;
/** @type {{ last_ping_at: string, last_count: number, last_ok: boolean, last_error: string | null } | null} */
let pendingStatusStamp = null;

/**
 * Flushes up to `BATCH_MAX` queued public URLs to IndexNow, writes `state.json`, and (when
 * `inExchange` is true) stamps `/settings/seo_status` immediately; otherwise saves the stamp for
 * the next exchange.
 * @param {import('./context.mjs').Ctx} ctx
 * @param {{ origin: string, host: string, key: string, keyLocation: string }} cfg
 * @param {{ inExchange?: boolean }} [o]
 */
export async function flushIndexNow(ctx, cfg, o = {}) {
	if (flushTimer) {
		clearTimeout(flushTimer);
		flushTimer = null;
	}
	if (!pendingUrls.size) return null;
	const batch = [...pendingUrls].slice(0, BATCH_MAX);
	for (const u of batch) pendingUrls.delete(u);
	lastFlushAt = ctx.now();

	const conf = /** @type {any} */ (ctx.conf);
	const endpoint = (conf?.indexnow_url || process.env.SEO_INDEXNOW_URL || INDEXNOW_ENDPOINT).trim();
	const at = new Date(ctx.now()).toISOString();
	let ok = false;
	/** @type {string | null} */
	let error = null;

	try {
		const res = await ctx.fetch(endpoint, {
			method: 'POST',
			headers: { 'content-type': 'application/json; charset=utf-8' },
			body: JSON.stringify({
				host: cfg.host,
				key: cfg.key,
				keyLocation: cfg.keyLocation,
				urlList: batch
			}),
			signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
		});
		// IndexNow accepts 200 OK or 202 Accepted
		ok = res.status === 200 || res.status === 202;
		if (!ok) error = `HTTP ${res.status}`;
	} catch (e) {
		error = String(/** @type {Error} */ (e)?.message ?? e).slice(0, 200);
		ctx.log(`indexnow failed: ${error}`);
	}

	const status = {
		last_ping_at: at,
		last_count: batch.length,
		last_ok: ok,
		last_error: error
	};
	writeState(ctx.dir, { at, ok, count: batch.length, error });
	if (o.inExchange) {
		pendingStatusStamp = null;
		await stampSeoStatus(ctx, status);
	} else {
		pendingStatusStamp = status;
	}

	// If more URLs remain queued beyond BATCH_MAX, schedule the next batch
	if (pendingUrls.size) scheduleFlush(ctx, cfg);
	return status;
}

/**
 * Schedules a trailing flush after `FLUSH_MS` (unref'd so clean process shutdown isn't delayed).
 * @param {import('./context.mjs').Ctx} ctx
 * @param {{ origin: string, host: string, key: string, keyLocation: string }} cfg
 */
function scheduleFlush(ctx, cfg) {
	if (flushTimer) return;
	const conf = /** @type {any} */ (ctx.conf);
	const wait =
		typeof conf?.seo_flush_ms === 'number' && conf.seo_flush_ms >= 0 ? conf.seo_flush_ms : FLUSH_MS;
	lastCtx = ctx;
	lastIndexNowCfg = cfg;
	flushTimer = setTimeout(() => {
		flushTimer = null;
		if (lastCtx && lastIndexNowCfg && pendingUrls.size) {
			void flushIndexNow(lastCtx, lastIndexNowCfg, { inExchange: false });
		}
	}, wait);
	flushTimer.unref?.();
}

/**
 * @param {any} e
 * @param {import('./context.mjs').Ctx} ctx
 * @returns {Promise<{ status: string }>}
 */
async function hook(e, ctx) {
	try {
		// Sync any status recorded by a background timer flush into /settings/seo_status
		if (pendingStatusStamp) {
			const st = pendingStatusStamp;
			pendingStatusStamp = null;
			await stampSeoStatus(ctx, st);
		}

		const ev = classifyEvent(e, ctx.space);
		if (!ev) return OK;

		// Settings change: full cache invalidation (e.g. replies_per_page or seo config updated),
		// NEVER bulk-ping IndexNow!
		if (ev.kind === 'settings') {
			await sendInvalidate(ctx, { all: true });
			return OK;
		}

		const settings = await ctx.settings();
		if (
			!settings ||
			settings.access?.require_login_to_read === true ||
			settings.seo?.allow_indexing === false
		) {
			return OK;
		}

		// 1. Targeted cache invalidation on montada-serve (if configured)
		await sendInvalidate(ctx, { paths: ev.invalidatePaths });

		// 2. IndexNow (if enabled & valid key + canonical origin)
		const cfg = activeIndexNow(settings, ctx.conf);
		if (!cfg) return OK;

		for (const p of ev.pingPaths) {
			if (pendingUrls.size < PENDING_CAP) pendingUrls.add(`${cfg.origin}${p}`);
		}
		const conf = /** @type {any} */ (ctx.conf);
		const flushMs =
			typeof conf?.seo_flush_ms === 'number' && conf.seo_flush_ms >= 0
				? conf.seo_flush_ms
				: FLUSH_MS;

		const dueNow = pendingUrls.size >= BATCH_MAX || ctx.now() - lastFlushAt >= flushMs;
		if (dueNow) {
			await flushIndexNow(ctx, cfg, { inExchange: true });
		} else {
			scheduleFlush(ctx, cfg);
		}
	} catch (err) {
		ctx.log(`montada_seo error: ${String(err)}`);
	}
	return OK;
}

/** @type {import('./protocol.mjs').Plugin} */
export const plugin = {
	info: { type: 'hook', version: VERSION },
	hook,
	failed: () => OK
};

/** Test seam: resets queue, timer, and timestamps. */
export function resetForTests() {
	if (flushTimer) {
		clearTimeout(flushTimer);
		flushTimer = null;
	}
	pendingUrls.clear();
	lastFlushAt = -Infinity;
	lastIndexNowCfg = null;
	lastCtx = null;
	pendingStatusStamp = null;
}
