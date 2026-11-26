/**
 * The chip on a Classic board row: "Replies only" when the person can reply but not start threads,
 * "Read only" when they can do neither, none otherwise.
 */
export type AccessChip = 'read_only' | 'replies_only';

export function accessChip(o: { canStart: boolean; canReply: boolean }): AccessChip | null {
	if (o.canStart) return null;
	return o.canReply ? 'replies_only' : 'read_only';
}
