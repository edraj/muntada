/*
 * When a member was last here (round 3, "What you missed"): one record per account in this
 * browser's localStorage, nothing on the server. Every open tab in view refreshes `seenAt` every
 * few minutes. A tab that finds `seenAt` older than VISIT_GAP_MS (no tab of the account was in
 * view for that long, or the computer slept) starts a new visit: the old `seenAt` becomes the
 * visit's `lastVisit`. Every other tab and every reload within the gap goes on with the same
 * visit, so its `lastVisit` and its dismissed banner stay put. The first visit has no
 * `lastVisit`: nothing is shown until the next one.
 */

/** No tab in view for this long ends a visit: the next one starts a new visit. */
export const VISIT_GAP_MS = 30 * 60_000;
/** Each open tab in view refreshes `seenAt` this often (well under VISIT_GAP_MS). */
export const SEEN_EVERY_MS = 3 * 60_000;
/** The home banner shows only when the last visit was at least this long before this one. */
export const BANNER_AFTER_MS = 6 * 3_600_000;
/** What you missed looks back at most this far from the start of the visit. */
export const WINDOW_MAX_MS = 30 * 86_400_000;

export interface Visit {
	/** When a tab of the account was last in view (epoch ms). */
	seenAt: number;
	/** When this visit started (epoch ms). */
	visitStart: number;
	/** The `seenAt` the visit started from (epoch ms); null on the account's first visit here. */
	lastVisit: number | null;
	/** The home banner was dismissed (or the page opened) during this visit. */
	dismissed: boolean;
}

/** The localStorage key of an account's visit record. */
export const visitKey = (user: string) => `montada:visit:${user}`;

const ms = (v: unknown): number | null =>
	typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : null;

/** A stored record, or null when it is missing or malformed (a fresh start). */
export function parseVisit(raw: string | null): Visit | null {
	if (!raw) return null;
	let v: unknown;
	try {
		v = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!v || typeof v !== 'object') return null;
	const o = v as Record<string, unknown>;
	const seenAt = ms(o.seenAt);
	const visitStart = ms(o.visitStart);
	if (seenAt === null || visitStart === null) return null;
	const last = ms(o.lastVisit);
	return {
		seenAt,
		visitStart,
		lastVisit: last !== null && last < visitStart ? last : null,
		dismissed: o.dismissed === true
	};
}

/**
 * The record after a tab is seen at `now` (a page load, a tick, the tab shown again): the same
 * visit with `seenAt` moved on, or, after VISIT_GAP_MS without any tab, a new visit whose last
 * visit is the old `seenAt`. A `seenAt` ahead of the clock (the clock was put back) counts as now.
 */
export function arrive(prev: Visit | null, now: number): Visit {
	if (!prev) return { seenAt: now, visitStart: now, lastVisit: null, dismissed: false };
	const seen = Math.min(prev.seenAt, now);
	if (now - seen >= VISIT_GAP_MS)
		return { seenAt: now, visitStart: now, lastVisit: seen, dismissed: false };
	return { ...prev, seenAt: now, visitStart: Math.min(prev.visitStart, now) };
}

/**
 * Where What you missed starts for this visit: the last visit, but at most WINDOW_MAX_MS before
 * the visit started (fixed for the whole visit); null on a first visit.
 */
export function missedFrom(v: Visit | null): Date | null {
	if (!v || v.lastVisit === null) return null;
	return new Date(Math.max(v.lastVisit, v.visitStart - WINDOW_MAX_MS));
}

/** Whether the window was cut to WINDOW_MAX_MS (the last visit is older). */
export function windowCapped(v: Visit | null): boolean {
	return !!v && v.lastVisit !== null && v.lastVisit < v.visitStart - WINDOW_MAX_MS;
}

/**
 * Whether the home banner may show for this visit (before its count is known): there was a last
 * visit, at least BANNER_AFTER_MS before this one started, and it wasn't dismissed.
 */
export function bannerDue(v: Visit | null): boolean {
	return (
		!!v && v.lastVisit !== null && !v.dismissed && v.visitStart - v.lastVisit >= BANNER_AFTER_MS
	);
}
