/*
 * Who is in a thread (Saha's "In this thread" card, Halqa's chat header): who has posted and when
 * the last reply came, from the reply index the thread page already loads. Deleted replies don't
 * count. Shared by the lazy layouts that draw it (only their chunks import it).
 */
import type { IndexedReply } from '$lib/model/types';

/** How many avatars "In this thread" shows (then "+N"). */
export const PEOPLE_SHOWN = 6;

/**
 * The people who have posted: `count` is the distinct authors, the starter included (once);
 * `recent` holds up to PEOPLE_SHOWN of them, the one who posted last first (the opening post is
 * the thread's oldest post, so a starter who never replied comes last).
 */
export function threadPeople(
	index: readonly IndexedReply[],
	starter: string
): { count: number; recent: string[] } {
	const newestFirst: string[] = [];
	const seen = new Set<string>();
	for (let i = index.length - 1; i >= 0; i--) {
		const x = index[i];
		if (x.deleted || seen.has(x.owner)) continue;
		seen.add(x.owner);
		newestFirst.push(x.owner);
	}
	if (!seen.has(starter)) newestFirst.push(starter);
	return { count: newestFirst.length, recent: newestFirst.slice(0, PEOPLE_SHOWN) };
}

/** When the newest reply that isn't deleted was posted; null without one. */
export function lastReplyAt(index: readonly IndexedReply[]): Date | null {
	for (let i = index.length - 1; i >= 0; i--) {
		if (!index[i].deleted) return index[i].createdAt;
	}
	return null;
}
