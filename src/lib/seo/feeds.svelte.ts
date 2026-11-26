import { FEED_PATH } from './head';

/**
 * Whether the site serves the RSS feeds the snapshot generator writes (scripts/seo/feed.mjs).
 * Only a server set up for them does: elsewhere (no generator, `vite preview`, a plain SPA
 * fallback) `/feed.xml` is a 404, or the app's own index.html with a 200. So one `HEAD /feed.xml`
 * a session decides it: served with an XML type, the home page and public categories name their
 * feeds (SeoHead) and a category page shows its feed's link (FeedLink); anything else, they
 * don't. It is a same-origin static file: no dmart request, nothing against dmart's `/public`
 * limit. Asked only by a page that would name a feed, and once: the answer is kept for the tab
 * (sessionStorage), so later pages and reloads ask nothing.
 */

/** The session's answer: '1' served, '0' not. */
export const FEEDS_KEY = 'montada.feeds';

/** A response's media type is XML (`application/rss+xml`, or nginx's stock `text/xml`, …). */
export function isFeedType(contentType: string | null): boolean {
	const type = (contentType ?? '').split(';')[0].trim().toLowerCase();
	return /^[a-z]+\/([a-z0-9.+-]+\+)?xml$/.test(type);
}

/** The storage the answer is kept in, or null where the browser refuses it. */
function sessionStore(): Storage | null {
	try {
		return typeof sessionStorage === 'undefined' ? null : sessionStorage;
	} catch {
		return null;
	}
}

/**
 * The session's answer if it has one, else one `HEAD /feed.xml` (kept for the session; a
 * network failure counts as no feeds).
 */
export async function probeFeeds(
	fetchFn: typeof fetch = fetch,
	store: Storage | null = sessionStore()
): Promise<boolean> {
	try {
		const kept = store?.getItem(FEEDS_KEY);
		if (kept === '1' || kept === '0') return kept === '1';
	} catch {
		// unreadable: ask
	}
	let served: boolean;
	try {
		const res = await fetchFn(FEED_PATH, { method: 'HEAD', cache: 'no-cache' });
		served = res.ok && isFeedType(res.headers.get('content-type'));
	} catch {
		served = false;
	}
	try {
		store?.setItem(FEEDS_KEY, served ? '1' : '0');
	} catch {
		// no storage: this page load keeps the answer alone
	}
	return served;
}

class FeedsState {
	/** Served or not; null until a page that names a feed has asked. */
	available = $state<boolean | null>(null);
	#asked: Promise<boolean> | null = null;

	/** Asks once (later calls share the first one's answer). */
	ask(): Promise<boolean> {
		this.#asked ??= probeFeeds().then((served) => (this.available = served));
		return this.#asked;
	}
}

/** The site's feeds: served or not, asked once a session. */
export const feeds = new FeedsState();
