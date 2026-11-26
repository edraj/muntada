/*
 * What one of Halqa's conversation rows shows (spec 2026-12-03 §4), as a pure function like
 * Default's rowView (whose marks it reuses): the title (bold when unread), the preview line ("Name:
 * what they wrote last", the opening post while there are no replies), the time of the last
 * activity, and one badge: "N new", Closed, "N today", "New", else the plain reply count (a thread
 * without replies shows a plain 0: never a red "no replies").
 */
import { rowView, type TableItem } from '$lib/components/lists/rowView';
import type { LastReply } from '$lib/forum/rowActivity';
import { ownWords } from './ownWords';

export type Preview =
	/** The newest reply, by `who`. */
	| { kind: 'reply'; who: string; text: string }
	/** No replies yet: the opening post, by its starter. */
	| { kind: 'opening'; who: string; text: string }
	/**
	 * Taken back: the newest reply, or the opening post of a thread without replies (a soft
	 * delete keeps the text, which is never shown).
	 */
	| { kind: 'deleted'; who: string; post: 'opening' | 'reply' }
	/** The newest reply is by a member the reader ignores: their words aren't shown. */
	| { kind: 'ignored' }
	/** Not known (yet, or its read failed): the row shows its reply count instead. */
	| { kind: 'unknown' };

export type Badge =
	| { kind: 'new'; n: number }
	/** Marked a duplicate of another thread (it is locked too): said in place of "closed". */
	| { kind: 'duplicate' }
	| { kind: 'closed' }
	| { kind: 'today'; n: number }
	| { kind: 'fresh' }
	| { kind: 'count'; n: number };

export interface ConversationView {
	bold: boolean;
	pinned: boolean;
	solved: boolean;
	closed: boolean;
	replies: number;
	preview: Preview;
	badge: Badge;
}

export interface ConversationCtx {
	now: Date;
	joinedAt: Date | null;
	qa: boolean;
	/** The thread's newest reply, once read (undefined: not yet; null: not found). */
	last: LastReply | null | undefined;
	/** Replies today, once counted (undefined: not yet, or the count failed). */
	today: number | undefined;
	/** Whether the reader ignores `user` (their words are left out). */
	ignores: (user: string) => boolean;
	/** Duplicate marks show (forum/duplicates.ts duplicatesStateFor). */
	duplicates?: boolean;
}

export function conversationView(item: TableItem, ctx: ConversationCtx): ConversationView {
	const { thread } = item;
	const row = rowView(item, ctx);
	const preview = previewOf(item, ctx);
	return {
		bold: row.bold,
		pinned: row.pinned,
		solved: row.solved,
		closed: row.closed,
		replies: row.replies,
		preview,
		badge: badgeOf(row, ctx, thread.body.deleted)
	};
}

function previewOf(item: TableItem, ctx: ConversationCtx): Preview {
	const { thread, stats } = item;
	if (stats.replies === 0) {
		if (thread.body.deleted) return { kind: 'deleted', who: thread.owner, post: 'opening' };
		if (ctx.ignores(thread.owner)) return { kind: 'ignored' };
		return { kind: 'opening', who: thread.owner, text: ownWords(thread.body.body) };
	}
	const last = ctx.last;
	if (!last) return { kind: 'unknown' };
	if (last.deleted) return { kind: 'deleted', who: last.owner, post: 'reply' };
	if (ctx.ignores(last.owner)) return { kind: 'ignored' };
	return { kind: 'reply', who: last.owner, text: ownWords(last.body) };
}

function badgeOf(row: ReturnType<typeof rowView>, ctx: ConversationCtx, deleted: boolean): Badge {
	if (row.newReplies) return { kind: 'new', n: row.newReplies };
	if (row.duplicate) return { kind: 'duplicate' };
	if (row.closed) return { kind: 'closed' };
	if (ctx.today && ctx.today > 0) return { kind: 'today', n: ctx.today };
	if (row.bold && row.replies === 0 && !deleted) return { kind: 'fresh' };
	return { kind: 'count', n: row.replies };
}
