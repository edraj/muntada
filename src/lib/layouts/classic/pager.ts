/*
 * Classic's pager and post numbers (layout themes spec §6.5), pure. Kept out of paging.ts, which
 * the thread page imports for every layout: these are Classic's view's only.
 */
import type { ReplyLayout } from '$lib/forum/conversations';
import { postNumber } from './paging';

/**
 * The page links a pager shows for page `page` of `count`: the first and last pages, and the
 * pages within `around` of the current one, in order; null marks a run of left-out pages (an
 * ellipsis). A run of one page shows that page instead.
 */
export function pagerItems(page: number, count: number, around = 1): (number | null)[] {
	if (count < 1) return [];
	const keep = new Set<number>([1, count]);
	for (let p = page - around; p <= page + around; p++) if (p >= 1 && p <= count) keep.add(p);
	const out: (number | null)[] = [];
	let prev = 0;
	for (const p of [...keep].sort((a, b) => a - b)) {
		if (p - prev === 2) out.push(prev + 1);
		else if (p - prev > 2) out.push(null);
		out.push(p);
		prev = p;
	}
	return out;
}

/**
 * A main reply's "#N", from its place in the main list (#1 is the opening post, as on numbered
 * pages). Null for a side reply, an unknown name, or while the reply index isn't in.
 */
export function numberIn(layout: ReplyLayout | null, name: string): number | null {
	const i = layout?.mainIndex.get(name);
	return i === undefined ? null : postNumber(i);
}
