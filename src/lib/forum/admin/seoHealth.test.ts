import { describe, expect, it } from 'vitest';
import { defaultSettings } from '$lib/model/defaults';
import { runSeoHealthChecks } from './seoHealth';

function mockFetch(routes: Record<string, { status: number; type?: string; body?: string }>) {
	return (async (input: string | URL) => {
		const url = new URL(String(input));
		const hit = routes[url.pathname] ?? { status: 404, type: 'text/plain', body: 'Not Found' };
		return new Response(hit.body ?? '', {
			status: hit.status,
			headers: { 'content-type': hit.type ?? 'text/plain' }
		});
	}) as unknown as typeof fetch;
}

describe('runSeoHealthChecks', () => {
	it('reports all checks passing against a healthy HTTPS montada-serve setup', async () => {
		const settings = defaultSettings({
			name: { en: 'Montada' },
			locale: 'en',
			preset: 'daftar',
			publicUrl: 'https://forum.example'
		});
		settings.seo = {
			...settings.seo!,
			indexnow: { enabled: true, key: 'abcdef1234567890' }
		};
		const results = await runSeoHealthChecks({
			origin: 'https://forum.example',
			settings,
			sampleThreadPath: '/t/general/welcome',
			fetchFn: mockFetch({
				'/robots.txt': {
					status: 200,
					type: 'text/plain',
					body: 'User-agent: *\nAllow: /\nSitemap: https://forum.example/sitemap.xml\n'
				},
				'/sitemap.xml': {
					status: 200,
					type: 'application/xml',
					body: '<?xml version="1.0"?><urlset><url><loc>https://forum.example/</loc></url></urlset>'
				},
				'/t/general/welcome': {
					status: 200,
					type: 'text/html',
					body:
						'<html><head><title>Welcome · Montada</title><link data-seo rel="canonical" href="https://forum.example/t/general/welcome" />' +
						'<script data-seo type="application/ld+json">{"@type":"DiscussionForumPosting"}</script></head>' +
						'<body><div id="seo-snapshot"><h1>Welcome</h1></div></body></html>'
				},
				'/feed.xml': {
					status: 200,
					type: 'application/rss+xml',
					body: '<rss version="2.0"><channel></channel></rss>'
				},
				'/abcdef1234567890.txt': {
					status: 200,
					type: 'text/plain',
					body: 'abcdef1234567890\n'
				}
			})
		});
		const byId = Object.fromEntries(results.map((r) => [r.id, r]));
		expect(byId.origin.severity).toBe('pass');
		expect(byId.visibility.severity).toBe('pass');
		expect(byId.robots.severity).toBe('pass');
		expect(byId.sitemap.severity).toBe('pass');
		expect(byId.thread_html.severity).toBe('pass');
		expect(byId.not_found.severity).toBe('pass');
		expect(byId.feed.severity).toBe('pass');
		expect(byId.indexnow.severity).toBe('pass');
	});

	it('flags plain SPA hosting (no sitemap, no SSR HTML, soft 404, HTTP)', async () => {
		const settings = defaultSettings({ name: { en: 'Montada' }, locale: 'en', preset: 'daftar' });
		const spa =
			'<!doctype html><html><head><title>Montada</title></head><body><div id="app"></div></body></html>';
		const results = await runSeoHealthChecks({
			origin: 'http://localhost:4173',
			settings,
			sampleThreadPath: '/t/general/welcome',
			fetchFn: (async (input: string | URL) => {
				const p = new URL(String(input)).pathname;
				if (p === '/robots.txt') {
					return new Response('User-agent: *\nAllow: /\nDisallow: /admin\n', {
						status: 200,
						headers: { 'content-type': 'text/plain' }
					});
				}
				// Plain SPA returns 200 index.html for everything (soft 404!)
				return new Response(spa, { status: 200, headers: { 'content-type': 'text/html' } });
			}) as unknown as typeof fetch
		});
		const byId = Object.fromEntries(results.map((r) => [r.id, r]));
		expect(byId.origin.severity).toBe('warn');
		expect(byId.robots.severity).toBe('warn');
		expect(byId.sitemap.severity).toBe('fail');
		expect(byId.thread_html.severity).toBe('fail');
		expect(byId.not_found.severity).toBe('warn');
		expect(byId.feed.severity).toBe('warn');
		expect(byId.indexnow).toBeUndefined();
	});

	it('reports visibility warn and sitemapindex pass cleanly', async () => {
		const settings = defaultSettings({
			name: { en: 'Montada' },
			locale: 'en',
			preset: 'daftar',
			publicUrl: 'https://forum.example'
		});
		settings.seo = { ...settings.seo!, allow_indexing: false };
		const results = await runSeoHealthChecks({
			origin: 'https://forum.example',
			settings,
			sampleThreadPath: null,
			fetchFn: mockFetch({
				'/robots.txt': { status: 200, type: 'text/plain', body: 'User-agent: *\nDisallow: /\n' },
				'/sitemap.xml': {
					status: 200,
					type: 'application/xml',
					body: '<sitemapindex><sitemap><loc>https://forum.example/sitemaps/core.xml</loc></sitemap></sitemapindex>'
				}
			})
		});
		const byId = Object.fromEntries(results.map((r) => [r.id, r]));
		expect(byId.visibility.severity).toBe('warn');
		expect(byId.visibility.detailKey).toBe('seo.check_vis_off');
		expect(byId.robots.severity).toBe('pass');
		expect(byId.robots.detailKey).toBe('seo.check_robots_closed_ok');
		expect(byId.sitemap.severity).toBe('pass');
		expect(byId.thread_html.severity).toBe('warn');
	});
});
