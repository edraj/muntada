#!/usr/bin/env node
// @ts-check
/**
 * `montada-serve` — zero-dependency Node 22 HTTP server for Montada (recommended default hosting
 * mode). Serves the built SvelteKit SPA (`WEB_ROOT`) alongside on-demand cached crawler-complete
 * HTML snapshots, real HTTP 404 / 301 responses, dynamic `/robots.txt`, `/sitemap.xml` (+
 * `/sitemaps/<part>.xml`), `/feed.xml`, `/c/<cat>/feed.xml`, `/<indexnow_key>.txt`, dynamic
 * `/config.json`, and `POST /_seo/invalidate` for instant cache invalidation from `montada_seo`
 * (it takes `SEO_INVALIDATE_SECRET` when one is set; without one, only a request made on this
 * machine straight to montada-serve, never one passed on by a reverse proxy).
 *
 * Usage:
 *   PUBLIC_URL=https://forum.example.com DMART_URL=http://127.0.0.1:8383 SPACE=montada \
 *     node scripts/seo/server.mjs
 */
import { timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSeoRuntime } from './runtime.mjs';

const MIME = new Map([
	['.html', 'text/html; charset=utf-8'],
	['.js', 'application/javascript; charset=utf-8'],
	['.mjs', 'application/javascript; charset=utf-8'],
	['.css', 'text/css; charset=utf-8'],
	['.json', 'application/json; charset=utf-8'],
	['.webmanifest', 'application/manifest+json; charset=utf-8'],
	['.svg', 'image/svg+xml'],
	['.png', 'image/png'],
	['.jpg', 'image/jpeg'],
	['.jpeg', 'image/jpeg'],
	['.webp', 'image/webp'],
	['.gif', 'image/gif'],
	['.avif', 'image/avif'],
	['.ico', 'image/x-icon'],
	['.woff2', 'font/woff2'],
	['.woff', 'font/woff'],
	['.ttf', 'font/ttf'],
	['.txt', 'text/plain; charset=utf-8'],
	['.xml', 'application/xml; charset=utf-8']
]);

const MAX_INVALIDATE_BODY = 64 * 1024;

/**
 * @typedef {object} ServerConfig
 * @property {number} port
 * @property {string} host
 * @property {string} webRoot
 * @property {string} dmartUrl
 * @property {string | null} publicDmartUrl
 * @property {string} space
 * @property {string | null} publicUrl
 * @property {number} freshTtlMs
 * @property {number} staleTtlMs
 * @property {number} metaTtlMs
 * @property {number} sitemapTtlMs
 * @property {number} cacheMax
 * @property {number} maxSitemapThreads
 * @property {string | null} invalidateSecret
 * @property {boolean} dynamicConfigJson
 */

/** @param {string | undefined} raw @param {number} fallback */
function posInt(raw, fallback) {
	if (raw === undefined || raw === '') return fallback;
	const n = Number(raw);
	return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** @param {string} a @param {string} b */
function safeEqual(a, b) {
	const ba = Buffer.from(a);
	const bb = Buffer.from(b);
	if (ba.length !== bb.length) return false;
	return timingSafeEqual(ba, bb);
}

/** @param {string | undefined} addr */
function isLoopback(addr) {
	if (!addr) return false;
	return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

/**
 * Headers nginx, Caddy, Apache and other reverse proxies add to what they pass on. A request that
 * carries one came through a proxy, so its loopback address says nothing about who sent it.
 */
const PROXY_HEADERS = Object.freeze([
	'forwarded',
	'via',
	'x-forwarded-for',
	'x-forwarded-host',
	'x-forwarded-proto',
	'x-forwarded-server',
	'x-real-ip'
]);

/**
 * True for a request made on this machine straight to montada-serve: from a loopback address and
 * not passed on by a reverse proxy (a proxy on the same host connects from loopback for every
 * visitor).
 * @param {import('node:http').IncomingMessage} req
 */
function isDirectLocal(req) {
	if (!isLoopback(req.socket?.remoteAddress)) return false;
	return !PROXY_HEADERS.some((h) => req.headers[h] !== undefined);
}

/**
 * Parses CLI flags and environment variables, falling back to `<webRoot>/config.json` when
 * DMART_URL / PUBLIC_DMART_URL / SPACE are not provided.
 * @param {string[]} [argv]
 * @param {Record<string, string | undefined>} [env]
 * @returns {Promise<ServerConfig>}
 */
export async function loadServerConfig(argv = process.argv.slice(2), env = process.env) {
	/** @type {Record<string, string>} */
	const flags = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith('--')) continue;
		const eq = a.indexOf('=');
		if (eq > 0) {
			flags[a.slice(2, eq)] = a.slice(eq + 1);
		} else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
			flags[a.slice(2)] = argv[++i];
		} else {
			flags[a.slice(2)] = 'true';
		}
	}
	const webRoot = resolve(flags['web-root'] ?? env.WEB_ROOT ?? 'build');
	/** @type {{ dmartUrl?: string, space?: string } | null} */
	const appCfg = await readFile(join(webRoot, 'config.json'), 'utf8')
		.then((t) => JSON.parse(t))
		.catch(() => null);

	const envPublicDmart = flags['public-dmart-url'] ?? env.PUBLIC_DMART_URL ?? null;
	const envSpace = flags.space ?? env.SPACE ?? null;
	const publicUrl = flags.origin ?? env.PUBLIC_URL ?? null;
	const space = (envSpace ?? appCfg?.space ?? 'montada').trim();
	const publicDmartUrl = (envPublicDmart ?? appCfg?.dmartUrl ?? null)?.trim() || null;

	let dmartUrl = (flags['dmart-url'] ?? env.DMART_URL ?? '').trim();
	if (!dmartUrl) {
		if (publicDmartUrl && /^https?:\/\//i.test(publicDmartUrl)) {
			dmartUrl = publicDmartUrl;
		} else if (publicDmartUrl && publicUrl) {
			dmartUrl = new URL(publicDmartUrl, publicUrl).toString().replace(/\/+$/, '');
		} else {
			dmartUrl = 'http://127.0.0.1:8383';
		}
	}

	return {
		port: posInt(flags.port ?? env.PORT, 3000),
		host: flags.host ?? env.HOST ?? '0.0.0.0',
		webRoot,
		dmartUrl: dmartUrl.replace(/\/+$/, ''),
		publicDmartUrl: publicDmartUrl ? publicDmartUrl.replace(/\/+$/, '') : null,
		space,
		publicUrl: publicUrl ? publicUrl.replace(/\/+$/, '') : null,
		freshTtlMs: posInt(env.SEO_FRESH_TTL_MS, 60_000),
		staleTtlMs: posInt(env.SEO_STALE_TTL_MS, 600_000),
		metaTtlMs: posInt(env.SEO_META_TTL_MS, 30_000),
		sitemapTtlMs: posInt(env.SEO_SITEMAP_TTL_MS, 300_000),
		cacheMax: posInt(env.SEO_CACHE_MAX, 500),
		maxSitemapThreads: posInt(env.SEO_MAX_SITEMAP_THREADS, 10_000),
		invalidateSecret:
			(flags['invalidate-secret'] ?? env.SEO_INVALIDATE_SECRET ?? '').trim() || null,
		dynamicConfigJson: Boolean(envPublicDmart || envSpace)
	};
}

/**
 * Reads request body up to `maxBytes`.
 * @param {import('node:http').IncomingMessage} req
 * @param {number} maxBytes
 * @returns {Promise<string>}
 */
function readBody(req, maxBytes) {
	return new Promise((resolveBody, reject) => {
		let size = 0;
		/** @type {Buffer[]} */
		const chunks = [];
		req.on('data', (chunk) => {
			size += chunk.length;
			if (size > maxBytes) {
				reject(new Error('payload_too_large'));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
		req.on('error', reject);
	});
}

/**
 * Derives request URL safely from headers (never throws on malformed Host).
 * @param {import('node:http').IncomingMessage} req
 * @param {string | null} fallbackOrigin
 */
function requestUrl(req, fallbackOrigin) {
	const rawProto = String(req.headers['x-forwarded-proto'] ?? '')
		.split(',')[0]
		.trim()
		.toLowerCase();
	const proto = rawProto === 'https' || rawProto === 'http' ? rawProto : 'http';
	const rawHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
		.split(',')[0]
		.trim();
	const base =
		rawHost && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)
			? `${proto}://${rawHost}`
			: fallbackOrigin || 'http://127.0.0.1';
	try {
		return new URL(req.url || '/', base);
	} catch {
		return new URL('/', base);
	}
}

/**
 * Resolves a static file inside `webRoot` if it exists and is a regular file (preventing path
 * traversal and never matching `/`, `/index.html`, or `/robots.txt`).
 * @param {string} webRoot
 * @param {string} pathname
 * @returns {Promise<{ filePath: string, size: number } | null>}
 */
async function findStaticFile(webRoot, pathname) {
	if (pathname === '/' || pathname === '/index.html' || pathname === '/robots.txt') return null;
	let decoded;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return null;
	}
	if (decoded.includes('\0') || decoded.includes('\\')) return null;
	const root = resolve(webRoot);
	const target = resolve(root, '.' + decoded);
	if (target !== root && !target.startsWith(root + sep)) return null;
	try {
		const info = await stat(target);
		if (!info.isFile()) return null;
		return { filePath: target, size: info.size };
	} catch {
		return null;
	}
}

/**
 * Builds the Node HTTP request handler + runtime handle (for production server and unit tests).
 * @param {Partial<ServerConfig> & { dmartUrl: string, space: string, webRoot: string, fetch?: typeof fetch, now?: () => number, sleep?: (ms: number) => Promise<void>, getIndexHtml?: () => Promise<string>, sitemapInlineMax?: number, sitemapChunkMax?: number }} opts
 */
export function createSeoHandler(opts) {
	const webRoot = resolve(opts.webRoot);
	const getIndexHtml = opts.getIndexHtml ?? (() => readFile(join(webRoot, 'index.html'), 'utf8'));

	const runtime = createSeoRuntime({
		dmartUrl: opts.dmartUrl,
		space: opts.space,
		publicUrl: opts.publicUrl ?? null,
		publicDmartUrl: opts.publicDmartUrl ?? null,
		getIndexHtml,
		freshTtlMs: opts.freshTtlMs,
		staleTtlMs: opts.staleTtlMs,
		metaTtlMs: opts.metaTtlMs,
		sitemapTtlMs: opts.sitemapTtlMs,
		cacheMax: opts.cacheMax,
		maxSitemapThreads: opts.maxSitemapThreads,
		sitemapInlineMax: opts.sitemapInlineMax,
		sitemapChunkMax: opts.sitemapChunkMax,
		fetch: opts.fetch,
		now: opts.now,
		sleep: opts.sleep
	});

	/**
	 * @param {import('node:http').IncomingMessage} req
	 * @param {import('node:http').ServerResponse} res
	 */
	async function handler(req, res) {
		const method = (req.method ?? 'GET').toUpperCase();
		const url = requestUrl(req, opts.publicUrl ?? null);
		const pathname = url.pathname || '/';

		// 1. Health endpoint for container / orchestrator probes
		if (pathname === '/_seo/health' && (method === 'GET' || method === 'HEAD')) {
			const payload = JSON.stringify({ ok: true, cache: runtime.stats() });
			res.writeHead(200, {
				'content-type': 'application/json; charset=utf-8',
				'cache-control': 'no-store',
				'content-length': String(Buffer.byteLength(payload))
			});
			res.end(method === 'HEAD' ? undefined : payload);
			return;
		}

		// 2. Cache invalidation endpoint (called by montada_seo plugin)
		if (pathname === '/_seo/invalidate') {
			if (method !== 'POST') {
				res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'POST' });
				res.end('Method Not Allowed\n');
				return;
			}
			const secret = opts.invalidateSecret ?? null;
			if (secret) {
				const header = String(req.headers['x-seo-secret'] ?? '');
				const auth = String(req.headers.authorization ?? '');
				const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
				if (!safeEqual(header, secret) && !safeEqual(bearer, secret)) {
					res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' });
					res.end(JSON.stringify({ error: 'unauthorized' }));
					return;
				}
			} else if (!isDirectLocal(req)) {
				res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
				res.end(JSON.stringify({ error: 'loopback_only' }));
				return;
			}
			let payload = {};
			try {
				const raw = await readBody(req, MAX_INVALIDATE_BODY);
				if (raw.trim()) payload = JSON.parse(raw);
			} catch (e) {
				const tooLarge = /** @type {Error} */ (e).message === 'payload_too_large';
				res.writeHead(tooLarge ? 413 : 400, { 'content-type': 'application/json; charset=utf-8' });
				res.end(JSON.stringify({ error: tooLarge ? 'payload_too_large' : 'invalid_json' }));
				return;
			}
			const result = runtime.invalidate(payload);
			const body = JSON.stringify({ ok: true, ...result });
			res.writeHead(200, {
				'content-type': 'application/json; charset=utf-8',
				'cache-control': 'no-store'
			});
			res.end(body);
			return;
		}

		if (method !== 'GET' && method !== 'HEAD') {
			res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD' });
			res.end('Method Not Allowed\n');
			return;
		}

		// 3. Dynamic /config.json (lets one Docker image serve any DMART_URL / SPACE)
		if (pathname === '/config.json' && opts.dynamicConfigJson) {
			const cfg = JSON.stringify(
				{
					dmartUrl: opts.publicDmartUrl ?? '/api',
					space: opts.space
				},
				null,
				2
			);
			res.writeHead(200, {
				'content-type': 'application/json; charset=utf-8',
				'cache-control': 'no-cache',
				'content-length': String(Buffer.byteLength(cfg))
			});
			res.end(method === 'HEAD' ? undefined : cfg);
			return;
		}

		// 4. Always-dynamic SEO endpoints (never shadowed by static files on disk)
		const isDynamicSeo =
			pathname === '/robots.txt' ||
			pathname === '/sitemap.xml' ||
			/^\/sitemaps\/[a-z0-9-]+\.xml$/.test(pathname) ||
			pathname === '/feed.xml' ||
			/^\/c\/[^/]+\/feed\.xml$/.test(pathname);

		// 5. Static files from WEB_ROOT (immutable chunks, icons, manifest, config.json, etc.)
		if (!isDynamicSeo) {
			const found = await findStaticFile(webRoot, pathname);
			if (found) {
				const buf = method === 'HEAD' ? null : await readFile(found.filePath);
				const mime = MIME.get(extname(found.filePath).toLowerCase()) ?? 'application/octet-stream';
				const immutable = pathname.startsWith('/_app/immutable/');
				res.writeHead(200, {
					'content-type': mime,
					'content-length': String(found.size),
					'cache-control': immutable
						? 'public, max-age=31536000, immutable'
						: pathname === '/config.json'
							? 'no-cache'
							: 'public, max-age=3600'
				});
				res.end(buf ?? undefined);
				return;
			}
		}

		// 6. SEO runtime (public SSR HTML, 301 redirects, real 404, private noindex, robots, sitemap, RSS, IndexNow key)
		const out = await runtime.handleRequest(url);
		const headers = { ...out.headers };
		const bodyBuf = Buffer.from(out.body, 'utf8');
		headers['content-length'] = String(bodyBuf.length);
		res.writeHead(out.status, headers);
		res.end(method === 'HEAD' ? undefined : bodyBuf);
	}

	return { handler, runtime };
}

/**
 * Starts the HTTP server with graceful shutdown handling.
 * @param {ServerConfig} cfg
 */
export async function startServer(cfg) {
	const { handler, runtime } = createSeoHandler(cfg);
	const server = createServer((req, res) => {
		handler(req, res).catch((err) => {
			console.error('montada-serve error:', err);
			if (!res.headersSent) {
				res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
			}
			res.end('Internal Server Error\n');
		});
	});
	await new Promise((resolveListen, rejectListen) => {
		server.once('error', rejectListen);
		server.listen(cfg.port, cfg.host, () => {
			server.off('error', rejectListen);
			resolveListen(undefined);
		});
	});
	return { server, runtime };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	const cfg = await loadServerConfig();
	const { server } = await startServer(cfg);
	console.log(
		`montada-serve listening on http://${cfg.host}:${cfg.port} ` +
			`(space=${cfg.space}, dmart=${cfg.dmartUrl}, webRoot=${cfg.webRoot})`
	);
	const shutdown = () => {
		server.close(() => process.exit(0));
		setTimeout(() => process.exit(0), 5000).unref();
	};
	process.on('SIGINT', shutdown);
	process.on('SIGTERM', shutdown);
}
