import { isUnread, newCount } from '$lib/forum/reads';
import type { ThreadStats } from '$lib/forum/threads';
import type { ReadRecord, Thread } from '$lib/model/types';

export interface TableItem {
	thread: Thread;
	stats: ThreadStats;
	read?: ReadRecord;
}

export interface RowView {
	/** Unread for this member: the title is set bold. */
	bold: boolean;
	replies: number;
	/** Replies past the member's read record; null when there are none (or no record). */
	newReplies: number | null;
	pinned: boolean;
	solved: boolean;
	closed: boolean;
	/** Marked a duplicate of another thread (model/duplicates.ts): the row says so, not "Closed". */
	duplicate: boolean;
}

/**
 * What a Daftar row shows for one thread; `qa` is whether its post type is a Q&A type,
 * `duplicates` whether marks show (forum/duplicates.ts duplicatesStateFor; none without it).
 */
export function rowView(
	item: TableItem,
	ctx: { now: Date; joinedAt: Date | null; qa: boolean; duplicates?: boolean }
): RowView {
	const { thread, stats, read } = item;
	const fresh = newCount(stats.replies, read);
	return {
		bold: isUnread(
			{ createdAt: thread.createdAt, lastActivity: stats.lastActivity, replies: stats.replies },
			read,
			ctx
		),
		replies: stats.replies,
		newReplies: fresh > 0 ? fresh : null,
		pinned: !!thread.body.pinned,
		solved: ctx.qa && !!thread.body.accepted_reply,
		closed: !!thread.body.locked,
		duplicate: !!ctx.duplicates && !!thread.body.duplicate_of
	};
}
