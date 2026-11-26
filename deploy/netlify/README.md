# Netlify Edge Functions — Montada SEO

Serves the static SvelteKit build (`build/`) with a Netlify Edge Function that renders crawler-complete HTML, dynamic `/robots.txt`, `/sitemap.xml`, `/feed.xml`, `/<indexnow_key>.txt`, and real HTTP `404` / `301` responses.

## Setup

1. Copy `deploy/netlify/netlify/edge-functions/seo.js` to `netlify/edge-functions/seo.js` (and update the import to `../../scripts/seo/runtime.mjs`) and copy `deploy/netlify/netlify.toml` to the repository root.
2. Set `PUBLIC_URL`, `DMART_URL`, `PUBLIC_DMART_URL`, and `SPACE` in your Netlify site environment variables (your DMART instance must be reachable from Netlify over HTTPS).
3. Deploy with `netlify deploy --prod`.
4. Open **Admin › Settings › Search engine health check** and click **Run checks** to verify.
