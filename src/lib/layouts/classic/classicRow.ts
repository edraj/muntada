// What a Classic thread row's state icon shows (pure).
import type { RowView } from '$lib/components/lists/rowView';

export type RowState = 'closed' | 'pinned' | 'unread' | 'read';

/** closed over pinned over unread over read. */
export function rowState(v: RowView): RowState {
	return v.closed ? 'closed' : v.pinned ? 'pinned' : v.bold ? 'unread' : 'read';
}
