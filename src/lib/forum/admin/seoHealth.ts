/*
 * Live SEO health probes run from the admin's browser inside Admin › Settings › SEO Health.
 * Tests the actual live domain responses (HTTPS/canonical, public visibility, robots.txt,
 * sitemap.xml, non-JS thread HTML + JSON-LD, 404 vs soft-404, RSS feed, IndexNow key file).
 */
import { normalizeOrigin } from '$lib/model/seo';
import type { ForumSettings } from '$lib/model/types';
import { isFeedType } from '$lib/seo/feeds.svelte';

export type CheckSeverity = 'pass' | 'warn' | 'fail';

export interface HealthCheckResult {
	id:
		| 'origin'
		| 'visibility'
		| 'robots'
		| 'sitemap'
		| 'thread_html'
		| 'not_found'
		| 'feed'
		| 'indexnow';
	severity: CheckSeverity;
	detailKey: string;
	values?: Record<string, string>;
}

export interface HealthProbeInput {
	origin: string;
	settings: ForumSettings;
	/** Sample public thread path (e.g. `/t/general/abc`) if one exists, else null. */
	sampleThreadPath: string | null;
	fetchFn?: typeof fetch;
}

/** Runs all live SEO health checks against `origin`. Never throws. */
export async function runSeoHealthChecks(input: HealthProbeInput): Promise<HealthCheckResult[]> {
	const doFetch = input.fetchFn ?? fetch;
	const origin = input.origin.replace(/\/+$/, '');
	const seo = input.settings.seo;
	const requireLogin = input.settings.access.require_login_to_read;
	const allowIndexing = seo?.allow_indexing !== false;
	const results: HealthCheckResult[] = [];

	// 1. HTTPS & canonical origin match
	const configured = normalizeOrigin(seo?.public_url);
	const isHttps = origin.startsWith('https://');
	if (!isHttps) {
		results.push({
			id: 'origin',
			severity: 'warn',
			detailKey: 'seo.check_origin_http',
			values: { origin }
		});
	} else if (configured && configured !== origin) {
		results.push({
			id: 'origin',
			severity: 'warn',
			detailKey: 'seo.check_origin_mismatch',
			values: { configured, origin }
		});
	} else if (!configured) {
		results.push({
			id: 'origin',
			severity: 'warn',
			detailKey: 'seo.check_origin_unset',
			values: { origin }
		});
	} else {
		results.push({
			id: 'origin',
			severity: 'pass',
			detailKey: 'seo.check_origin_ok',
			values: { origin: configured }
		});
	}

	// 2. Public visibility
	if (requireLogin) {
		results.push({
			id: 'visibility',
			severity: 'warn',
			detailKey: 'seo.check_vis_login'
		});
	} else if (!allowIndexing) {
		results.push({
			id: 'visibility',
			severity: 'warn',
			detailKey: 'seo.check_vis_off'
		});
	} else {
		results.push({
			id: 'visibility',
			severity: 'pass',
			detailKey: 'seo.check_vis_ok'
		});
	}

	const get = async (
		path: string
	): Promise<{ status: number; type: string; text: string } | null> => {
		try {
			const res = await doFetch(`${origin}${path}`, {
				method: 'GET',
				cache: 'no-store',
				credentials: 'omit'
			});
			const text = await res.text();
			return { status: res.status, type: res.headers.get('content-type') ?? '', text };
		} catch {
			return null;
		}
	};

	// 3. /robots.txt
	const robots = await get('/robots.txt');
	if (!robots || robots.status !== 200) {
		results.push({
			id: 'robots',
			severity: 'fail',
			detailKey: 'seo.check_robots_missing'
		});
	} else if (!requireLogin && allowIndexing) {
		const hasDisallowAll = /^Disallow:\s*\/\s*$/m.test(robots.text);
		const hasSitemap = /^Sitemap:\s*https?:\/\//im.test(robots.text);
		if (hasDisallowAll) {
			results.push({
				id: 'robots',
				severity: 'fail',
				detailKey: 'seo.check_robots_blocked'
			});
		} else if (!hasSitemap) {
			results.push({
				id: 'robots',
				severity: 'warn',
				detailKey: 'seo.check_robots_no_sitemap'
			});
		} else {
			results.push({
				id: 'robots',
				severity: 'pass',
				detailKey: 'seo.check_robots_ok'
			});
		}
	} else {
		results.push({
			id: 'robots',
			severity: /^Disallow:\s*\/\s*$/m.test(robots.text) ? 'pass' : 'warn',
			detailKey: /^Disallow:\s*\/\s*$/m.test(robots.text)
				? 'seo.check_robots_closed_ok'
				: 'seo.check_robots_closed_open'
		});
	}

	// 4. /sitemap.xml
	const sitemap = await get('/sitemap.xml');
	if (!sitemap || sitemap.status !== 200) {
		results.push({
			id: 'sitemap',
			severity: 'fail',
			detailKey: 'seo.check_sitemap_missing'
		});
	} else if (/<html\b/i.test(sitemap.text) || !/<(urlset|sitemapindex)\b/i.test(sitemap.text)) {
		results.push({
			id: 'sitemap',
			severity: 'fail',
			detailKey: 'seo.check_sitemap_html'
		});
	} else {
		const urlCount = (sitemap.text.match(/<(?:url|sitemap)>/g) ?? []).length;
		if (urlCount === 0 && !requireLogin && allowIndexing) {
			results.push({
				id: 'sitemap',
				severity: 'warn',
				detailKey: 'seo.check_sitemap_empty'
			});
		} else {
			results.push({
				id: 'sitemap',
				severity: 'pass',
				detailKey: 'seo.check_sitemap_ok',
				values: { count: String(urlCount) }
			});
		}
	}

	// 5. Sample public thread raw HTML (without running JS)
	if (!input.sampleThreadPath) {
		results.push({
			id: 'thread_html',
			severity: 'warn',
			detailKey: 'seo.check_thread_none'
		});
	} else {
		const raw = await get(input.sampleThreadPath);
		if (!raw || raw.status !== 200) {
			results.push({
				id: 'thread_html',
				severity: 'fail',
				detailKey: 'seo.check_thread_status',
				values: { status: String(raw?.status ?? 0) }
			});
		} else {
			const hasSnap = raw.text.includes('id="seo-snapshot"');
			const hasLd = raw.text.includes('application/ld+json');
			const hasTitle = /<title[^>]*>[^<]+<\/title>/i.test(raw.text);
			if (hasSnap && hasLd && hasTitle) {
				results.push({
					id: 'thread_html',
					severity: 'pass',
					detailKey: 'seo.check_thread_ok',
					values: { path: input.sampleThreadPath }
				});
			} else {
				results.push({
					id: 'thread_html',
					severity: 'fail',
					detailKey: 'seo.check_thread_shell'
				});
			}
		}
	}

	// 6. Real HTTP 404 vs Soft 404
	const missing = await get('/t/__seo_probe__/missing_404_check');
	if (!missing) {
		results.push({
			id: 'not_found',
			severity: 'warn',
			detailKey: 'seo.check_404_unreachable'
		});
	} else if (missing.status === 404) {
		results.push({
			id: 'not_found',
			severity: 'pass',
			detailKey: 'seo.check_404_ok'
		});
	} else {
		results.push({
			id: 'not_found',
			severity: 'warn',
			detailKey: 'seo.check_404_soft',
			values: { status: String(missing.status) }
		});
	}

	// 7. /feed.xml
	const feed = await get('/feed.xml');
	if (!feed || feed.status !== 200 || !isFeedType(feed.type) || !/<rss\b/i.test(feed.text)) {
		results.push({
			id: 'feed',
			severity: !requireLogin && allowIndexing ? 'warn' : 'pass',
			detailKey:
				!requireLogin && allowIndexing ? 'seo.check_feed_missing' : 'seo.check_feed_closed_ok'
		});
	} else {
		results.push({
			id: 'feed',
			severity: 'pass',
			detailKey: 'seo.check_feed_ok'
		});
	}

	// 8. IndexNow key file (only when enabled)
	if (seo?.indexnow?.enabled && seo.indexnow.key) {
		const key = seo.indexnow.key;
		const keyRes = await get(`/${key}.txt`);
		if (keyRes && keyRes.status === 200 && keyRes.text.trim() === key) {
			results.push({
				id: 'indexnow',
				severity: 'pass',
				detailKey: 'seo.check_indexnow_ok',
				values: { path: `/${key}.txt` }
			});
		} else {
			results.push({
				id: 'indexnow',
				severity: 'fail',
				detailKey: 'seo.check_indexnow_missing',
				values: { path: `/${key}.txt` }
			});
		}
	}

	return results;
}
