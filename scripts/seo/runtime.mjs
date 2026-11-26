// @ts-check
/**
 * Zero-dependency Web-standard SEO runtime shared by `montada-serve` (scripts/seo/server.mjs)
 * and the edge adapters (deploy/cloudflare, deploy/vercel, deploy/netlify).
 *
 * Serves on-demand cached crawler-complete HTML (with full replies, side replies, Q&A, events,
 * images, JSON-LD, Open Graph, Twitter cards, verification metas), dynamic `/robots.txt`,
 * `/sitemap.xml` (+ `/sitemaps/<part>.xml`), `/feed.xml`, `/c/<cat>/feed.xml`, and
 * `/<indexnow_key>.txt`. Returns real HTTP 404 on missing/non-public resources and real HTTP 301
 * on `?page=1` or out-of-range `?page=N`. Never reads non-public DMART tiers; serves private
 * routes with `noindex` and zero DMART calls.
 */
import { createClient } from './dmart.mjs';
import { FEED_ITEMS, newestThreads, rssXml } from './feed.mjs';
import {
	readForumPages,
	readHomeThreads,
	readPublicEvents,
	readSingleCategory,
	readSingleTag,
	readSingleThread,
	readSiteMeta,
	readSitemapData,
	threadFolder
} from './forum.mjs';
import {
	FORUM_PAGE_KEYS,
	INDEXNOW_KEY_RE,
	TITLE_SEP,
	absoluteUrl,
	categoryFeedPath,
	categoryPagePath,
	collapse,
	eventsPagePath,
	excerptOf,
	forumPagePath,
	isPrivatePath,
	isSafeTag,
	normalizeOrigin,
	pageHead,
	pickText,
	repliesPerPage,
	robotsTxt,
	tagPagePath,
	threadPagePath,
	threadPath
} from './head.mjs';
import {
	CATEGORY_THREADS,
	HOME_THREADS,
	STRINGS,
	buildSiteInput,
	buildSitemaps,
	renderCategoryPage,
	renderEventsPage,
	renderForumPage,
	renderHomePage,
	renderNotFoundPage,
	renderTagPage,
	renderThreadPage,
	sitemapXml,
	snapshotHtml
} from './pages.mjs';

/** @typedef {import('./forum.mjs').SiteMeta} SiteMeta */
/** @typedef {import('./forum.mjs').Thread} Thread */
/** @typedef {import('./forum.mjs').Category} Category */
/** @typedef {import('./pages.mjs').SitemapEntry} SitemapEntry */

/**
 * @typedef {object} SeoResponse
 * @property {number} status
 * @property {Record<string, string>} headers
 * @property {string} body
 */

/**
 * @typedef {object} RuntimeOptions
 * @property {string} dmartUrl internal DMART base URL for reading public API
 * @property {string} space DMART space name
 * @property {() => Promise<string>} getIndexHtml returns the built SPA index.html
 * @property {string | null} [publicUrl] fallback canonical origin when settings.seo.public_url is unset
 * @property {string | null} [publicDmartUrl] browser-facing DMART URL (may be `/api` or full URL)
 * @property {number} [freshTtlMs] fresh HTML cache window (default 60_000)
 * @property {number} [staleTtlMs] stale-while-revalidate window (default 600_000)
 * @property {number} [metaTtlMs] site settings + categories cache window (default 30_000)
 * @property {number} [sitemapTtlMs] sitemap cache window (default 300_000)
 * @property {number} [cacheMax] bounded LRU entries (default 500)
 * @property {number} [maxSitemapThreads] cap on threads listed in sitemaps (default 10_000)
 * @property {number} [sitemapInlineMax] override sitemap index threshold (tests)
 * @property {number} [sitemapChunkMax] override sitemap chunk size (tests)
 * @property {typeof fetch} [fetch]
 * @property {() => number} [now]
 * @property {(ms: number) => Promise<void>} [sleep]
 * @property {number} [retries] DMART retries for single-route SSR (default 1)
 * @property {number} [timeoutMs] DMART request timeout (default 10_000)
 */

/**
 * Bounded LRU + Stale-While-Revalidate cache with single-flight request coalescing.
 * @template T
 */
class SwrCache {
	/**
	 * @param {number} maxEntries
	 * @param {() => number} now
	 */
	constructor(maxEntries, now) {
		this.maxEntries = Math.max(10, maxEntries);
		this.now = now;
		/** @type {Map<string, { value: T, freshUntil: number, staleUntil: number }>} */
		this.store = new Map();
		/** @type {Map<string, Promise<T>>} */
		this.inflight = new Map();
	}

	/**
	 * @param {string} key
	 * @param {() => Promise<T>} loader
	 * @param {{ freshMs: number, staleMs: number, waitUntil?: (p: Promise<unknown>) => void }} opts
	 * @returns {Promise<T>}
	 */
	async get(key, loader, opts) {
		const t = this.now();
		const hit = this.store.get(key);
		if (hit) {
			// promote in LRU order
			this.store.delete(key);
			this.store.set(key, hit);
			if (t < hit.freshUntil) return hit.value;
			if (t < hit.staleUntil) {
				const bg = this.load(key, loader, opts.freshMs, opts.staleMs).catch(() => hit.value);
				opts.waitUntil?.(bg);
				return hit.value;
			}
		}
		try {
			return await this.load(key, loader, opts.freshMs, opts.staleMs);
		} catch (err) {
			if (hit) return hit.value;
			throw err;
		}
	}

	/**
	 * @param {string} key
	 * @param {() => Promise<T>} loader
	 * @param {number} freshMs
	 * @param {number} staleMs
	 * @returns {Promise<T>}
	 */
	load(key, loader, freshMs, staleMs) {
		const existing = this.inflight.get(key);
		if (existing) return existing;
		const p = loader()
			.then((value) => {
				const t = this.now();
				this.store.delete(key);
				this.store.set(key, { value, freshUntil: t + freshMs, staleUntil: t + freshMs + staleMs });
				while (this.store.size > this.maxEntries) {
					const oldest = this.store.keys().next().value;
					if (oldest !== undefined) this.store.delete(oldest);
				}
				return value;
			})
			.finally(() => {
				this.inflight.delete(key);
			});
		this.inflight.set(key, p);
		return p;
	}

	/** @param {(key: string) => boolean} pred */
	deleteWhere(pred) {
		for (const k of [...this.store.keys()]) {
			if (pred(k)) this.store.delete(k);
		}
	}

	clear() {
		this.store.clear();
	}

	get size() {
		return this.store.size;
	}
}

/**
 * Injects `<meta name="robots" content="noindex" />` into an SPA `index.html` without touching
 * DMART (used for private routes, user profiles, and closed-forum shells).
 * @param {string} indexHtml
 * @param {string} [robotsContent]
 */
export function noindexShell(indexHtml, robotsContent = 'noindex') {
	const cleaned = indexHtml.replace(/<meta\s+name=["']robots["'][^>]*>\s*/gi, '');
	const tag = `<meta name="robots" content="${robotsContent}" />`;
	return cleaned.replace(/<\/head>/i, `\t${tag}\n</head>`);
}

/**
 * Parses `?page=` query param:
 * - absent → `{ page: 1, redirectToBare: false }`
 * - `page=1` or non-positive / non-numeric → `{ page: 1, redirectToBare: true }` (→ HTTP 301)
 * - integer >= 2 → `{ page: N, redirectToBare: false }`
 * @param {URLSearchParams} searchParams
 */
export function parsePageQuery(searchParams) {
	if (!searchParams.has('page')) return { page: 1, redirectToBare: false };
	const raw = (searchParams.get('page') ?? '').trim();
	if (/^[2-9]\d*$|^1\d+$/.test(raw)) {
		const n = Number(raw);
		if (Number.isSafeInteger(n) && n >= 2 && n <= 100_000) {
			return { page: n, redirectToBare: false };
		}
	}
	return { page: 1, redirectToBare: true };
}

/**
 * Builds a Location header stripping `page` while keeping any unrelated query params.
 * @param {string} pathname
 * @param {URLSearchParams} searchParams
 */
function bareRedirectTarget(pathname, searchParams) {
	const next = new URLSearchParams(searchParams);
	next.delete('page');
	const qs = next.toString();
	return qs ? `${pathname}?${qs}` : pathname;
}

/**
 * Fingerprint of settings fields that shape rendered HTML, pagination, robots, or sitemaps.
 * When it changes across meta refreshes, cached pages and sitemaps are cleared automatically.
 * @param {SiteMeta} meta
 */
function settingsFingerprint(meta) {
	const s = meta.settings;
	return JSON.stringify({
		closed: meta.closed,
		rpp: s.repliesPerPage,
		locale: s.locale,
		name: s.name,
		tagline: s.tagline,
		icon: s.icon,
		socialImage: s.socialImage,
		pages: s.pages,
		events: s.eventsEnabled,
		qa: s.qaTypes,
		homeView: s.homeView,
		seo: s.seo,
		cats: meta.publicCategories.map((c) => `${c.key}:${c.tier}:${c.parent ?? ''}:${c.order}`)
	});
}

/** @param {string | null | undefined} pubDmart @param {string} origin */
function resolvePublicDmartAbs(pubDmart, origin) {
	if (!pubDmart) return null;
	const trimmed = pubDmart.trim().replace(/\/+$/, '');
	if (!trimmed) return null;
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	return absoluteUrl(origin, trimmed).replace(/\/+$/, '');
}

/** @param {Thread} t */
function activityOf(t) {
	return [t.created, t.edited, t.lastReply]
		.filter((/** @type {Date | null} */ d) => d instanceof Date)
		.reduce((/** @type {Date | null} */ max, d) => (!max || d > max ? d : max), null);
}

/** @param {(Date | null | undefined)[]} dates */
function latestDate(dates) {
	/** @type {Date | null} */
	let max = null;
	for (const d of dates) if (d && (!max || d > max)) max = d;
	return max;
}

const HOME_VIEW_MAP = {
	'/latest': 'latest',
	'/top': 'top',
	'/categories': 'categories'
};

const HTML_HEADERS = {
	'content-type': 'text/html; charset=utf-8',
	'cache-control': 'public, max-age=60, stale-while-revalidate=600'
};

/**
 * Creates a reusable SEO runtime for `montada-serve` or an edge adapter.
 * @param {RuntimeOptions} opts
 */
export function createSeoRuntime(opts) {
	const now = opts.now ?? Date.now;
	const freshTtlMs = opts.freshTtlMs ?? 60_000;
	const staleTtlMs = opts.staleTtlMs ?? 600_000;
	const metaTtlMs = opts.metaTtlMs ?? 30_000;
	const sitemapTtlMs = opts.sitemapTtlMs ?? 300_000;
	const cacheMax = opts.cacheMax ?? 500;
	const maxSitemapThreads = opts.maxSitemapThreads ?? 10_000;

	const ssrClient = createClient({
		dmartUrl: opts.dmartUrl,
		space: opts.space,
		delayMs: 0,
		retries: opts.retries ?? 1,
		timeoutMs: opts.timeoutMs ?? 10_000,
		...(opts.fetch ? { fetch: opts.fetch } : {}),
		...(opts.sleep ? { sleep: opts.sleep } : {}),
		now
	});

	const sitemapClient = createClient({
		dmartUrl: opts.dmartUrl,
		space: opts.space,
		delayMs: opts.sleep ? 0 : 25,
		retries: opts.retries ?? 2,
		timeoutMs: opts.timeoutMs ?? 20_000,
		...(opts.fetch ? { fetch: opts.fetch } : {}),
		...(opts.sleep ? { sleep: opts.sleep } : {}),
		now
	});

	/** @type {SwrCache<SiteMeta>} */
	const metaCache = new SwrCache(4, now);
	/** @type {SwrCache<SeoResponse>} */
	const pageCache = new SwrCache(cacheMax, now);
	/** @type {SwrCache<{ files: Map<string, string>, totalUrls: number }>} */
	const sitemapCache = new SwrCache(4, now);

	let lastFingerprint = '';
	/** @type {Promise<string> | null} */
	let cachedIndexHtml = null;

	function getIndexHtml() {
		cachedIndexHtml ??= opts.getIndexHtml().catch((e) => {
			cachedIndexHtml = null;
			throw e;
		});
		return cachedIndexHtml;
	}

	/**
	 * Reads cached site metadata; clears rendered page & sitemap caches automatically whenever
	 * settings or category structure changed (e.g. `replies_per_page` switch).
	 * @param {(p: Promise<unknown>) => void} [waitUntil]
	 */
	async function getMeta(waitUntil) {
		const meta = await metaCache.get(
			'meta',
			async () => {
				const fresh = await readSiteMeta(ssrClient);
				const fp = settingsFingerprint(fresh);
				if (lastFingerprint && lastFingerprint !== fp) {
					pageCache.clear();
					sitemapCache.clear();
				}
				lastFingerprint = fp;
				return fresh;
			},
			{ freshMs: metaTtlMs, staleMs: staleTtlMs, waitUntil }
		);
		return meta;
	}

	/**
	 * Resolves canonical site origin: `settings.seo.public_url` > `opts.publicUrl` > request origin.
	 * @param {SiteMeta} meta
	 * @param {string} reqOrigin
	 */
	function resolveOrigin(meta, reqOrigin) {
		return (
			meta.settings.seo?.public_url ||
			normalizeOrigin(opts.publicUrl ?? '') ||
			normalizeOrigin(reqOrigin) ||
			'https://forum.example'
		);
	}

	/**
	 * Builds `SiteInput` and `imageOpts` for a given `meta` and `origin`.
	 * @param {SiteMeta} meta
	 * @param {string} origin
	 */
	function siteContext(meta, origin) {
		const s = meta.settings;
		const publicDmartAbs = resolvePublicDmartAbs(opts.publicDmartUrl, origin);
		const mediaBase = publicDmartAbs
			? `${publicDmartAbs}/public/payload/media/${encodeURIComponent(opts.space)}/settings/forum`
			: null;
		const image = s.icon && mediaBase ? `${mediaBase}/${s.icon}` : null;
		const socialImage = s.socialImage && mediaBase ? `${mediaBase}/${s.socialImage}` : null;
		const site = buildSiteInput(s, { origin, image, socialImage });
		const imageOpts = {
			publicDmartUrl: opts.publicDmartUrl ?? null,
			origin,
			space: opts.space
		};
		return { site, imageOpts };
	}

	/**
	 * Builds cached sitemap XML files (`sitemap.xml` and optional `sitemaps/<part>.xml`).
	 * @param {SiteMeta} meta
	 * @param {string} origin
	 * @param {(p: Promise<unknown>) => void} [waitUntil]
	 */
	async function getSitemaps(meta, origin, waitUntil) {
		if (meta.closed) {
			return {
				files: new Map([['sitemap.xml', sitemapXml([])]]),
				totalUrls: 0
			};
		}
		const key = `sitemaps:${origin}:${meta.settings.repliesPerPage}`;
		return sitemapCache.get(
			key,
			async () => {
				const s = meta.settings;
				const data = await readSitemapData(sitemapClient, meta, maxSitemapThreads);
				const pageSize = repliesPerPage(s);
				/** @type {{ core: SitemapEntry[], categories: SitemapEntry[], threads: SitemapEntry[], tags: SitemapEntry[] }} */
				const groups = { core: [], categories: [], threads: [], tags: [] };

				groups.core.push({
					loc: absoluteUrl(origin, '/'),
					lastmod: latestDate(data.threads.map(activityOf))
				});
				for (const fk of FORUM_PAGE_KEYS) {
					if (s.pages[fk] && data.pages[fk].trim()) {
						groups.core.push({
							loc: absoluteUrl(origin, forumPagePath(fk)),
							lastmod: data.pages.updated
						});
					}
				}
				if (s.eventsEnabled) {
					const evs = data.threads.filter((t) => t.event !== null);
					groups.core.push({
						loc: absoluteUrl(origin, eventsPagePath()),
						lastmod: latestDate(evs.map(activityOf))
					});
				}
				for (const c of meta.publicCategories) {
					const own = data.threads.filter((t) => t.category === c.key);
					const totalPages = Math.max(1, Math.ceil(own.length / CATEGORY_THREADS));
					for (let p = 1; p <= totalPages; p++) {
						const slice = own.slice((p - 1) * CATEGORY_THREADS, p * CATEGORY_THREADS);
						groups.categories.push({
							loc: absoluteUrl(origin, categoryPagePath(c.key, p)),
							lastmod: latestDate(slice.map(activityOf))
						});
					}
				}
				for (const t of data.threads) {
					const topCount =
						t.replies > pageSize
							? (data.topLevelCounts.get(threadFolder(t)) ?? t.replies)
							: t.replies;
					const totalPages = Math.max(1, Math.ceil(topCount / pageSize));
					const lm = activityOf(t);
					for (let p = 1; p <= totalPages; p++) {
						groups.threads.push({
							loc: absoluteUrl(origin, threadPagePath(t.category, t.shortname, p)),
							lastmod: lm
						});
					}
				}
				if (s.seo?.index_tags !== false) {
					const minThreads = s.seo?.tag_min_threads ?? 2;
					/** @type {Map<string, Thread[]>} */
					const byTag = new Map();
					for (const t of data.threads) {
						for (const tag of t.tags) {
							if (!isSafeTag(tag)) continue;
							const list = byTag.get(tag) ?? [];
							list.push(t);
							byTag.set(tag, list);
						}
					}
					for (const [tag, list] of byTag) {
						if (list.length < minThreads) continue;
						groups.tags.push({
							loc: absoluteUrl(origin, tagPagePath(tag)),
							lastmod: latestDate(list.map(activityOf))
						});
					}
				}
				return buildSitemaps(origin, groups, {
					inlineMax: opts.sitemapInlineMax,
					chunkMax: opts.sitemapChunkMax
				});
			},
			{ freshMs: sitemapTtlMs, staleMs: staleTtlMs, waitUntil }
		);
	}

	/**
	 * Builds an RSS XML document for the forum feed or a single category feed.
	 * @param {SiteMeta} meta
	 * @param {string} origin
	 * @param {Category | null} category
	 * @param {Thread[]} threads
	 * @param {Map<string, string>} names
	 */
	function renderRss(meta, origin, category, threads, names) {
		const locale = meta.settings.locale;
		const line = (/** @type {string} */ s) => collapse(s);
		const forumName = line(pickText(meta.settings.name, locale));
		const tagline = line(pickText(meta.settings.tagline, locale));
		const cats = new Map(meta.publicCategories.map((c) => [c.key, c]));
		const catName = (/** @type {Category} */ c) => line(pickText(c.name, locale)) || c.key;
		const items = newestThreads(threads, FEED_ITEMS).map((t) => {
			const c = cats.get(t.category);
			return {
				title: line(t.title) || excerptOf(t.body, 110) || t.shortname,
				link: absoluteUrl(origin, threadPath(t.category, t.shortname)),
				date: t.created,
				author: line(names.get(t.owner) ?? '') || t.owner,
				category: c ? catName(c) : t.category,
				excerpt: excerptOf(t.body, 500)
			};
		});
		if (!category) {
			return rssXml({
				title: forumName,
				link: absoluteUrl(origin, '/'),
				description: tagline || forumName,
				language: locale,
				self: absoluteUrl(origin, '/feed.xml'),
				items
			});
		}
		const title = [catName(category), forumName].filter(Boolean).join(TITLE_SEP);
		return rssXml({
			title,
			link: absoluteUrl(origin, categoryPagePath(category.key)),
			description: line(pickText(category.description, locale)) || title,
			language: locale,
			self: absoluteUrl(origin, categoryFeedPath(category.key)),
			items
		});
	}

	/**
	 * Handles an incoming GET/HEAD request URL. Returns `SeoResponse` for SEO/HTML/metadata routes.
	 * @param {URL} url
	 * @param {{ waitUntil?: (p: Promise<unknown>) => void }} [ctx]
	 * @returns {Promise<SeoResponse>}
	 */
	async function handleRequest(url, ctx = {}) {
		const rawPath = url.pathname || '/';
		const pathname = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : '/';
		const waitUntil = ctx.waitUntil;

		// 1. Private routes and user profiles: zero DMART calls, immediate noindex shell
		if (isPrivatePath(pathname) || /^\/u(?:\/|$)/.test(pathname)) {
			const indexHtml = await getIndexHtml();
			return {
				status: 200,
				headers: {
					'content-type': 'text/html; charset=utf-8',
					'cache-control': 'no-cache',
					'x-robots-tag': 'noindex'
				},
				body: noindexShell(indexHtml, 'noindex')
			};
		}

		// 2. Dynamic /robots.txt
		if (pathname === '/robots.txt') {
			try {
				const meta = await getMeta(waitUntil);
				const origin = resolveOrigin(meta, url.origin);
				const body = meta.closed
					? robotsTxt({ closed: true })
					: robotsTxt({
							sitemap: absoluteUrl(origin, '/sitemap.xml'),
							aiCrawlers: meta.settings.seo.ai_crawlers,
							customRobots: meta.settings.seo.custom_robots
						});
				return {
					status: 200,
					headers: {
						'content-type': 'text/plain; charset=utf-8',
						'cache-control': 'public, max-age=300'
					},
					body
				};
			} catch {
				return {
					status: 200,
					headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' },
					body: robotsTxt({})
				};
			}
		}

		// 3. Dynamic /sitemap.xml and /sitemaps/<part>.xml
		if (pathname === '/sitemap.xml' || /^\/sitemaps\/[a-z0-9-]+\.xml$/.test(pathname)) {
			try {
				const meta = await getMeta(waitUntil);
				const origin = resolveOrigin(meta, url.origin);
				const sitemaps = await getSitemaps(meta, origin, waitUntil);
				const fileKey = pathname.slice(1);
				const xml = sitemaps.files.get(fileKey);
				if (!xml) {
					return {
						status: 404,
						headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' },
						body: 'Not Found\n'
					};
				}
				return {
					status: 200,
					headers: {
						'content-type': 'application/xml; charset=utf-8',
						'cache-control': 'public, max-age=300, stale-while-revalidate=600'
					},
					body: xml
				};
			} catch {
				return {
					status: 503,
					headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
					body: 'Service Unavailable\n'
				};
			}
		}

		// 4. IndexNow key file: /<key>.txt
		const keyMatch = /^\/([A-Za-z0-9-]{8,128})\.txt$/.exec(pathname);
		if (keyMatch) {
			const candidate = keyMatch[1];
			try {
				const meta = await getMeta(waitUntil);
				const idx = meta.settings.seo.indexnow;
				if (
					!meta.closed &&
					idx.enabled &&
					idx.key &&
					INDEXNOW_KEY_RE.test(idx.key) &&
					idx.key === candidate
				) {
					return {
						status: 200,
						headers: {
							'content-type': 'text/plain; charset=utf-8',
							'cache-control': 'public, max-age=300'
						},
						body: `${idx.key}\n`
					};
				}
			} catch {
				// fall through to 404
			}
			return {
				status: 404,
				headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' },
				body: 'Not Found\n'
			};
		}

		// 5. RSS feeds: /feed.xml and /c/<cat>/feed.xml
		const catFeedMatch = /^\/c\/([^/]+)\/feed\.xml$/.exec(pathname);
		if (pathname === '/feed.xml' || catFeedMatch) {
			try {
				const meta = await getMeta(waitUntil);
				if (meta.closed) {
					return {
						status: 404,
						headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' },
						body: 'Not Found\n'
					};
				}
				const origin = resolveOrigin(meta, url.origin);
				if (pathname === '/feed.xml') {
					return await pageCache.get(
						`feed:root:${origin}`,
						async () => {
							const { threads, names } = await readHomeThreads(ssrClient, meta, FEED_ITEMS);
							return {
								status: 200,
								headers: {
									'content-type': 'application/rss+xml; charset=utf-8',
									'cache-control': 'public, max-age=120, stale-while-revalidate=600'
								},
								body: renderRss(meta, origin, null, threads, names)
							};
						},
						{ freshMs: freshTtlMs, staleMs: staleTtlMs, waitUntil }
					);
				}
				if (!catFeedMatch) {
					return {
						status: 404,
						headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' },
						body: 'Not Found\n'
					};
				}
				const catKey = decodeURIComponent(catFeedMatch[1]);
				const cat = meta.publicCategories.find((c) => c.key === catKey);
				if (!cat) {
					return {
						status: 404,
						headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' },
						body: 'Not Found\n'
					};
				}
				return await pageCache.get(
					`feed:cat:${catKey}:${origin}`,
					async () => {
						const res = await readSingleCategory(ssrClient, meta, catKey, 1, FEED_ITEMS);
						return {
							status: 200,
							headers: {
								'content-type': 'application/rss+xml; charset=utf-8',
								'cache-control': 'public, max-age=120, stale-while-revalidate=600'
							},
							body: renderRss(meta, origin, cat, res?.threads ?? [], res?.names ?? new Map())
						};
					},
					{ freshMs: freshTtlMs, staleMs: staleTtlMs, waitUntil }
				);
			} catch {
				return {
					status: 503,
					headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
					body: 'Service Unavailable\n'
				};
			}
		}

		// 6. Public HTML routes (with graceful fallback to plain SPA index.html on transient DMART error)
		const indexHtml = await getIndexHtml();
		/** @type {SiteMeta} */
		let meta;
		try {
			meta = await getMeta(waitUntil);
		} catch {
			return {
				status: 200,
				headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
				body: indexHtml
			};
		}

		if (meta.closed) {
			return {
				status: 200,
				headers: {
					'content-type': 'text/html; charset=utf-8',
					'cache-control': 'no-cache',
					'x-robots-tag': 'noindex'
				},
				body: noindexShell(indexHtml, 'noindex')
			};
		}

		const origin = resolveOrigin(meta, url.origin);
		const { site, imageOpts } = siteContext(meta, origin);
		const pageSize = meta.settings.repliesPerPage;

		/** Builds a cached 404 response with full SPA shell + noindex. */
		const notFound = () => ({
			status: 404,
			headers: {
				'content-type': 'text/html; charset=utf-8',
				'cache-control': 'no-cache',
				'x-robots-tag': 'noindex'
			},
			body: renderNotFoundPage({ site, indexHtml, path: pathname })
		});

		/** Builds a 301 permanent redirect response. @param {string} location */
		const moved = (location) => ({
			status: 301,
			headers: {
				location,
				'cache-control': 'public, max-age=300'
			},
			body: ''
		});

		try {
			// Home and home list aliases: /, /latest, /top, /categories
			if (pathname === '/' || pathname in HOME_VIEW_MAP) {
				const cacheKey = `html:${pathname}:${origin}`;
				return await pageCache.get(
					cacheKey,
					async () => {
						const { threads, names } = await readHomeThreads(ssrClient, meta, HOME_THREADS);
						if (pathname === '/') {
							return {
								status: 200,
								headers: HTML_HEADERS,
								body: renderHomePage({
									settings: meta.settings,
									publicCategories: meta.publicCategories,
									newest: threads,
									names,
									site,
									indexHtml,
									feed: true
								})
							};
						}
						const view = HOME_VIEW_MAP[/** @type {keyof typeof HOME_VIEW_MAP} */ (pathname)];
						const canonicalPath = meta.settings.homeView === view ? '/' : pathname;
						const title =
							view === 'categories' ? STRINGS[site.locale].categories : STRINGS[site.locale].latest;
						const head = pageHead(site, { path: canonicalPath, titleParts: [title], index: true });
						const html = renderHomePage({
							settings: meta.settings,
							publicCategories: meta.publicCategories,
							newest: threads,
							names,
							site,
							indexHtml,
							feed: true
						});
						// swap head for the view's canonical/title while keeping rich content
						const marker = '<div id="seo-snapshot">';
						const bodyStart = html.indexOf(marker);
						const bodyEnd = html.lastIndexOf('</div>');
						const mainInner =
							bodyStart >= 0 && bodyEnd > bodyStart
								? html.slice(bodyStart + marker.length, bodyEnd)
								: '';
						return {
							status: 200,
							headers: HTML_HEADERS,
							body: snapshotHtml(indexHtml, head, mainInner)
						};
					},
					{ freshMs: freshTtlMs, staleMs: staleTtlMs, waitUntil }
				);
			}

			// Rules and About pages
			if (pathname === '/rules' || pathname === '/about') {
				/** @type {'rules' | 'about'} */
				const key = pathname === '/rules' ? 'rules' : 'about';
				if (!meta.settings.pages[key]) return notFound();
				return await pageCache.get(
					`html:${pathname}:${origin}`,
					async () => {
						const pages = await readForumPages(ssrClient, meta.settings);
						if (!pages[key].trim()) return notFound();
						return {
							status: 200,
							headers: HTML_HEADERS,
							body: renderForumPage({ key, text: pages[key], site, indexHtml, imageOpts })
						};
					},
					{ freshMs: freshTtlMs, staleMs: staleTtlMs, waitUntil }
				);
			}

			// Events page
			if (pathname === '/events') {
				if (!meta.settings.eventsEnabled) return notFound();
				return await pageCache.get(
					`html:/events:${origin}`,
					async () => {
						const { threads, names } = await readPublicEvents(ssrClient, meta);
						return {
							status: 200,
							headers: HTML_HEADERS,
							body: renderEventsPage({
								threads,
								publicCategories: meta.publicCategories,
								names,
								site,
								indexHtml
							})
						};
					},
					{ freshMs: freshTtlMs, staleMs: staleTtlMs, waitUntil }
				);
			}

			// Category page: /c/<cat>[?page=N]
			const catMatch = /^\/c\/([^/]+)$/.exec(pathname);
			if (catMatch) {
				let catKey;
				try {
					catKey = decodeURIComponent(catMatch[1]);
				} catch {
					return notFound();
				}
				const pq = parsePageQuery(url.searchParams);
				if (pq.redirectToBare)
					return moved(bareRedirectTarget(categoryPagePath(catKey), url.searchParams));
				return await pageCache.get(
					`html:/c/${catKey}:p=${pq.page}:${origin}`,
					async () => {
						const res = await readSingleCategory(
							ssrClient,
							meta,
							catKey,
							pq.page,
							CATEGORY_THREADS
						);
						if (!res) return notFound();
						if (res.redirectPage !== null) return moved(categoryPagePath(catKey, res.redirectPage));
						return {
							status: 200,
							headers: HTML_HEADERS,
							body: renderCategoryPage({
								category: res.cat,
								categories: meta.categories,
								publicCategories: meta.publicCategories,
								threads: res.threads,
								names: res.names,
								page: res.page,
								totalPages: res.totalPages,
								site,
								indexHtml,
								feed: true
							})
						};
					},
					{ freshMs: freshTtlMs, staleMs: staleTtlMs, waitUntil }
				);
			}

			// Thread page: /t/<cat>/<shortname>[?page=N]
			const threadMatch = /^\/t\/([^/]+)\/([^/]+)$/.exec(pathname);
			if (threadMatch) {
				let catKey;
				let shortname;
				try {
					catKey = decodeURIComponent(threadMatch[1]);
					shortname = decodeURIComponent(threadMatch[2]);
				} catch {
					return notFound();
				}
				const pq = parsePageQuery(url.searchParams);
				if (pq.redirectToBare) {
					return moved(bareRedirectTarget(threadPath(catKey, shortname), url.searchParams));
				}
				return await pageCache.get(
					`html:/t/${catKey}/${shortname}:p=${pq.page}:rpp=${pageSize}:${origin}`,
					async () => {
						const res = await readSingleThread(ssrClient, meta, catKey, shortname, pq.page);
						if (!res) return notFound();
						if (res.redirectPage !== null) {
							return moved(threadPagePath(catKey, shortname, res.redirectPage));
						}
						return {
							status: 200,
							headers: HTML_HEADERS,
							body: renderThreadPage({
								thread: res.thread,
								category: res.cat,
								categories: meta.categories,
								replies: res.replies,
								sideReplies: res.sideReplies,
								acceptedReply: res.acceptedReply,
								names: res.names,
								page: res.page,
								totalPages: res.totalPages,
								site,
								indexHtml,
								imageOpts
							})
						};
					},
					{ freshMs: freshTtlMs, staleMs: staleTtlMs, waitUntil }
				);
			}

			// Tag page: /tag/<tag>
			const tagMatch = /^\/tag\/([^/]+)$/.exec(pathname);
			if (tagMatch) {
				let tag;
				try {
					tag = decodeURIComponent(tagMatch[1]);
				} catch {
					return notFound();
				}
				if (!isSafeTag(tag)) return notFound();
				return await pageCache.get(
					`html:/tag/${tag}:${origin}`,
					async () => {
						const res = await readSingleTag(ssrClient, meta, tag);
						const indexTag =
							meta.settings.seo.index_tags && res.total >= meta.settings.seo.tag_min_threads;
						return {
							status: 200,
							headers: {
								...HTML_HEADERS,
								...(indexTag ? {} : { 'x-robots-tag': 'noindex, follow' })
							},
							body: renderTagPage({
								tag,
								threads: res.threads,
								publicCategories: meta.publicCategories,
								names: res.names,
								index: indexTag,
								site,
								indexHtml
							})
						};
					},
					{ freshMs: freshTtlMs, staleMs: staleTtlMs, waitUntil }
				);
			}

			// Unknown path: real HTTP 404 (still renders the SPA shell so humans see the app's 404 view)
			return notFound();
		} catch {
			// Graceful fallback on transient DMART errors (429 / 5xx / timeout): serve plain SPA shell
			return {
				status: 200,
				headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
				body: indexHtml
			};
		}
	}

	/**
	 * Invalidates cached pages/sitemaps/meta (invoked by `POST /_seo/invalidate` from `montada_seo`).
	 * @param {{ paths?: string[], all?: boolean }} [payload]
	 */
	function invalidate(payload = {}) {
		if (payload.all || !Array.isArray(payload.paths) || payload.paths.length === 0) {
			metaCache.clear();
			pageCache.clear();
			sitemapCache.clear();
			return { cleared: 'all' };
		}
		const paths = payload.paths.filter((p) => typeof p === 'string' && p.startsWith('/'));
		let clearedAll = false;
		for (const p of paths) {
			if (p === '/settings/forum' || p === '/settings') {
				clearedAll = true;
				break;
			}
		}
		if (clearedAll) {
			metaCache.clear();
			pageCache.clear();
			sitemapCache.clear();
			return { cleared: 'all' };
		}
		sitemapCache.clear();
		pageCache.deleteWhere((key) => {
			if (
				key.startsWith('feed:root:') ||
				key.startsWith('html:/:') ||
				key.startsWith('html:/latest:') ||
				key.startsWith('html:/top:') ||
				key.startsWith('html:/categories:')
			) {
				return true;
			}
			for (const p of paths) {
				if (key.startsWith(`html:${p}:`)) return true;
				const catM = /^\/c\/([^/]+)$/.exec(p);
				if (catM && key.startsWith(`feed:cat:${catM[1]}:`)) return true;
			}
			return false;
		});
		return { cleared: paths.length };
	}

	return {
		handleRequest,
		invalidate,
		stats: () => ({
			pages: pageCache.size,
			sitemaps: sitemapCache.size,
			meta: metaCache.size
		})
	};
}
