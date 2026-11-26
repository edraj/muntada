/*
 * How Halqa's chat lays out the shown replies (spec 2026-12-03 §4): a day separator where the day
 * changes, and messages grouped into runs by author, as a messenger does: the first message of a
 * run carries the author's name and time, the last one their avatar. A run breaks at a new
 * author, a new day, the "new since your last visit" mark, a side conversation under a message,
 * or a pause of more than RUN_GAP_MS. Pure: the read tracking, the window and the opening point
 * stay the thread page's.
 */
import { sameDay } from './time';

/** Messages by one author further apart than this start a new run. */
export const RUN_GAP_MS = 10 * 60_000;

export interface ChatItem {
	owner: string;
	createdAt: Date;
	/** A side conversation (its line, or the open conversation) sits under this message. */
	sideAfter: boolean;
	/** The "new since your last visit" mark sits above this message. */
	newBefore: boolean;
}

export interface ChatSlot {
	/** Draw a day separator above the message, for this day (null: none). */
	day: Date | null;
	/** The first message of its run: its author's name and time are drawn. */
	head: boolean;
	/** The last message of its run: its author's avatar is drawn. */
	tail: boolean;
}

/**
 * The slots of `items` (in time order). `before` is the time of the post above the first one (the
 * opening post's, when no earlier reply is folded away; null when some are, so the first shown
 * reply always names its day).
 */
export function chatSlots(items: readonly ChatItem[], before: Date | null): ChatSlot[] {
	const heads = items.map((x, i) => {
		const prev = i > 0 ? items[i - 1] : null;
		const at = prev ? prev.createdAt : before;
		const day = !at || !sameDay(at, x.createdAt) ? x.createdAt : null;
		const head =
			!prev ||
			day !== null ||
			x.newBefore ||
			prev.sideAfter ||
			prev.owner !== x.owner ||
			x.createdAt.getTime() - prev.createdAt.getTime() > RUN_GAP_MS;
		return { day, head };
	});
	return heads.map((h, i) => ({ ...h, tail: i === items.length - 1 || heads[i + 1].head }));
}
