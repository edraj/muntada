import type { Thread } from '$lib/model/types';
import type { CommentInput } from './head';

/**
 * What a page knows for its head beyond the route and the forum (the root layout's SeoHead draws
 * the head): a thread page its thread + loaded replies + side replies + Q&A accepted answer +
 * page number, a category/tag/events page its loaded items & page number, a profile page the
 * member's name, the Rules and About pages their text. `path` is the page's own base path, so a
 * page that has just been left never names the next one.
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
			/** Currently loaded top-level replies (with any loaded side replies nested). */
			loadedComments?: CommentInput[];
			/** True when the thread's post type is Q&A (emits QAPage instead of DiscussionForumPosting). */
			qa?: boolean;
			/** The resolved accepted answer when `qa` is true and non-deleted. */
			acceptedReply?: CommentInput | null;
			/** Current page number (1 for bare URL, 2+ for `?page=N`). */
			page?: number;
	  }
	| {
			kind: 'category';
			path: string;
			page?: number;
			items?: { name: string; url: string }[];
	  }
	| {
			kind: 'tag';
			path: string;
			/** Total matching public threads (used against `tag_min_threads` when known). */
			total?: number | null;
			items?: { name: string; url: string }[];
	  }
	| {
			kind: 'events';
			path: string;
			items?: { name: string; url: string }[];
	  }
	| { kind: 'profile'; path: string; name: string }
	| {
			/** The forum's Rules or About page (/rules, /about). */
			kind: 'forumpage';
			path: string;
			/** Its Markdown once read and written; null while it loads, and when it is not written. */
			text: string | null;
			/** Read, and not written. */
			missing: boolean;
	  };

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
