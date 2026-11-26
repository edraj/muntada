import { rowView, type RowView, type TableItem } from '$lib/components/lists/rowView';
import { excerpt } from '$lib/markdown';

export interface JawabRow extends RowView {
	/**
	 * The answers box: accepted (green), answered, none (0), plain (a non-Q&A thread with replies),
	 * pending (a question whose answers are not known yet, or could not be read: neutral).
	 */
	box: 'accepted' | 'answered' | 'none' | 'plain' | 'pending';
	/** The question's text as plain words, at most 220 characters. */
	excerpt: string;
	/** A question's answers; null while they are unknown. A thread that isn't one: its replies. */
	count: number | null;
	/**
	 * Who did what last, and when. A thread without replies: its starter, who asked (or posted) it.
	 * Else the newest reply's author and its time: `poster`, or the one name dmart lists when a
	 * single person wrote every reply (its `posters` list has no set order, so with several names
	 * the first is not the newest), else null until known (the row shows the time alone). The verb
	 * is "answered" only when every reply is a live answer (so the newest one is), else the neutral
	 * "replied": comments only, a deleted reply, or answers not counted yet never say "answered"
	 * beside a box that doesn't.
	 */
	last: { user: string | null; verb: 'asked' | 'answered' | 'replied' | 'posted'; at: Date };
}

/** The one name of `names`, or null when there are none or several. */
function soleName(names: readonly string[] | undefined): string | null {
	const distinct = new Set(names ?? []);
	return distinct.size === 1 ? [...distinct][0] : null;
}

/**
 * What a Jawab row shows for one thread. `qa` is whether its post type is a Q&A type; `answers`
 * its main-list replies, null while unknown; `poster` its newest reply's author, null while
 * unknown (lastPosters: dmart's `posters` list has no set order).
 */
export function jawabRow(
	item: TableItem,
	ctx: {
		now: Date;
		joinedAt: Date | null;
		qa: boolean;
		answers: number | null;
		poster?: string | null;
		/** duplicate marks show (forum/duplicates.ts duplicatesStateFor) */
		duplicates?: boolean;
	}
): JawabRow {
	const row = rowView(item, ctx);
	const { thread, stats } = item;
	const count = ctx.qa ? ctx.answers : stats.replies;
	const box: JawabRow['box'] = ctx.qa
		? row.solved
			? 'accepted'
			: count === null
				? 'pending'
				: count > 0
					? 'answered'
					: 'none'
		: (count ?? 0) > 0
			? 'plain'
			: 'none';
	const allAnswers = ctx.qa && ctx.answers !== null && ctx.answers === stats.replies;
	const last: JawabRow['last'] =
		stats.replies === 0
			? { user: thread.owner, verb: ctx.qa ? 'asked' : 'posted', at: thread.createdAt }
			: {
					user: ctx.poster ?? soleName(stats.posters),
					verb: allAnswers ? 'answered' : 'replied',
					at: stats.lastActivity
				};
	return { ...row, box, count, last, excerpt: excerpt(thread.body.body ?? '', 220) };
}
