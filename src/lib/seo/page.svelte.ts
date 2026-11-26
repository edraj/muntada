import type { Thread } from '$lib/model/types';

/**
 * What a page knows for its head beyond the route and the forum (the root layout's SeoHead draws
 * the head): a thread page its thread, a profile page the member's name. `path` is the page's
 * own (threadPath, the profile's userPagePath), so a page that has just been left never names the
 * next one.
 */
export type SeoPage =
	| {
			kind: 'thread';
			path: string;
			/** The thread once read; null while it loads, and when it is missing or deleted. */
			thread: Thread | null;
			/** Read, and missing or deleted. */
			missing: boolean;
			/** Its replies (deleted ones left out) once the reply index is in, else null. */
			comments: number | null;
			/** The author's display name, once known. */
			author: string | null;
	  }
	| { kind: 'profile'; path: string; name: string };

class SeoState {
	current = $state.raw<SeoPage | null>(null);
}

/** The page's published head data (one page at a time). */
export const seoPage = new SeoState();

/**
 * Publishes what the calling page knows for its head while it is mounted, updated as `get`'s
 * values change. Call it during the page's initialisation.
 */
export function useSeo(get: () => SeoPage | null): void {
	$effect(() => {
		const p = get();
		seoPage.current = p;
		return () => {
			if (seoPage.current === p) seoPage.current = null;
		};
	});
}
