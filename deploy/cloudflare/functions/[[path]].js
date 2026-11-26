// Cloudflare Pages Functions adapter for Montada SEO.
// Reuses the zero-dependency runtime in scripts/seo/runtime.mjs.
// Copy this `functions/` directory to your repository root (or deploy with wrangler) and set
// DMART_URL, PUBLIC_DMART_URL, PUBLIC_URL, and SPACE in wrangler.toml or Pages env vars.
import { createSeoRuntime } from '../../../scripts/seo/runtime.mjs';

const DYNAMIC_SEO_RE =
	/^\/(?:robots\.txt|sitemap\.xml|sitemaps\/[a-z0-9-]+\.xml|feed\.xml|c\/[^/]+\/feed\.xml|[A-Za-z0-9-]{8,128}\.txt)$/;

const STATIC_EXT_RE =
	/\.(?:js|mjs|css|map|png|jpe?g|webp|gif|avif|ico|svg|woff2?|ttf|webmanifest|json)$/i;

/** @type {ReturnType<typeof createSeoRuntime> | null} */
let runtime = null;
let runtimeKey = '';

/**
 * @param {{ env: Record<string, string | undefined>, ASSETS: { fetch: typeof fetch } }} ctx
 * @param {URL} url
 */
function getRuntime(ctx, url) {
	const dmartUrl = (ctx.env.DMART_URL || '').trim();
	const space = (ctx.env.SPACE || 'montada').trim();
	const publicUrl = (ctx.env.PUBLIC_URL || '').trim() || null;
	const publicDmartUrl = (ctx.env.PUBLIC_DMART_URL || '/api').trim();
	const key = `${dmartUrl}|${space}|${publicUrl ?? ''}|${publicDmartUrl}`;
	if (!runtime || runtimeKey !== key) {
		runtimeKey = key;
		runtime = createSeoRuntime({
			dmartUrl: dmartUrl || url.origin,
			space,
			publicUrl,
			publicDmartUrl,
			getIndexHtml: async () => {
				const res = await ctx.ASSETS.fetch(new URL('/index.html', url.origin));
				return res.text();
			}
		});
	}
	return runtime;
}

/** @param {any} context */
export async function onRequest(context) {
	const { request, env, waitUntil } = context;
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return context.next();
	}
	const url = new URL(request.url);
	const pathname = url.pathname;

	// Let Cloudflare Pages serve static assets directly
	if (
		pathname.startsWith('/_app/') ||
		(STATIC_EXT_RE.test(pathname) && !DYNAMIC_SEO_RE.test(pathname))
	) {
		return context.next();
	}

	const rt = getRuntime({ env, ASSETS: env.ASSETS }, url);
	const out = await rt.handleRequest(url, { waitUntil });
	return new Response(request.method === 'HEAD' ? null : out.body, {
		status: out.status,
		headers: out.headers
	});
}
