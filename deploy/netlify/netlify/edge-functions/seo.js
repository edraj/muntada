// Netlify Edge Functions adapter for Montada SEO (Deno Web-standard runtime).
// Reuses the zero-dependency runtime in scripts/seo/runtime.mjs.
import { createSeoRuntime } from '../../../scripts/seo/runtime.mjs';

const DYNAMIC_SEO_RE =
	/^\/(?:robots\.txt|sitemap\.xml|sitemaps\/[a-z0-9-]+\.xml|feed\.xml|c\/[^/]+\/feed\.xml|[A-Za-z0-9-]{8,128}\.txt)$/;

const STATIC_EXT_RE =
	/\.(?:js|mjs|css|map|png|jpe?g|webp|gif|avif|ico|svg|woff2?|ttf|webmanifest|json)$/i;

/** @type {ReturnType<typeof createSeoRuntime> | null} */
let runtime = null;

/** @param {string} key @param {string} fallback */
function readEnv(key, fallback = '') {
	const g = /** @type {any} */ (globalThis);
	return (g.Netlify?.env?.get?.(key) ?? g.Deno?.env?.get?.(key) ?? fallback).trim();
}

/** @param {URL} url */
function getRuntime(url) {
	if (!runtime) {
		runtime = createSeoRuntime({
			dmartUrl: readEnv('DMART_URL') || url.origin,
			space: readEnv('SPACE', 'montada'),
			publicUrl: readEnv('PUBLIC_URL') || null,
			publicDmartUrl: readEnv('PUBLIC_DMART_URL', '/api'),
			getIndexHtml: async () => {
				const res = await fetch(new URL('/index.html', url.origin));
				return res.text();
			}
		});
	}
	return runtime;
}

/**
 * @param {Request} request
 * @param {{ next: () => Promise<Response>, waitUntil?: (p: Promise<unknown>) => void }} context
 */
export default async function handler(request, context) {
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return context.next();
	}
	const url = new URL(request.url);
	const pathname = url.pathname;

	if (
		pathname.startsWith('/_app/') ||
		(STATIC_EXT_RE.test(pathname) && !DYNAMIC_SEO_RE.test(pathname))
	) {
		return context.next();
	}

	const rt = getRuntime(url);
	const out = await rt.handleRequest(url, { waitUntil: context.waitUntil });
	return new Response(request.method === 'HEAD' ? null : out.body, {
		status: out.status,
		headers: out.headers
	});
}
