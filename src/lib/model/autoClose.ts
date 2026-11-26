// Auto-close (round 3, feature 13), the pure part. A category's admin picks "Close threads after
// N days without new posts" (its `auto_close_days`); Montada's montada_jobs dmart plugin
// (plugins/montada/lib/autoclose.mjs) then locks each open thread there that had nothing new for
// N days, marking it `closed_reason: "auto"` with the days (`closed_days`), so the thread says why
// it is closed. Pinned threads and events not over yet stay open. Staff reopening a thread clears
// the mark (forum/admin/moderation.ts setFlag).

/** The days a category may close threads after (the plugin's AUTO_CLOSE_DAYS mirrors it). */
export const AUTO_CLOSE_DAYS = [7, 14, 30, 60, 90, 180, 365] as const;
export type AutoCloseDays = (typeof AUTO_CLOSE_DAYS)[number];

/** A stored auto-close setting: one of AUTO_CLOSE_DAYS, else null (off). */
export function autoCloseDaysOf(v: unknown): AutoCloseDays | null {
	return typeof v === 'number' && (AUTO_CLOSE_DAYS as readonly number[]).includes(v)
		? (v as AutoCloseDays)
		: null;
}

/**
 * The thread schema's auto-close mark (buildThreadSchema). Only the plugin sets it (with the
 * lock); a reopen takes it away. "Update forum" adds it to an older forum's thread schemas (its
 * `auto_close` step).
 */
export const autoCloseThreadProps = {
	closed_reason: { type: ['string', 'null'], enum: ['auto', null] },
	closed_days: { type: ['integer', 'null'], enum: [...AUTO_CLOSE_DAYS, null] }
};

/** The fields no member grant may send (permissions.ts, customRoles.ts), whatever their value. */
export const AUTO_CLOSE_FIELDS: readonly string[] = [
	'payload.body.closed_reason',
	'payload.body.closed_days'
];

/** The category schema's setting (categorySchema). */
export const autoCloseCategoryProp = {
	type: ['integer', 'null'],
	enum: [...AUTO_CLOSE_DAYS, null]
};

/**
 * After how many days without new posts the thread was closed automatically, or null: it is not
 * locked, or not by auto-close (a moderator's lock, or a mark a reopen should have cleared).
 */
export function autoClosedAfter(body: {
	locked: boolean;
	closed_reason?: string | null;
	closed_days?: number | null;
}): number | null {
	if (!body.locked || body.closed_reason !== 'auto') return null;
	const d = body.closed_days;
	return typeof d === 'number' && Number.isInteger(d) && d > 0 ? d : null;
}
