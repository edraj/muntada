/*
 * Search engine & thread-paging settings (stored on /settings/forum under `seo` and `threads`).
 * Pure rules: defaults, normalization, validation, and IndexNow key generation.
 * Shared constants (REPLY_PAGE_SIZES, DEFAULT_REPLIES_PER_PAGE, AI_CRAWLERS, etc.) come from
 * scripts/seo/head.mjs via $lib/seo/head so the app, generator, montada-serve and edge adapters
 * never disagree.
 */
import {
	CUSTOM_ROBOTS_MAX,
	DEFAULT_REPLIES_PER_PAGE,
	DEFAULT_TAG_MIN_THREADS,
	INDEXNOW_KEY_RE,
	REPLY_PAGE_SIZES,
	normalizeOrigin,
	repliesPerPage,
	sanitizeCustomRobots,
	type RepliesPerPage
} from '$lib/seo/head';

export {
	CUSTOM_ROBOTS_MAX,
	DEFAULT_REPLIES_PER_PAGE,
	DEFAULT_TAG_MIN_THREADS,
	INDEXNOW_KEY_RE,
	REPLY_PAGE_SIZES,
	normalizeOrigin,
	repliesPerPage,
	sanitizeCustomRobots,
	type RepliesPerPage
};

export type AiCrawlersPolicy = 'allow' | 'disallow';

export interface SeoVerification {
	google: string;
	bing: string;
	yandex: string;
}

export interface SeoIndexNow {
	enabled: boolean;
	key: string | null;
}

export interface SeoSettings {
	/** Canonical public site origin, e.g. "https://forum.example.com" (no trailing slash). */
	public_url: string | null;
	/** Master indexing switch (false => global noindex + Disallow: / + empty sitemap). */
	allow_indexing: boolean;
	/** Ownership verification meta tag tokens (public by design). */
	verification: SeoVerification;
	/** IndexNow automatic notifications (Bing, DuckDuckGo, Yandex, Seznam, Naver). */
	indexnow: SeoIndexNow;
	/** Index public tag pages once they have at least tag_min_threads public threads. */
	index_tags: boolean;
	tag_min_threads: number;
	/** Policy for AI training crawlers in robots.txt (GPTBot, CCBot, ClaudeBot, Google-Extended). */
	ai_crawlers: AiCrawlersPolicy;
	/** Optional extra lines appended to robots.txt (sanitized, max 2000 chars). */
	custom_robots: string;
}

export interface ThreadSettings {
	/** Top-level replies per numbered page (?page=N). Schema enum [10, 25, 50]. */
	replies_per_page: RepliesPerPage;
}

export const VERIFICATION_MAX = 128;
export const TAG_MIN_THREADS_MAX = 100;

export function defaultSeoSettings(publicUrl: string | null = null): SeoSettings {
	return {
		public_url: normalizeOrigin(publicUrl),
		allow_indexing: true,
		verification: { google: '', bing: '', yandex: '' },
		indexnow: { enabled: false, key: null },
		index_tags: true,
		tag_min_threads: DEFAULT_TAG_MIN_THREADS,
		ai_crawlers: 'allow',
		custom_robots: ''
	};
}

export function defaultThreadSettings(): ThreadSettings {
	return { replies_per_page: DEFAULT_REPLIES_PER_PAGE };
}

type Loose = Record<string, unknown>;
const loose = (v: unknown): Loose => (v && typeof v === 'object' ? (v as Loose) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Normalizes a stored `settings.seo` object (or fills defaults when absent). */
export function normalizeSeoSettings(raw: unknown): SeoSettings {
	const s = loose(raw);
	const v = loose(s.verification);
	const ix = loose(s.indexnow);
	const rawKey = str(ix.key);
	const minRaw = s.tag_min_threads;
	const tagMin =
		typeof minRaw === 'number' &&
		Number.isInteger(minRaw) &&
		minRaw >= 1 &&
		minRaw <= TAG_MIN_THREADS_MAX
			? minRaw
			: DEFAULT_TAG_MIN_THREADS;
	return {
		public_url: normalizeOrigin(s.public_url),
		allow_indexing: s.allow_indexing !== false,
		verification: {
			google: str(v.google).slice(0, VERIFICATION_MAX),
			bing: str(v.bing).slice(0, VERIFICATION_MAX),
			yandex: str(v.yandex).slice(0, VERIFICATION_MAX)
		},
		indexnow: {
			enabled: ix.enabled === true,
			key: INDEXNOW_KEY_RE.test(rawKey) ? rawKey : null
		},
		index_tags: s.index_tags !== false,
		tag_min_threads: tagMin,
		ai_crawlers: s.ai_crawlers === 'disallow' ? 'disallow' : 'allow',
		custom_robots: sanitizeCustomRobots(s.custom_robots)
	};
}

/** Normalizes `settings.threads` (missing or invalid reads as `{ replies_per_page: 50 }`). */
export function normalizeThreadSettings(raw: unknown): ThreadSettings {
	const r = loose(raw);
	return { replies_per_page: repliesPerPage({ threads: r }) };
}

/**
 * Validates `seo` before saving to `/settings/forum`. Returns i18n error keys under `seo.*`.
 */
export function seoErrors(s: SeoSettings | null | undefined): string[] {
	if (!s) return [];
	const errs: string[] = [];
	if (s.public_url !== null && s.public_url !== '' && !normalizeOrigin(s.public_url)) {
		errs.push('seo.err_public_url');
	}
	if (
		!Number.isInteger(s.tag_min_threads) ||
		s.tag_min_threads < 1 ||
		s.tag_min_threads > TAG_MIN_THREADS_MAX
	) {
		errs.push('seo.err_tag_min_threads');
	}
	if (s.ai_crawlers !== 'allow' && s.ai_crawlers !== 'disallow') {
		errs.push('seo.err_ai_crawlers');
	}
	if (typeof s.custom_robots === 'string' && s.custom_robots.length > CUSTOM_ROBOTS_MAX) {
		errs.push('seo.err_custom_robots');
	}
	for (const tok of [s.verification?.google, s.verification?.bing, s.verification?.yandex]) {
		if (typeof tok === 'string' && tok.length > VERIFICATION_MAX) {
			errs.push('seo.err_verification');
			break;
		}
	}
	if (s.indexnow?.enabled && (!s.indexnow.key || !INDEXNOW_KEY_RE.test(s.indexnow.key))) {
		errs.push('seo.err_indexnow_key');
	} else if (s.indexnow?.key && !INDEXNOW_KEY_RE.test(s.indexnow.key)) {
		errs.push('seo.err_indexnow_key');
	}
	return errs;
}

/** Validates `threads` before saving. */
export function threadSettingsErrors(t: ThreadSettings | null | undefined): string[] {
	if (!t) return [];
	return (REPLY_PAGE_SIZES as readonly number[]).includes(t.replies_per_page)
		? []
		: ['seo.err_replies_per_page'];
}

/** Generates a random 32-char lowercase hex IndexNow key (valid per IndexNow spec). */
export function generateIndexNowKey(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Canonical public origin to use for SEO links/tags, preferring `settings.seo.public_url`. */
export function canonicalOrigin(
	seo: SeoSettings | null | undefined,
	fallbackOrigin: string
): string {
	return normalizeOrigin(seo?.public_url) ?? fallbackOrigin.replace(/\/+$/, '');
}
