// Classic's board numbers: a forum row's counts with its sub-forums, and whether its last post
// is new to the reader (pure).
import { newCount } from '$lib/forum/reads';
import type { PostRef, ReadRecord } from '$lib/model/types';
import type { ForumRow } from './sections';

/** A category's newest post: a reply, or a thread newer than every reply. */
export interface LastPost {
	/** The thread it is in (or is): its category folder and shortname. */
	thread: PostRef;
	/**
	 * The thread's read-record key (threadKey), for one fetchReads over every row's last post;
	 * null when dmart gave the thread no uuid (it has no read record).
	 */
	threadKey: string | null;
	title: string;
	/** Who posted it: the reply's author, or the thread's starter. */
	author: string;
	at: Date;
	/** The thread's replies, deleted ones included, as the thread page and newCount count them. */
	threadReplies: number;
}

/** One category's live threads, their live replies and its last post. */
export interface ForumNumbers {
	threads: number;
	replies: number;
	last: LastPost | null;
}

const newer = (a: LastPost | null, b: LastPost | null): LastPost | null =>
	!a ? b : !b ? a : b.at.getTime() > a.at.getTime() ? b : a;

/**
 * A board row's numbers: its category's and its sub-forums' (`per` is keyed by category key, not
 * rolled up), added together, with the newest last post among them; a label row (a parent the
 * reader can't open) counts its sub-forums only. A category missing from `per` has nothing.
 */
export function rollUp(row: ForumRow, per: ReadonlyMap<string, ForumNumbers>): ForumNumbers {
	const out: ForumNumbers = { threads: 0, replies: 0, last: null };
	for (const c of row.label ? row.subs : [row.category, ...row.subs]) {
		const n = per.get(c.key);
		if (!n) continue;
		out.threads += n.threads;
		out.replies += n.replies;
		out.last = newer(out.last, n.last);
	}
	return out;
}

/** The keys of a row's sub-forums whose own last post is new to the reader (`isLit` decides). */
export function litSubsOf(
	row: ForumRow,
	per: ReadonlyMap<string, ForumNumbers>,
	isLit: (n: ForumNumbers | undefined) => boolean
): ReadonlySet<string> {
	return new Set(row.subs.filter((s) => isLit(per.get(s.key))).map((s) => s.key));
}

/**
 * A forum's icon is lit when its last post is new to the member: they never opened that thread,
 * or it has replies past their read record. Never for a visitor or a forum without posts.
 */
export function isNewToYou(
	last: LastPost | null,
	rec: ReadRecord | undefined,
	member: boolean
): boolean {
	if (!member || !last) return false;
	return !rec || newCount(last.threadReplies, rec) > 0;
}
