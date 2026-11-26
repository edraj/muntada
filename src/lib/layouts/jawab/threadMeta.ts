/*
 * What Jawab's thread page reads off the data its page already has (spec §7.2, §7.3): the
 * answers (live main-list replies, as the question list's answer box counts them), when the
 * thread was last active, the breadcrumb's category chain, and the questions of a category and
 * the categories below it (its heading's and its side card's "N questions · S% solved").
 */
import type { ReplyLayout } from '$lib/forum/conversations';
import type { QaCategoryCount } from '$lib/forum/qaCounts';
import type { Category, IndexedReply, Thread } from '$lib/model/types';

/** The live main-list replies (side replies and deleted ones left out); null until the index is in. */
export function answerCount(layout: ReplyLayout | null): number | null {
	if (!layout) return null;
	const gone = new Set(layout.order.filter((x) => x.deleted).map((x) => x.shortname));
	return layout.main.filter((name) => !gone.has(name)).length;
}

/** When the newest live reply came, else when the thread was asked; null until the index is in. */
export function lastActive(index: readonly IndexedReply[] | undefined, t: Thread): Date | null {
	if (!index) return null;
	for (let i = index.length - 1; i >= 0; i--) {
		if (!index[i].deleted) return index[i].createdAt;
	}
	return t.createdAt;
}

/** How deep a category chain may go (a parent cycle stops there). */
const MAX_DEPTH = 8;

/** The category's chain from the top category down to it (a parent that isn't found ends it). */
export function categoryChain(
	c: Category,
	find: (key: string) => Category | undefined
): Category[] {
	const chain: Category[] = [c];
	for (let p = c.parent; p && chain.length < MAX_DEPTH;) {
		const up = find(p);
		if (!up || chain.includes(up)) break;
		chain.unshift(up);
		p = up.parent;
	}
	return chain;
}

/** The category `key` and every category below it, among `cats`. */
export function categoryTree(
	key: string,
	cats: readonly Pick<Category, 'key' | 'parent'>[]
): string[] {
	const keys = [key];
	for (let grew = true; grew;) {
		grew = false;
		for (const c of cats) {
			if (c.parent && !keys.includes(c.key) && keys.includes(c.parent)) {
				keys.push(c.key);
				grew = true;
			}
		}
	}
	return keys;
}

/** The questions and solved questions over the categories `keys` (qaCategoryCounts' map). */
export function qaTotal(
	counts: ReadonlyMap<string, QaCategoryCount> | undefined,
	keys: readonly string[]
): QaCategoryCount {
	const t = { questions: 0, solved: 0 };
	for (const k of keys) {
		const c = counts?.get(k);
		if (c) {
			t.questions += c.questions;
			t.solved += c.solved;
		}
	}
	return t;
}
