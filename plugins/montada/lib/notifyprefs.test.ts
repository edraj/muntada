// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import * as app from '../../../src/lib/model/notifyPrefs';
import {
	ALWAYS,
	GROUPS,
	KIND_GROUPS,
	alertGroup,
	inQuietHours,
	switchedOff,
	wallMinutes
} from './notifyprefs.mjs';

const KINDS = [
	'reply',
	'side_reply',
	'follow_reply',
	'mention',
	'quote',
	'accepted',
	'follow_thread',
	'moderation',
	'duplicate',
	'follow_search',
	'toString',
	''
];
const ACTIONS = [
	null,
	'locked',
	'warned',
	'approved',
	'published_reply',
	'published_mention',
	'published_quote',
	'something_new'
];

describe("the plugin's copy of the alert groups", () => {
	it("is the app's, group for group and kind for kind", () => {
		expect([...GROUPS]).toEqual([...app.NOTIFY_GROUPS]);
		expect(ALWAYS).toBe(app.ALWAYS);
		expect({ ...KIND_GROUPS }).toEqual({ ...app.KIND_GROUPS });
		for (const kind of KINDS)
			for (const action of ACTIONS)
				expect(alertGroup(kind, action), `${kind}:${action}`).toBe(app.alertGroup(kind, action));
	});

	it('hides what the app hides: a group switched off, never moderation', () => {
		const offs = [[], ['replies'], ['mentions', 'other'], ['always', 'follows'], ['reactions']];
		for (const off of offs) {
			const prefs = app.toNotifyPrefs({ off, quiet: app.DEFAULT_QUIET });
			for (const kind of KINDS)
				for (const action of ACTIONS)
					expect(switchedOff({ off }, kind, action), `${off}/${kind}:${action}`).toBe(
						app.hidesByPrefs(prefs, { kind, action })
					);
		}
		expect(switchedOff(null, 'reply')).toBe(false);
		expect(switchedOff({ off: 'replies' }, 'reply')).toBe(false);
	});
});

const quiet = (from: string, to: string, tz: string, on = true) => ({
	off: [],
	quiet: { on, from, to, tz }
});
/** 2026-12-09 at hh:mm UTC. */
const utc = (hh: number, mm = 0) => Date.UTC(2026, 11, 9, hh, mm);

describe('quiet hours', () => {
	const hostTz = process.env.TZ;
	afterEach(() => {
		if (hostTz === undefined) delete process.env.TZ;
		else process.env.TZ = hostTz;
	});

	it('run from `from` (in) to `to` (out), across midnight, in the member’s zone', () => {
		// Baghdad is UTC+3 all year
		const q = quiet('22:00', '07:00', 'Asia/Baghdad');
		expect(inQuietHours(q, utc(18, 59))).toBe(false); // 21:59
		expect(inQuietHours(q, utc(19))).toBe(true); // 22:00
		expect(inQuietHours(q, utc(21, 30))).toBe(true); // 00:30
		expect(inQuietHours(q, utc(3, 59))).toBe(true); // 06:59
		expect(inQuietHours(q, utc(4))).toBe(false); // 07:00
		expect(inQuietHours(q, utc(12))).toBe(false); // 15:00
		// within one day
		const lunch = quiet('13:00', '15:00', 'UTC');
		expect(inQuietHours(lunch, utc(12, 59))).toBe(false);
		expect(inQuietHours(lunch, utc(13))).toBe(true);
		expect(inQuietHours(lunch, utc(15))).toBe(false);
	});

	it('follow daylight saving time', () => {
		const q = quiet('22:00', '07:00', 'Europe/Paris');
		// 20:30 UTC is 22:30 in Paris in July (UTC+2), 21:30 in January (UTC+1)
		expect(inQuietHours(q, Date.UTC(2026, 6, 1, 20, 30))).toBe(true);
		expect(inQuietHours(q, Date.UTC(2026, 0, 15, 20, 30))).toBe(false);
	});

	it("don't depend on the zone of the host dmart runs on", () => {
		const q = quiet('22:00', '07:00', 'Asia/Baghdad');
		for (const tz of ['Pacific/Kiritimati', 'America/Los_Angeles', 'UTC']) {
			process.env.TZ = tz;
			expect(inQuietHours(q, utc(19)), tz).toBe(true);
			expect(inQuietHours(q, utc(12)), tz).toBe(false);
			expect(wallMinutes(utc(21, 5), 'Asia/Baghdad'), tz).toBe(5); // 00:05, never 24:05
		}
	});

	it('are none when off, malformed, empty, or in a zone nobody knows', () => {
		const at = utc(20);
		expect(inQuietHours(quiet('22:00', '07:00', 'Asia/Baghdad', false), at)).toBe(false);
		expect(inQuietHours(quiet('22:00', '22:00', 'Asia/Baghdad'), at)).toBe(false);
		expect(inQuietHours(quiet('2200', '07:00', 'Asia/Baghdad'), at)).toBe(false);
		expect(inQuietHours(quiet('22:00', '07:00', 'Mars/Olympus_Mons'), at)).toBe(false);
		expect(inQuietHours(quiet('22:00', '07:00', ''), at)).toBe(false);
		expect(inQuietHours({ quiet: { on: 'true', from: '22:00', to: '07:00', tz: 'UTC' } }, at)).toBe(
			false
		);
		expect(inQuietHours(null, at)).toBe(false);
		expect(inQuietHours({ off: [] }, at)).toBe(false);
	});
});
