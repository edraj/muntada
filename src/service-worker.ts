/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
// Montada's service worker, for phone notifications only (round 2, feature 12): it shows the
// notification of each push message montada_push sends, and a click on one brings up the page
// it is about. No fetch handler and no cache: the app loads and works exactly as without it.
// It is registered only when a member turns phone notifications on (src/lib/forum/push.ts;
// svelte.config.js keeps SvelteKit from registering it for everyone).
import { notificationOptions, readPush, samePage, targetUrl } from '$lib/forum/pushWorker';

const sw = self as unknown as ServiceWorkerGlobalScope;

sw.addEventListener('push', (event) => {
	let data: unknown = null;
	try {
		data = event.data?.json() ?? null;
	} catch {
		// not JSON: shown with the fallback title
	}
	const d = readPush(data, new URL(sw.registration.scope).host);
	event.waitUntil(sw.registration.showNotification(d.title, notificationOptions(d)));
});

sw.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const url = targetUrl(
		(event.notification.data as { url?: unknown } | null)?.url,
		sw.registration.scope
	);
	event.waitUntil(
		(async () => {
			const open = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
			const tab = open.find((c) => samePage(c.url, url));
			if (tab) {
				await tab.focus();
				return;
			}
			await sw.clients.openWindow(url);
		})()
	);
});
