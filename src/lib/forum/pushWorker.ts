// What the service worker (src/service-worker.ts) does with a push message and a click on its
// notification, as pure functions it imports (a service worker may import nothing that touches
// the page, SvelteKit's $app modules included).

/** A push message as montada_push sends it (plugins/montada/lib/push.mjs pushMessage). */
export interface PushData {
	title: string;
	body: string;
	/** Where a click leads, a path of this site. */
	url: string;
	/** A later notification with the same tag replaces this one. */
	tag: string;
	lang: string;
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * A message's data, read defensively: a notification must be shown for every push (the
 * subscription promised `userVisibleOnly`), so anything missing falls back (the title to
 * `fallbackTitle`, the place to the inbox).
 */
export function readPush(data: unknown, fallbackTitle: string): PushData {
	const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
	return {
		title: text(d.title, 300).trim() || fallbackTitle,
		body: text(d.body, 500),
		url: text(d.url, 2000) || '/notifications',
		tag: text(d.tag, 200),
		lang: d.lang === 'ar' || d.lang === 'en' ? d.lang : ''
	};
}

/** The options of the notification shown for `d` (Notification API). */
export function notificationOptions(d: PushData): NotificationOptions & { renotify?: boolean } {
	return {
		body: d.body,
		...(d.tag ? { tag: d.tag, renotify: true } : {}),
		...(d.lang ? { lang: d.lang, dir: d.lang === 'ar' ? ('rtl' as const) : ('ltr' as const) } : {}),
		data: { url: d.url }
	};
}

/**
 * The page a click opens: `url` resolved against the worker's scope, when it stays on this
 * site; the site's start page for anything else (a message can't send a reader elsewhere).
 */
export function targetUrl(url: unknown, scope: string): string {
	const home = new URL(scope);
	if (typeof url !== 'string' || !url) return home.href;
	try {
		// a path of this site: '/t/…' is read below the scope, never as another host
		const u = new URL(url.startsWith('/') && !url.startsWith('//') ? `.${url}` : url, home);
		return u.origin === home.origin && u.pathname.startsWith(home.pathname) ? u.href : home.href;
	} catch {
		return home.href;
	}
}

/** Whether a window shows the page `target` names (its #fragment aside). */
export function samePage(windowUrl: string, target: string): boolean {
	const strip = (s: string) => s.replace(/#.*$/, '');
	return strip(windowUrl) === strip(target);
}
