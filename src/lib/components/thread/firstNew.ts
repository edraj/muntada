/*
 * "New since your last visit" (Saha's thread view, spec §6.3): which main reply was the reader's
 * first unread one when the visit began, and how many main replies were new then. The thread page
 * works it out once per visit, from the read record and the reply index it opens with.
 */
import type { ReplyLayout } from '$lib/forum/conversations';
import type { ReadRecord } from '$lib/model/types';

/**
 * The first main reply the record doesn't cover, and how many main replies it doesn't cover.
 * `rec.seen` counts every reply in index order (side replies too), so a main reply is new when
 * its place in that order is at or past `seen`; side replies are left out of both the name and
 * the count. Null without a record (a visitor, a first visit), for a visit that opened at a link
 * (`linked`), and when no main reply is new.
 */
export function firstNewOf(
	layout: ReplyLayout,
	rec: ReadRecord | undefined,
	linked: boolean
): { name: string; count: number } | null {
	if (!rec || linked) return null;
	let name: string | null = null;
	let count = 0;
	for (const m of layout.main) {
		if ((layout.position.get(m) ?? -1) < rec.seen) continue;
		name ??= m;
		count++;
	}
	return name === null ? null : { name, count };
}
