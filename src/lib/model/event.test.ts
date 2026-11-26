import { describe, expect, it } from 'vitest';
import {
	calendarStamp,
	DEFAULT_LENGTH_MS,
	eventErrors,
	eventStatus,
	googleCalendarUrl,
	icsFile,
	icsFileName,
	isEventLink,
	normalizeEvent,
	storedEvent,
	untilOf,
	withEdit,
	type CalendarEntry
} from './event';

const START = Date.UTC(2026, 11, 24, 15, 30); // 2026-12-24T15:30:00Z
const HOUR = 3_600_000;

describe('normalizeEvent', () => {
	it('reads nothing, or anything without a start, as none', () => {
		for (const v of [undefined, null, 'x', [], {}, { start: 'soon' }, { start: -5 }])
			expect(normalizeEvent(v)).toBeNull();
	});

	it('fills what dmart leaves out, and derives until from the end or an hour', () => {
		expect(normalizeEvent({ start: START, tz: 'Asia/Baghdad' })).toEqual({
			start: START,
			end: null,
			tz: 'Asia/Baghdad',
			location: '',
			link: null,
			until: START + DEFAULT_LENGTH_MS
		});
		expect(
			normalizeEvent({ start: START, end: START + 3 * HOUR, tz: 'UTC', until: 1 })?.until
		).toBe(START + 3 * HOUR);
	});

	it('drops an end before the start, an unsafe link and an unknown zone', () => {
		const e = normalizeEvent({
			start: START,
			end: START - HOUR,
			tz: 'Mars/Olympus',
			link: 'javascript:alert(1)',
			location: 'Hall A'
		});
		expect(e).toMatchObject({ end: null, tz: 'UTC', link: null, location: 'Hall A' });
	});
});

describe('isEventLink', () => {
	it('takes http(s) links only', () => {
		expect(isEventLink('https://meet.example/abc')).toBe(true);
		expect(isEventLink('http://example.com')).toBe(true);
		for (const v of ['', 'meet.example', 'javascript:alert(1)', 'data:text/html,x', 'ftp://x', 5])
			expect(isEventLink(v)).toBe(false);
	});
});

describe('eventErrors', () => {
	const ok = { start: START, end: null, tz: 'UTC', location: '', link: null };
	it('passes a good event', () => {
		expect(eventErrors(ok)).toEqual({});
		expect(eventErrors({ ...ok, end: START + HOUR, link: 'https://x.example' })).toEqual({});
	});
	it('names each bad field', () => {
		expect(eventErrors({ ...ok, start: 0 })).toEqual({ start: 'events.err_start' });
		expect(eventErrors({ ...ok, end: START })).toEqual({ end: 'events.err_end' });
		expect(eventErrors({ ...ok, link: 'not a link' })).toEqual({ link: 'events.err_link' });
		expect(eventErrors({ ...ok, location: 'x'.repeat(201) })).toEqual({
			location: 'events.err_location'
		});
	});
});

describe('storedEvent and eventStatus', () => {
	it('stores the trimmed fields and until', () => {
		expect(
			storedEvent({ start: START, end: null, tz: 'UTC', location: '  Hall ', link: '  ' })
		).toEqual({
			start: START,
			end: null,
			tz: 'UTC',
			location: 'Hall',
			link: null,
			until: START + HOUR
		});
		expect(untilOf({ start: START, end: START + 5 })).toBe(START + 5);
	});

	it('is upcoming before the start, live until its end (or an hour), then ended', () => {
		const e = normalizeEvent({ start: START, tz: 'UTC' })!;
		expect(eventStatus(e, START - 1)).toBe('upcoming');
		expect(eventStatus(e, START)).toBe('live');
		expect(eventStatus(e, START + HOUR - 1)).toBe('live');
		expect(eventStatus(e, START + HOUR)).toBe('ended');
	});
});

describe('calendars', () => {
	const entry: CalendarEntry = {
		uid: 'abc123',
		title: 'Supper club, round 2; bring bread',
		url: 'https://forum.example/t/general/x',
		event: normalizeEvent({
			start: START,
			end: START + 2 * HOUR,
			tz: 'Asia/Baghdad',
			location: 'Hall A, 2nd floor',
			link: 'https://meet.example/abc'
		})!
	};

	it('stamps instants in UTC', () => {
		expect(calendarStamp(START)).toBe('20261224T153000Z');
	});

	it('writes an iCalendar event with escaped text and CRLF lines', () => {
		const ics = icsFile(entry, START - HOUR);
		expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
		expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
		expect(ics).toContain('UID:abc123@montada');
		expect(ics).toContain('DTSTART:20261224T153000Z');
		expect(ics).toContain('DTEND:20261224T173000Z');
		expect(ics).toContain('SUMMARY:Supper club\\, round 2\\; bring bread');
		expect(ics).toContain('LOCATION:Hall A\\, 2nd floor');
		expect(ics).toContain(
			'DESCRIPTION:https://meet.example/abc\\nhttps://forum.example/t/general/x'
		);
		for (const line of ics.split('\r\n'))
			expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
	});

	it('folds a long Arabic title without splitting a character', () => {
		const ics = icsFile({ ...entry, title: 'عشاء '.repeat(30) });
		const unfolded = ics.replace(/\r\n /g, '');
		expect(unfolded).toContain(`SUMMARY:${'عشاء '.repeat(30)}`);
	});

	it('lets no CR, LF or other control character start a property of its own', () => {
		const sneaky: CalendarEntry = {
			...entry,
			uid: 'abc\rATTENDEE:mailto:x@evil.example',
			url: 'https://forum.example/t/general/x\rURL:https://evil.example',
			title:
				'Supper\rURL:https://evil.example\nATTENDEE:mailto:a@evil.example\r\nX: y\u0000\u0007\u001b\u007f',
			event: {
				...entry.event,
				location: 'Hall\rATTENDEE:mailto:b@evil.example',
				link: 'https://meet.example/abc'
			}
		};
		const ics = icsFile(sneaky, START - HOUR);
		// unfolded, every line break left is a real CRLF between properties
		const lines = ics.replace(/\r\n /g, '').split('\r\n');
		expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
		expect(lines.filter((l) => /^(URL|ATTENDEE|X):/.test(l))).toEqual([
			'URL:https://forum.example/t/general/xURL:https://evil.example'
		]);
		expect(lines).toContain(
			'SUMMARY:Supper\\nURL:https://evil.example\\nATTENDEE:mailto:a@evil.example\\nX: y'
		);
		expect(lines).toContain('LOCATION:Hall\\nATTENDEE:mailto:b@evil.example');
		expect(lines).toContain('UID:abcATTENDEE:mailto:x@evil.example@montada');
		// eslint-disable-next-line no-control-regex -- no control character may be left
		expect(ics).not.toMatch(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/);
	});

	it('gives an hour to an event without an end', () => {
		const ics = icsFile({ ...entry, event: normalizeEvent({ start: START, tz: 'UTC' })! });
		expect(ics).toContain('DTEND:20261224T163000Z');
		expect(ics).not.toContain('LOCATION:');
	});

	it('links to Google Calendar with the dates, zone, place and details', () => {
		const u = new URL(googleCalendarUrl(entry));
		expect(u.origin + u.pathname).toBe('https://calendar.google.com/calendar/render');
		expect(u.searchParams.get('action')).toBe('TEMPLATE');
		expect(u.searchParams.get('text')).toBe(entry.title);
		expect(u.searchParams.get('dates')).toBe('20261224T153000Z/20261224T173000Z');
		expect(u.searchParams.get('ctz')).toBe('Asia/Baghdad');
		expect(u.searchParams.get('location')).toBe('Hall A, 2nd floor');
		expect(u.searchParams.get('details')).toContain(entry.url);
	});

	it('names the file after the title', () => {
		expect(icsFileName('Supper club: round 2!')).toBe('Supper-club-round-2.ics');
		expect(icsFileName('عشاء الجمعة')).toBe('عشاء-الجمعة.ics');
		expect(icsFileName('!!!')).toBe('event.ics');
	});
});

describe('withEdit', () => {
	const e = { start: START, end: null, tz: 'Asia/Baghdad', location: 'Hall', link: null };
	it('keeps the organiser’s zone when only the place or the link changes', () => {
		expect(withEdit(e, { location: 'Hall B' }, 'Europe/Paris')).toEqual({
			...e,
			location: 'Hall B'
		});
		expect(withEdit(e, { link: 'https://x.example' }, 'Europe/Paris').tz).toBe('Asia/Baghdad');
	});
	it('takes the editor’s zone when they set the start or the end (in their own time)', () => {
		expect(withEdit(e, { start: START + HOUR }, 'Europe/Paris')).toEqual({
			...e,
			start: START + HOUR,
			tz: 'Europe/Paris'
		});
		expect(withEdit(e, { end: START + 2 * HOUR }, 'Europe/Paris').tz).toBe('Europe/Paris');
	});
});
