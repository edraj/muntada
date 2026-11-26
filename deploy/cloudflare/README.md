# Cloudflare Pages Functions — Montada SEO

Serves the static SvelteKit build (`build/`) with on-demand edge-rendered HTML snapshots, dynamic `/robots.txt`, `/sitemap.xml`, `/feed.xml`, `/<indexnow_key>.txt`, real HTTP `404` and `301` redirects, and `noindex` on private routes.

## Setup

1. Copy `deploy/cloudflare/functions/[[path]].js` to `functions/[[path]].js` (at the repository root) and update `import` path to `../scripts/seo/runtime.mjs`.
2. Copy `deploy/cloudflare/wrangler.toml` to the repository root and set `PUBLIC_URL`, `DMART_URL`, `PUBLIC_DMART_URL`, and `SPACE` (your DMART instance must be reachable from Cloudflare over HTTPS).
3. Build and deploy:
   ```bash
   npm run build
   npx wrangler pages deploy build
   ```
4. Open **Admin › Settings › Search engine health check** and click **Run checks** to verify.
