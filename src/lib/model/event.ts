/*
 * Events: like a poll, any thread can carry one (its title is the thread's). Stored in the
 * thread's body as `event`: the start and an optional end as epoch milliseconds, the author's
 * IANA time zone, a location and an online link. `until` is when it stops being upcoming (its end,
 * or an hour after its start when it has none): it lets one query per scope list the upcoming
 * events (`until` from now on, by start) and the past ones (`until` before now), with no read per
 * thread. Pure rules here: what a stored value reads as, what a form may save, its status now, and
 * what calendars are given.
 */

export interface ThreadEvent {
	/** When it starts, epoch ms. */
	start: number;
	/** When it ends, epoch ms (after the start); null: no end given. */
	end: number | null;
	/** The author's IANA time zone when they set it (e.g. Asia/Baghdad). */
	tz: string;
	/** Where it is held ('' for none). */
	location: string;
	/** The online link (http or https), or null. */
	link: string | null;
	/** end, or start + DEFAULT_LENGTH_MS: until when it is upcoming or happening (for the lists). */
	until: number;
}

/** What the author fills in; `until` is derived. */
export type EventInput = Omit<ThreadEvent, 'until'>;

/** How long an event without an end counts as happening (and lasts in calendars). */
export const DEFAULT_LENGTH_MS = 60 * 60_000;
export const LOCATION_MAX = 200;
export const LINK_MAX = 500;
const TZ_MAX = 64;

/** `until` for an event: its end, else an hour after its start. */
export function untilOf(e: Pick<ThreadEvent, 'start' | 'end'>): number {
	return e.end ?? e.start + DEFAULT_LENGTH_MS;
}

/** An event as stored from what the author filled in (with `until`). */
export function storedEvent(e: EventInput): ThreadEvent {
	return {
		start: e.start,
		end: e.end,
		tz: e.tz,
		location: e.location.trim(),
		link: e.link?.trim() || null,
		until: untilOf(e)
	};
}

const isMs = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Whether `v` is an http(s) link the app may show (and nothing else: no script or data URL). */
export function isEventLink(v: unknown): v is string {
	if (typeof v !== 'string' || !v.trim() || v.length > LINK_MAX) return false;
	try {
		const u = new URL(v.trim());
		return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname;
	} catch {
		return false;
	}
}

/** Whether `tz` is a time zone this browser knows. */
export function isTimeZone(tz: unknown): tz is string {
	if (typeof tz !== 'string' || !tz || tz.length > TZ_MAX) return false;
	try {
		new Intl.DateTimeFormat('en', { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}

/**
 * A stored event with every key the app reads, or null when there is none or it is unusable (no
 * start). dmart leaves stored nulls and empty strings out of what it returns. An end that is not
 * after the start is none; a link that is not http(s) is none; an unknown zone reads as UTC.
 */
export function normalizeEvent(raw: unknown): ThreadEvent | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const r = raw as Record<string, unknown>;
	if (!isMs(r.start)) return null;
	const start = Math.trunc(r.start);
	const end = isMs(r.end) && r.end > start ? Math.trunc(r.end) : null;
	return {
		start,
		end,
		tz: isTimeZone(r.tz) ? r.tz : 'UTC',
		location: typeof r.location === 'string' ? r.location.slice(0, LOCATION_MAX) : '',
		link: isEventLink(r.link) ? r.link.trim() : null,
		until: untilOf({ start, end })
	};
}

export type EventFieldError = 'start' | 'end' | 'link' | 'location';

/**
 * The event after an edit of some of its fields in a browser in `zone`: setting the start or the
 * end (typed in that browser's time) makes `zone` the event's; any other change keeps the
 * organiser's zone (a moderator elsewhere fixing the place must not move it).
 */
export function withEdit(e: EventInput, patch: Partial<EventInput>, zone: string): EventInput {
	const timed = 'start' in patch || 'end' in patch;
	return { ...e, ...patch, tz: timed ? zone : e.tz };
}

/** What makes the author's event unsavable, by field (empty when it can be saved). */
export function eventErrors(e: EventInput): Partial<Record<EventFieldError, string>> {
	const errs: Partial<Record<EventFieldError, string>> = {};
	if (!isMs(e.start)) errs.start = 'events.err_start';
	if (e.end !== null && (!isMs(e.end) || (isMs(e.start) && e.end <= e.start)))
		errs.end = 'events.err_end';
	if (e.link && !isEventLink(e.link)) errs.link = 'events.err_link';
	if (e.location.length > LOCATION_MAX) errs.location = 'events.err_location';
	return errs;
}

export type EventStatus = 'upcoming' | 'live' | 'ended';

/** Before its start, between its start and `until`, or after. */
export function eventStatus(e: ThreadEvent, now: number = Date.now()): EventStatus {
	if (now < e.start) return 'upcoming';
	return now < e.until ? 'live' : 'ended';
}

/** The browser's own time zone (the author's, when they set an event). */
export function browserTimeZone(): string {
	try {
		const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return isTimeZone(tz) ? tz : 'UTC';
	} catch {
		return 'UTC';
	}
}

/* ------------------------------------------------------------------ calendars */

/** An instant as iCalendar / Google Calendar UTC: 20261224T183000Z. */
export function calendarStamp(ms: number): string {
	return new Date(ms)
		.toISOString()
		.replace(/[-:]/g, '')
		.replace(/\.\d{3}/, '');
}

/** Control characters other than line breaks: never written to a calendar line. */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROLS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

/**
 * A value as it may stand on one content line: no control character and no line break at all
 * (members write titles and places through dmart's API too, and a lone CR is a line break to
 * some parsers: it could start a property of its own). Line breaks become nothing here.
 */
function icsRaw(s: string): string {
	return s.replace(/\r\n|\r|\n/g, '').replace(CONTROLS, '');
}

/** iCalendar TEXT escaping (RFC 5545 §3.3.11): every line break (CRLF, CR or LF) as `\n`. */
function icsText(s: string): string {
	return s
		.replace(CONTROLS, '')
		.replace(/\\/g, '\\\\')
		.replace(/;/g, '\\;')
		.replace(/,/g, '\\,')
		.replace(/\r\n|\r|\n/g, '\\n');
}

/** Folds a content line at 75 octets (RFC 5545 §3.1), never inside a UTF-8 sequence. */
function fold(line: string): string {
	const enc = new TextEncoder();
	const out: string[] = [];
	let cur = '';
	let size = 0;
	for (const ch of line) {
		const n = enc.encode(ch).length;
		if (size + n > (out.length ? 74 : 75)) {
			out.push(cur);
			cur = '';
			size = 0;
		}
		cur += ch;
		size += n;
	}
	out.push(cur);
	return out.join('\r\n ');
}

export interface CalendarEntry {
	/** A stable id (the thread's uuid). */
	uid: string;
	title: string;
	/** The thread's address (absolute). */
	url: string;
	event: ThreadEvent;
}

/** The event as an iCalendar file (UTC times; an event without an end lasts an hour). */
export function icsFile(c: CalendarEntry, now: number = Date.now()): string {
	const e = c.event;
	const lines = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//Montada//Events//EN',
		'CALSCALE:GREGORIAN',
		'METHOD:PUBLISH',
		'BEGIN:VEVENT',
		`UID:${icsRaw(c.uid)}@montada`,
		`DTSTAMP:${calendarStamp(now)}`,
		`DTSTART:${calendarStamp(e.start)}`,
		`DTEND:${calendarStamp(untilOf(e))}`,
		`SUMMARY:${icsText(c.title)}`,
		...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
		`URL:${icsRaw(c.url)}`,
		`DESCRIPTION:${icsText([e.link, c.url].filter(Boolean).join('\n'))}`,
		'END:VEVENT',
		'END:VCALENDAR'
	];
	return lines.map(fold).join('\r\n') + '\r\n';
}

/** A Google Calendar "add event" link for the event. */
export function googleCalendarUrl(c: CalendarEntry): string {
	const e = c.event;
	const q = new URLSearchParams({
		action: 'TEMPLATE',
		text: c.title,
		dates: `${calendarStamp(e.start)}/${calendarStamp(untilOf(e))}`,
		details: [e.link, c.url].filter(Boolean).join('\n'),
		ctz: e.tz
	});
	if (e.location) q.set('location', e.location);
	return `https://calendar.google.com/calendar/render?${q}`;
}

/** A file name for the event's .ics: the title's letters and digits, dashes between. */
export function icsFileName(title: string): string {
	const base = title
		.normalize('NFKC')
		.replace(/[^\p{L}\p{N}]+/gu, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 60);
	return `${base || 'event'}.ics`;
}
