/*
 * Saha's "More in <category>" (spec §6.3): the most recent other threads of the thread's
 * category, with their reply counts. One entry per category, shared by every thread page there:
 * it holds the category's newest threads (one list request) and their reply counts; the thread
 * being read is dropped when the card draws (`pickMore`), so moving to the next thread reuses it.
 */
import { listThreads, threadStats, type ThreadStats } from '$lib/forum/threads';
import { categoryPath } from '$lib/model/paths';
import type { Category, Thread } from '$lib/model/types';
import { cached, type Cached } from '$lib/state/cache.svelte';

/** How many threads the card shows. */
export const MORE_SHOWN = 3;

/** A category's newest threads (one more than shown: the thread being read may be among them). */
export interface MoreIn {
	threads: Thread[];
	/** Their reply counts and last activity, by shortname. */
	stats: ReadonlyMap<string, ThreadStats>;
}

/**
 * The category's MORE_SHOWN + 1 newest threads, pinned ones placed by their date, and their reply
 * counts: one `listThreads(cat, { limit: 4 })`, then the counts of those four. It doesn't depend on
 * the thread being read: `pickMore` drops that one.
 */
export function moreInCategory(cat: Category): Cached<MoreIn> {
	const path = categoryPath(cat.tier, cat.key);
	return cached(`saha:more:${cat.tier}/${cat.key}`, [path], async () => {
		const r = await listThreads(cat, { limit: MORE_SHOWN + 1 });
		const threads = [...r.pinned, ...r.threads]
			.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
			.slice(0, MORE_SHOWN + 1);
		const stats = threads.length ? await threadStats(cat, threads) : new Map();
		return { threads, stats };
	});
}

/** What the card shows: the newest MORE_SHOWN threads other than `except`, with reply counts. */
export function pickMore(more: MoreIn, except: string): { thread: Thread; replies: number }[] {
	return more.threads
		.filter((t) => t.shortname !== except)
		.slice(0, MORE_SHOWN)
		.map((thread) => ({ thread, replies: more.stats.get(thread.shortname)?.replies ?? 0 }));
}
