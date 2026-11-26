import type { TableItem } from '$lib/components/lists/rowView';
import { repliesSubpath, threadKey } from '$lib/model/paths';
import type { Category, Thread } from '$lib/model/types';
import { fetchReads, joinedAt } from './reads';
import type { SearchHit, SearchPage } from './search';
import { getThread, threadStats, type ThreadStats } from './threads';

export interface SearchResults {
	hits: SearchHit[];
	/** The table row of each hit's thread, by its address (a thread that could not load is absent). */
	items: Record<string, TableItem>;
	joined: Date | null;
}

/**
 * Gives each hit's thread its stats (and, for a signed-in member, the read records), so thread
 * hits render through ThreadTable. The threads are the ones the search read (`page.threads`); one
 * it could not read is fetched by itself. Stats, read records and the join date are read at once.
 * `category` finds a category by key (a thread of a category the forum does not list is left
 * out); `joined: false` skips the join-date lookup (later pages of one search).
 */
export async function resolveHits(
	page: SearchPage,
	user: string | null,
	category: (key: string) => Category | undefined,
	opts: { joined?: boolean } = {}
): Promise<SearchResults> {
	const { hits } = page;
	const first: Record<string, SearchHit> = {};
	for (const h of hits) first[repliesSubpath(h.thread)] ??= h;
	const threads: Record<string, Thread> = {};
	await Promise.all(
		Object.entries(first).map(async ([k, h]) => {
			const known = page.threads.get(k);
			if (known) {
				if (category(known.category)) threads[k] = known;
				return;
			}
			const cat = category(h.category);
			const t = cat ? await getThread(cat, h.thread.shortname).catch(() => null) : null;
			if (t) threads[k] = t;
		})
	);
	const all = Object.values(threads);
	const stats: Record<string, Map<string, ThreadStats>> = {};
	const [reads, joined] = await Promise.all([
		user ? fetchReads(user, all.map(threadKey)).catch(() => new Map()) : new Map(),
		user && opts.joined !== false ? joinedAt(user).catch(() => null) : null,
		...[...new Set(all.map((t) => t.category))].map(async (c) => {
			const cat = category(c);
			if (cat)
				stats[c] = await threadStats(
					cat,
					all.filter((t) => t.category === c)
				).catch(() => new Map());
		})
	]);
	const items: Record<string, TableItem> = {};
	for (const [k, t] of Object.entries(threads)) {
		items[k] = {
			thread: t,
			stats: stats[t.category]?.get(t.shortname) ?? { replies: 0, lastActivity: t.createdAt },
			read: reads.get(threadKey(t))
		};
	}
	return { hits, items, joined };
}

/** A thread that matched (or holds matching replies), with the replies that matched. */
export interface HitGroup {
	key: string;
	item: TableItem;
	/** The thread's own hit, or its first reply hit when only replies matched (for the title). */
	hit: SearchHit;
	replies: SearchHit[];
}

/**
 * One group per thread, in the order of its first hit, reply hits under their thread. Hits whose
 * thread could not be loaded (deleted, unreadable) are dropped.
 */
export function groupHits(hits: SearchHit[], items: Record<string, TableItem>): HitGroup[] {
	const out: HitGroup[] = [];
	for (const h of hits) {
		const key = repliesSubpath(h.thread);
		const item = items[key];
		if (!item) continue;
		let g = out.find((x) => x.key === key);
		if (!g) {
			g = { key, item, hit: h, replies: [] };
			out.push(g);
		}
		if (h.kind === 'reply') g.replies.push(h);
		else g.hit = h;
	}
	return out;
}
