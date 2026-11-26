// How an event's times read (EventCard, the /events rows): in the reader's own zone, with its
// short name, and in the organiser's zone when it differs.
import type { ThreadEvent } from '$lib/model/event';
import type { Locale } from '$lib/model/types';

const tag = (l: Locale) => (l === 'ar' ? 'ar-u-nu-latn' : 'en');

export interface EventTimes {
	/** The month, short ("Dec"), and the day of the month ("24"), for the date block. */
	month: string;
	day: string;
	/** The date and time, with the end when there is one, and the zone's short name. */
	when: string;
	/** The reader's zone (IANA). */
	zone: string;
	/** The start in the organiser's zone (with its short name); '' when their clock reads the same. */
	organiser: string;
}

function readerZone(): string {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
	} catch {
		return 'UTC';
	}
}

export function eventTimes(
	e: ThreadEvent,
	locale: Locale,
	zone: string = readerZone()
): EventTimes {
	const l = tag(locale);
	const at = (opts: Intl.DateTimeFormatOptions, tz = zone) =>
		new Intl.DateTimeFormat(l, { ...opts, timeZone: tz });
	const full: Intl.DateTimeFormatOptions = {
		weekday: 'short',
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
		timeZoneName: 'short'
	};
	const start = new Date(e.start);
	let when: string;
	try {
		when = e.end ? at(full).formatRange(start, new Date(e.end)) : at(full).format(start);
	} catch {
		when = at(full).format(start);
	}
	let organiser: string;
	try {
		organiser = at(
			{ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' },
			e.tz
		).format(start);
	} catch {
		organiser = '';
	}
	// another zone's name with the same clock (UTC and Etc/GMT, London and Lisbon) adds nothing
	try {
		const wall = (tz: string) =>
			new Intl.DateTimeFormat('en', {
				year: 'numeric',
				month: '2-digit',
				day: '2-digit',
				hour: '2-digit',
				minute: '2-digit',
				hourCycle: 'h23',
				timeZone: tz
			}).format(start);
		if (wall(e.tz) === wall(zone)) organiser = '';
	} catch {
		// an unknown zone: keep what the organiser's line already says
	}
	return {
		month: at({ month: 'short' }).format(start),
		day: at({ day: 'numeric' }).format(start),
		when,
		zone,
		organiser
	};
}
