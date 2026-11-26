import { describe, expect, it } from 'vitest';
import {
	CUSTOM_ROBOTS_MAX,
	DEFAULT_REPLIES_PER_PAGE,
	REPLY_PAGE_SIZES,
	canonicalOrigin,
	defaultSeoSettings,
	defaultThreadSettings,
	generateIndexNowKey,
	normalizeOrigin,
	normalizeSeoSettings,
	normalizeThreadSettings,
	repliesPerPage,
	seoErrors,
	threadSettingsErrors
} from './seo';
import { HOSTING_TARGETS, renderHostingConfig } from '$lib/seo/templates';

describe('SEO & thread pagination model', () => {
	it('normalizes origins strictly', () => {
		expect(normalizeOrigin('https://forum.example.com/')).toBe('https://forum.example.com');
		expect(normalizeOrigin('http://localhost:4173')).toBe('http://localhost:4173');
		expect(normalizeOrigin('https://forum.example.com/subpath')).toBeNull();
		expect(normalizeOrigin('https://forum.example.com?a=1')).toBeNull();
		expect(normalizeOrigin('ftp://forum.example.com')).toBeNull();
		expect(normalizeOrigin('javascript:alert(1)')).toBeNull();
		expect(normalizeOrigin('')).toBeNull();
	});

	it('normalizes missing or invalid replies_per_page to 50', () => {
		expect(DEFAULT_REPLIES_PER_PAGE).toBe(50);
		expect(REPLY_PAGE_SIZES).toEqual([10, 25, 50]);
		expect(repliesPerPage(null)).toBe(50);
		expect(repliesPerPage({})).toBe(50);
		expect(repliesPerPage({ threads: { replies_per_page: 20 } })).toBe(50);
		expect(repliesPerPage({ threads: { replies_per_page: 10 } })).toBe(10);
		expect(repliesPerPage({ threads: { replies_per_page: 25 } })).toBe(25);
		expect(repliesPerPage({ threads: { replies_per_page: 50 } })).toBe(50);
		expect(normalizeThreadSettings(undefined)).toEqual(defaultThreadSettings());
		expect(normalizeThreadSettings({ replies_per_page: 99 as never })).toEqual({
			replies_per_page: 50
		});
	});

	it('normalizes SEO settings with safe defaults', () => {
		const d = defaultSeoSettings('https://forum.example.com/');
		expect(d.public_url).toBe('https://forum.example.com');
		expect(d.allow_indexing).toBe(true);
		expect(d.index_tags).toBe(true);
		expect(d.tag_min_threads).toBe(2);
		expect(d.ai_crawlers).toBe('allow');
		expect(d.indexnow).toEqual({ enabled: false, key: null });

		const n = normalizeSeoSettings({
			public_url: 'not-a-url',
			allow_indexing: false,
			tag_min_threads: 0,
			ai_crawlers: 'bogus' as never,
			indexnow: { enabled: true, key: 'bad key!' },
			custom_robots: 'Disallow: /foo\r\nUser-agent: BadBot\0'
		});
		expect(n.public_url).toBeNull();
		expect(n.allow_indexing).toBe(false);
		expect(n.tag_min_threads).toBe(2);
		expect(n.ai_crawlers).toBe('allow');
		expect(n.indexnow).toEqual({ enabled: true, key: null });
		expect(n.custom_robots).toBe('Disallow: /foo\nUser-agent: BadBot');
	});

	it('validates SEO and thread settings errors', () => {
		expect(seoErrors(defaultSeoSettings('https://forum.example.com'))).toEqual([]);
		expect(seoErrors({ ...defaultSeoSettings(), public_url: 'https://a.com/path' })).toContain(
			'seo.err_public_url'
		);
		expect(seoErrors({ ...defaultSeoSettings(), tag_min_threads: 0 })).toContain(
			'seo.err_tag_min_threads'
		);
		expect(
			seoErrors({ ...defaultSeoSettings(), custom_robots: 'x'.repeat(CUSTOM_ROBOTS_MAX + 1) })
		).toContain('seo.err_custom_robots');
		expect(
			seoErrors({ ...defaultSeoSettings(), indexnow: { enabled: true, key: 'short' } })
		).toContain('seo.err_indexnow_key');
		expect(
			seoErrors({
				...defaultSeoSettings(),
				indexnow: { enabled: true, key: generateIndexNowKey() }
			})
		).toEqual([]);
		expect(threadSettingsErrors({ replies_per_page: 25 })).toEqual([]);
		expect(threadSettingsErrors({ replies_per_page: 20 as never })).toEqual([
			'seo.err_replies_per_page'
		]);
	});

	it('resolves canonicalOrigin preferring configured public_url', () => {
		expect(
			canonicalOrigin(defaultSeoSettings('https://canonical.example'), 'http://localhost:4173')
		).toBe('https://canonical.example');
		expect(canonicalOrigin(defaultSeoSettings(null), 'http://localhost:4173/')).toBe(
			'http://localhost:4173'
		);
	});

	it('generates valid IndexNow keys and hosting configs for every target', () => {
		const k = generateIndexNowKey();
		expect(k).toMatch(/^[a-f0-9]{32}$/);
		for (const target of HOSTING_TARGETS) {
			const out = renderHostingConfig(target, {
				origin: 'https://myforum.example',
				dmartUrl: 'http://127.0.0.1:8383',
				publicDmartUrl: '/api',
				space: 'myspace'
			});
			expect(out.filename).toBeTruthy();
			expect(out.content).toContain('myforum.example');
			if (
				target === 'docker' ||
				target === 'cloudflare' ||
				target === 'vercel' ||
				target === 'netlify'
			) {
				expect(out.content).toContain('myspace');
			}
		}
	});

	it('has every reverse-proxy config refuse the cache invalidation endpoint from outside', () => {
		const p = { origin: 'https://myforum.example', dmartUrl: 'http://127.0.0.1:8383', space: 's' };
		expect(renderHostingConfig('nginx', p).content).toMatch(
			/location = \/_seo\/invalidate \{\s*return 404;\s*\}/
		);
		expect(renderHostingConfig('caddy', p).content).toMatch(
			/handle \/_seo\/invalidate \{\s*respond 404\s*\}/
		);
		expect(renderHostingConfig('apache', p).content).toMatch(
			/<Location "\/_seo\/invalidate">\s*Require all denied\s*<\/Location>/
		);
	});
});
