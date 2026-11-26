import { describe, expect, it } from 'vitest';
import type { ThreadEvent } from '$lib/model/event';
import { eventTimes } from './eventTimes';

const START = Date.UTC(2026, 11, 6, 15, 27);

const event = (tz: string): ThreadEvent => ({
	start: START,
	end: null,
	tz,
	location: '',
	link: null,
	until: START + 3_600_000
});

describe('eventTimes', () => {
	it("gives the organiser's time when their clock reads differently", () => {
		const t = eventTimes(event('Asia/Baghdad'), 'en', 'UTC');
		expect(t.organiser).toContain('6:27');
	});

	it("gives no organiser's time when both clocks read the same, whatever the zone's name", () => {
		expect(eventTimes(event('UTC'), 'en', 'Etc/GMT').organiser).toBe('');
		expect(eventTimes(event('Europe/London'), 'en', 'Europe/Lisbon').organiser).toBe('');
		expect(eventTimes(event('Asia/Baghdad'), 'en', 'Asia/Baghdad').organiser).toBe('');
	});
});
