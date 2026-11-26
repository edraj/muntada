// Notification settings (round 3, feature 6): what a member's alerts show up as, kept in one
// member-private entry, `/prefs/<member>/notify` (schema `notify_prefs`). Pure.
//
// - Each kind of alert belongs to a group (KIND_GROUPS, by kind, or kind and moderation action);
//   a kind the map doesn't name is in `other`. The member switches groups off (`off` lists them,
//   so a group or kind added later starts on). A switched-off group is hidden, not stopped:
//   writers keep writing, and the bell's count, the inbox, the pop-ups and the phone
//   notifications leave it out. Moderation notices are in no group (`always`): they always show,
//   whatever the entry says.
// - Quiet hours, for phone notifications only: from and to as the member's wall-clock time
//   (`HH:MM`) in their time zone (an IANA name, from the browser, saved with them). The
//   montada_push plugin sends nothing in between (plugins/montada/lib/notifyprefs.mjs repeats the
//   map and these rules; a unit test holds the two together).

/** The groups a member switches, in the order the settings list them. */
export const NOTIFY_GROUPS = [
	'replies',
	'mentions',
	'reactions',
	'follows',
	'badges',
	'other'
] as const;
export type NotifyGroup = (typeof NOTIFY_GROUPS)[number];
/** Moderation and account notices: in no group, never hidden. */
export const ALWAYS = 'always';
export type AlertGroup = NotifyGroup | typeof ALWAYS;

/**
 * The group of each kind of alert, keyed by kind, or by `<kind>:<action>` where a moderation
 * notice tells of something that is no moderation of the member (a post published from the
 * approval queue that replies to them, mentions or quotes them). A kind missing here is `other`;
 * a new kind gets its line here (and in the plugin's copy).
 */
export const KIND_GROUPS: Readonly<Record<string, AlertGroup>> = Object.freeze({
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

/** The group an alert of `kind` (and moderation `action`) is in; `other` for a kind not mapped. */
export function alertGroup(kind: unknown, action?: unknown): AlertGroup {
	if (typeof kind !== 'string') return 'other';
	if (typeof action === 'string' && action) {
		const g = KIND_GROUPS[`${kind}:${action}`];
		if (g) return g;
	}
	return Object.hasOwn(KIND_GROUPS, kind) ? KIND_GROUPS[kind] : 'other';
}

/**
 * The groups the settings offer a switch for: those some kind of alert is in, and `other` (where
 * a kind the forum adds later lands). A group no alert is in yet (no reaction or badge sends one)
 * has nothing to switch.
 */
export function settingsGroups(): NotifyGroup[] {
	const used = new Set(Object.values(KIND_GROUPS));
	return NOTIFY_GROUPS.filter((g) => g === 'other' || used.has(g));
}

/** A wall-clock time, `HH:MM` on 24 hours. */
export const HHMM = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
/** What a stored group name may look like (one of NOTIFY_GROUPS, or a later version's). */
export const GROUP_NAME = /^[a-z][a-z_]{0,31}$/;
/** What a stored time zone may look like (an IANA name: `Asia/Baghdad`, `Etc/GMT-3`, `UTC`). */
export const TIME_ZONE = /^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/;
/** The most group names the entry keeps (the schema says so too). */
export const NOTIFY_OFF_MAX = 32;
/** The longest time zone name kept. */
export const TIME_ZONE_MAX = 64;

export interface QuietHours {
	on: boolean;
	/** When they start, `HH:MM` in `tz`. */
	from: string;
	/** When they end, `HH:MM` in `tz`; before `from` for quiet hours across midnight. */
	to: string;
	/** The member's time zone (IANA); '' when none was saved. */
	tz: string;
}

export interface NotifyPrefs {
	/** The groups switched off (names kept as stored, so a later version's survive a save). */
	off: string[];
	quiet: QuietHours;
}

/** Quiet hours as they start out: off, from 22:00 to 07:00. */
export const DEFAULT_QUIET: Readonly<QuietHours> = Object.freeze({
	on: false,
	from: '22:00',
	to: '07:00',
	tz: ''
});

export const DEFAULT_NOTIFY_PREFS: Readonly<NotifyPrefs> = Object.freeze({
	off: Object.freeze([]) as unknown as string[],
	quiet: DEFAULT_QUIET
});

/** A stored body as settings: anything missing or malformed is the default. */
export function toNotifyPrefs(body: unknown): NotifyPrefs {
	const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
	const off = Array.isArray(b.off)
		? [...new Set(b.off.filter((x): x is string => typeof x === 'string' && GROUP_NAME.test(x)))]
		: [];
	const q = b.quiet && typeof b.quiet === 'object' ? (b.quiet as Record<string, unknown>) : {};
	const time = (v: unknown, d: string) => (typeof v === 'string' && HHMM.test(v) ? v : d);
	return {
		off: off.slice(0, NOTIFY_OFF_MAX),
		quiet: {
			on: q.on === true,
			from: time(q.from, DEFAULT_QUIET.from),
			to: time(q.to, DEFAULT_QUIET.to),
			tz: typeof q.tz === 'string' && TIME_ZONE.test(q.tz) ? q.tz : ''
		}
	};
}

/**
 * The entry's body for `p`: every field, always. dmart merges an update's objects into the stored
 * ones and stores no empty list or text (1.8.2): an empty `off` or `tz` takes the stored one away.
 */
export function notifyPrefsBody(p: NotifyPrefs): { off: string[]; quiet: QuietHours } {
	return { off: [...p.off], quiet: { ...p.quiet } };
}

/** Whether `p` switches nothing off (the bell then has nothing to leave out for it). */
export function hidesNothing(p: NotifyPrefs): boolean {
	return !p.off.length;
}

/** Whether the member's settings hide an alert: its group is switched off. Never a moderation notice. */
export function hidesByPrefs(p: NotifyPrefs, n: { kind: unknown; action?: unknown }): boolean {
	if (!p.off.length) return false;
	const g = alertGroup(n.kind, n.action);
	return g !== ALWAYS && p.off.includes(g);
}

/**
 * The search clauses that leave the alerts of `p`'s switched-off groups out of an inbox query, so
 * the bell's count and the inbox's pages hold only what shows ('' when nothing is switched off).
 * dmart 1.8.2 (checked): `-@payload.body.kind:a|b` leaves those values out and keeps an alert
 * without the field (a `-@payload.body.action:` clause keeps every alert that has no action), and
 * a `@payload.body.kind:…` beside them is "and". From the map, so a kind added to it follows:
 * - a kind whose group is off, unless one of its actions is in a group that shows;
 * - a moderation action whose group is off (only moderation notices have actions);
 * - with Other off, only the kinds the map names.
 * What can't be said this way is left to hidesByPrefs, which the bell applies too.
 */
export function inboxClauses(p: NotifyPrefs): string {
	if (!p.off.length) return '';
	const off = (g: AlertGroup) => g !== ALWAYS && p.off.includes(g);
	const entries = Object.entries(KIND_GROUPS);
	const plain = entries.filter(([k]) => !k.includes(':')).map(([k]) => k);
	const kinds = plain.filter(
		(k) => off(KIND_GROUPS[k]) && !entries.some(([ka, g]) => ka.startsWith(`${k}:`) && !off(g))
	);
	const actions = entries
		.filter(([k, g]) => k.startsWith('moderation:') && off(g))
		.map(([k]) => k.slice('moderation:'.length));
	const out: string[] = [];
	if (kinds.length) out.push(`-@payload.body.kind:${kinds.join('|')}`);
	if (actions.length) out.push(`-@payload.body.action:${actions.join('|')}`);
	if (p.off.includes('other')) out.push(`@payload.body.kind:${plain.join('|')}`);
	return out.join(' ');
}

/** Whether `group` shows (is not switched off). */
export function groupOn(p: NotifyPrefs, group: string): boolean {
	return !p.off.includes(group);
}

/** `p` with `group` switched on or off. */
export function withGroup(p: NotifyPrefs, group: NotifyGroup, on: boolean): NotifyPrefs {
	const rest = p.off.filter((g) => g !== group);
	return { off: on ? rest : [...rest, group], quiet: { ...p.quiet } };
}

/** `p` with quiet hours changed (`tz` included: it is saved with them). */
export function withQuiet(p: NotifyPrefs, quiet: Partial<QuietHours>): NotifyPrefs {
	return { off: [...p.off], quiet: { ...p.quiet, ...quiet } };
}

/** Why quiet hours can't be saved as they stand; null when they can. */
export function quietError(q: QuietHours): 'time' | 'same' | null {
	if (!HHMM.test(q.from) || !HHMM.test(q.to)) return 'time';
	if (q.from === q.to) return 'same';
	return null;
}

/** Whether two settings are the same. */
export function samePrefs(a: NotifyPrefs, b: NotifyPrefs): boolean {
	return (
		a.off.length === b.off.length &&
		a.off.every((g, i) => g === b.off[i]) &&
		a.quiet.on === b.quiet.on &&
		a.quiet.from === b.quiet.from &&
		a.quiet.to === b.quiet.to &&
		a.quiet.tz === b.quiet.tz
	);
}
