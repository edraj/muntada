// A member's notification settings (round 3), as montada_push reads them:
// `/prefs/<member>/notify`, a member-private entry the notifications page writes (schema
// `notify_prefs`). The groups they switched off get no phone notification, and nothing is sent
// during their quiet hours (the alert stays in the inbox; nothing is sent later).
//
// The plugin folder holds none of the app's code, so the kind → group map and the rules are
// copied from src/lib/model/notifyPrefs.ts; a unit test holds the two together. A kind the map
// doesn't name is in `other`; moderation notices are in no group (`always`) and always go.

/** The member's settings entry in /prefs/<member>. */
export const NOTIFY = 'notify';
/** The marker "Update forum" writes under /settings once the settings entry has its schema. */
export const NOTIFY_READY = 'notify_prefs_ready';

/** The groups a member switches (model/notifyPrefs.ts NOTIFY_GROUPS). */
export const GROUPS = Object.freeze([
	'replies',
	'mentions',
	'reactions',
	'follows',
	'badges',
	'other'
]);
/** Moderation and account notices: in no group, never held back by a switch. */
export const ALWAYS = 'always';

/** The group of each kind (or `<kind>:<action>`) of alert (model/notifyPrefs.ts KIND_GROUPS). */
export const KIND_GROUPS = Object.freeze({
	reply: 'replies',
	side_reply: 'replies',
	follow_reply: 'replies',
	mention: 'mentions',
	quote: 'mentions',
	accepted: 'reactions',
	follow_thread: 'follows',
	// a new thread matching a saved search (round 3)
	follow_search: 'follows',
	moderation: ALWAYS,
	// a duplicate mark on the member's own thread (round 3): a moderation notice too
	duplicate: ALWAYS,
	'moderation:published_reply': 'replies',
	'moderation:published_mention': 'mentions',
	'moderation:published_quote': 'mentions'
});

/** @type {Readonly<Record<string, string>>} */
const MAP = KIND_GROUPS;

/** A wall-clock time, `HH:MM` on 24 hours. */
const HHMM = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;

/**
 * The group an alert of `kind` (and moderation `action`) is in; `other` for a kind not mapped.
 * @param {unknown} kind @param {unknown} [action]
 */
export function alertGroup(kind, action) {
	if (typeof kind !== 'string') return 'other';
	if (typeof action === 'string' && action) {
		const g = MAP[`${kind}:${action}`];
		if (g) return g;
	}
	return Object.hasOwn(MAP, kind) ? MAP[kind] : 'other';
}

/**
 * Whether a stored settings body switches the alert's group off (never a moderation notice).
 * @param {any} body @param {unknown} kind @param {unknown} [action]
 */
export function switchedOff(body, kind, action) {
	const off = Array.isArray(body?.off) ? body.off : [];
	if (!off.length) return false;
	const g = alertGroup(kind, action);
	return g !== ALWAYS && off.includes(g);
}

/** `HH:MM` as minutes after midnight; null for anything else. @param {unknown} s */
function minutesOf(s) {
	if (typeof s !== 'string' || !HHMM.test(s)) return null;
	return Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
}

/** @type {Map<string, Intl.DateTimeFormat>} */
const clocks = new Map();
const CLOCKS_MAX = 200;

/**
 * The wall-clock time at `ms` in the time zone `tz`, as minutes after midnight. Throws for a
 * zone Node doesn't know.
 * @param {number} ms @param {string} tz
 */
export function wallMinutes(ms, tz) {
	let f = clocks.get(tz);
	if (!f) {
		// 'en' and h23: Latin digits, and midnight as 00 (hour12: false can say 24)
		f = new Intl.DateTimeFormat('en', {
			timeZone: tz,
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23'
		});
		if (clocks.size >= CLOCKS_MAX) clocks.clear();
		clocks.set(tz, f);
	}
	let h = 0;
	let m = 0;
	for (const p of f.formatToParts(new Date(ms))) {
		if (p.type === 'hour') h = Number(p.value) % 24;
		else if (p.type === 'minute') m = Number(p.value);
	}
	return h * 60 + m;
}

/**
 * Whether `ms` falls in the quiet hours of a stored settings body: they are on, from and to are
 * two different `HH:MM` and the zone is one Node knows; from is in, to is out, and a from after
 * to runs across midnight. Anything malformed is no quiet hours (the phone gets the alert).
 * @param {any} body @param {number} ms
 */
export function inQuietHours(body, ms) {
	const q = body?.quiet;
	if (!q || q.on !== true) return false;
	const from = minutesOf(q.from);
	const to = minutesOf(q.to);
	if (from === null || to === null || from === to) return false;
	if (typeof q.tz !== 'string' || !q.tz || q.tz.length > 64) return false;
	let now;
	try {
		now = wallMinutes(ms, q.tz);
	} catch {
		return false;
	}
	return from < to ? now >= from && now < to : now >= from || now < to;
}
