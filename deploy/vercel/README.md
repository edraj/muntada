# Vercel — Montada SEO

Serves the static SvelteKit build (`build/`) with a Node 22 function at `/api/seo` that renders crawler-complete HTML, dynamic `/robots.txt`, `/sitemap.xml`, `/feed.xml`, `/<indexnow_key>.txt`, and real HTTP `404` / `301` responses.

## Setup

1. Copy `deploy/vercel/api/seo.js` to `api/seo.js` (and update the import to `../scripts/seo/runtime.mjs`) and copy `deploy/vercel/vercel.json` to the repository root.
2. In your Vercel project settings, set `PUBLIC_URL`, `DMART_URL`, `PUBLIC_DMART_URL`, and `SPACE` (your DMART instance must be reachable from Vercel over HTTPS).
3. Deploy with `vercel --prod` (or push to your connected Git repository).
4. Open **Admin › Settings › Search engine health check** and click **Run checks** to verify.
