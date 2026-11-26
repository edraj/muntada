import { parsePostSubpath } from '$lib/model/paths';
import type { NotificationKind } from '$lib/model/types';
import type { InboxItem } from './notifications';

/** One row of the notifications page: one item, or several unread follow alerts of one thread. */
export interface InboxRow {
	key: string;
	kind: NotificationKind;
	/** Newest first, as given. */
	items: InboxItem[];
	count: number;
}

/** The thread a notification's target belongs to ('' when it points nowhere readable). */
function threadOf(n: InboxItem): string {
	const at = parsePostSubpath(n.target.subpath);
	if (!at) return '';
	return `${at.tier}/${at.category}/${at.thread ?? n.target.shortname}`;
}

/**
 * Rows for the inbox. Unread `follow_reply` items of one thread merge into one row at the
 * position of the first (newest) of them; every other item is a row of its own.
 */
export function groupInbox(items: InboxItem[]): InboxRow[] {
	const rows: InboxRow[] = [];
	const merged = new Map<string, InboxRow>();
	for (const n of items) {
		const thread = n.kind === 'follow_reply' && !n.read ? threadOf(n) : '';
		if (thread) {
			const row = merged.get(thread);
			if (row) {
				row.items.push(n);
				row.count++;
				continue;
			}
			const fresh: InboxRow = { key: `follow:${thread}`, kind: n.kind, items: [n], count: 1 };
			merged.set(thread, fresh);
			rows.push(fresh);
		} else {
			rows.push({ key: n.shortname, kind: n.kind, items: [n], count: 1 });
		}
	}
	return rows;
}
