import { describe, expect, it } from 'vitest';
import { notifyPrefsSchema } from './schemas';
import {
	ALWAYS,
	DEFAULT_NOTIFY_PREFS,
	HHMM,
	KIND_GROUPS,
	NOTIFY_GROUPS,
	TIME_ZONE,
	alertGroup,
	groupOn,
	hidesByPrefs,
	inboxClauses,
	notifyPrefsBody,
	quietError,
	samePrefs,
	settingsGroups,
	toNotifyPrefs,
	withGroup,
	withQuiet
} from './notifyPrefs';

describe('alert groups', () => {
	it('put each kind the forum writes in a group, moderation in none', () => {
		expect(alertGroup('reply')).toBe('replies');
		expect(alertGroup('side_reply')).toBe('replies');
		expect(alertGroup('follow_reply')).toBe('replies');
		expect(alertGroup('mention')).toBe('mentions');
		expect(alertGroup('quote')).toBe('mentions');
		expect(alertGroup('accepted')).toBe('reactions');
		expect(alertGroup('follow_thread')).toBe('follows');
		// a new thread matching a saved search: with the other new-thread alerts
		expect(alertGroup('follow_search')).toBe('follows');
		// a duplicate mark on the member's own thread is a moderation notice too
		expect(alertGroup('duplicate')).toBe(ALWAYS);
		for (const action of [
			'pinned',
			'locked',
			'deleted',
			'moved',
			'warned',
			'suspended',
			'unsuspended',
			'approved',
			'rejected',
			null,
			'something_new'
		])
			expect(alertGroup('moderation', action), String(action)).toBe(ALWAYS);
	});

	it("put a post published from the queue with the alert it stands for (it's no moderation of the member)", () => {
		expect(alertGroup('moderation', 'published_reply')).toBe('replies');
		expect(alertGroup('moderation', 'published_mention')).toBe('mentions');
		expect(alertGroup('moderation', 'published_quote')).toBe('mentions');
		// an action only counts with its own kind
		expect(alertGroup('reply', 'published_mention')).toBe('replies');
	});

	it('put any kind the map does not name in Other', () => {
		expect(alertGroup('something_new')).toBe('other');
		expect(alertGroup('toString')).toBe('other');
		expect(alertGroup('constructor', 'x')).toBe('other');
		expect(alertGroup(undefined)).toBe('other');
		expect(alertGroup(7)).toBe('other');
	});

	it('map only to known groups', () => {
		for (const [k, g] of Object.entries(KIND_GROUPS))
			expect([...NOTIFY_GROUPS, ALWAYS], k).toContain(g);
	});

	it('offer a switch for each group an alert is in, and Other', () => {
		expect(settingsGroups()).toEqual(['replies', 'mentions', 'reactions', 'follows', 'other']);
	});
});

describe('notification settings', () => {
	it('read a stored body, anything malformed as the default', () => {
		expect(toNotifyPrefs(null)).toEqual(DEFAULT_NOTIFY_PREFS);
		expect(toNotifyPrefs({ off: 'replies', quiet: 'yes' })).toEqual(DEFAULT_NOTIFY_PREFS);
		expect(
			toNotifyPrefs({
				off: ['follows', 'follows', 'Bad Name', 3, 'later_group'],
				quiet: { on: true, from: '23:30', to: '6:00', tz: 'Asia/Baghdad' }
			})
		).toEqual({
			// a later version's group survives a save
			off: ['follows', 'later_group'],
			quiet: { on: true, from: '23:30', to: '07:00', tz: 'Asia/Baghdad' }
		});
		expect(toNotifyPrefs({ off: [], quiet: { on: 'yes', tz: '<script>' } }).quiet).toEqual({
			on: false,
			from: '22:00',
			to: '07:00',
			tz: ''
		});
	});

	it('hide the alerts of a group switched off, never a moderation notice', () => {
		const p = withGroup(DEFAULT_NOTIFY_PREFS, 'replies', false);
		expect(hidesByPrefs(p, { kind: 'reply' })).toBe(true);
		expect(hidesByPrefs(p, { kind: 'moderation', action: 'published_reply' })).toBe(true);
		expect(hidesByPrefs(p, { kind: 'mention' })).toBe(false);
		expect(hidesByPrefs(p, { kind: 'moderation', action: 'locked' })).toBe(false);
		expect(hidesByPrefs(DEFAULT_NOTIFY_PREFS, { kind: 'reply' })).toBe(false);
		// a member who writes `always` into their own entry still gets moderation notices
		const forged = toNotifyPrefs({ off: ['always'], quiet: DEFAULT_NOTIFY_PREFS.quiet });
		expect(hidesByPrefs(forged, { kind: 'moderation', action: 'suspended' })).toBe(false);
		const other = withGroup(DEFAULT_NOTIFY_PREFS, 'other', false);
		expect(hidesByPrefs(other, { kind: 'something_new' })).toBe(true);
		expect(hidesByPrefs(other, { kind: 'duplicate' })).toBe(false);
		expect(hidesByPrefs(other, { kind: 'reply' })).toBe(false);
	});

	it('switch a group on and off, and change quiet hours, without touching the rest', () => {
		const off = withGroup(withGroup(DEFAULT_NOTIFY_PREFS, 'follows', false), 'mentions', false);
		expect(off.off).toEqual(['follows', 'mentions']);
		expect(groupOn(off, 'mentions')).toBe(false);
		const back = withGroup(off, 'follows', true);
		expect(back.off).toEqual(['mentions']);
		expect(groupOn(back, 'follows')).toBe(true);
		expect(withGroup(back, 'mentions', false).off).toEqual(['mentions']);
		const q = withQuiet(back, { on: true, tz: 'Europe/Paris' });
		expect(q).toEqual({
			off: ['mentions'],
			quiet: { on: true, from: '22:00', to: '07:00', tz: 'Europe/Paris' }
		});
		expect(samePrefs(q, back)).toBe(false);
		expect(samePrefs(withQuiet(q, {}), q)).toBe(true);
		expect(DEFAULT_NOTIFY_PREFS.off).toEqual([]);
	});

	it('leave a switched-off group out of inbox queries, from the map', () => {
		const off = (...g: Parameters<typeof withGroup>[1][]) =>
			g.reduce((p, x) => withGroup(p, x, false), DEFAULT_NOTIFY_PREFS);
		expect(inboxClauses(DEFAULT_NOTIFY_PREFS)).toBe('');
		expect(inboxClauses(off('replies'))).toBe(
			'-@payload.body.kind:reply|side_reply|follow_reply -@payload.body.action:published_reply'
		);
		expect(inboxClauses(off('mentions', 'follows'))).toBe(
			'-@payload.body.kind:mention|quote|follow_thread|follow_search -@payload.body.action:published_mention|published_quote'
		);
		expect(inboxClauses(off('reactions'))).toBe('-@payload.body.kind:accepted');
		// Other: only the kinds the map names (moderation among them)
		expect(inboxClauses(off('other'))).toBe(
			'@payload.body.kind:reply|side_reply|follow_reply|mention|quote|accepted|follow_thread|follow_search|moderation|duplicate'
		);
		// a group no alert is in, or `always` written by hand: nothing to leave out
		expect(inboxClauses(off('badges'))).toBe('');
		expect(
			inboxClauses(toNotifyPrefs({ off: ['always'], quiet: DEFAULT_NOTIFY_PREFS.quiet }))
		).toBe('');
	});

	it('send every field when saved', () => {
		const p = withQuiet(DEFAULT_NOTIFY_PREFS, { tz: 'UTC' });
		expect(notifyPrefsBody(p)).toEqual({
			off: [],
			quiet: { on: false, from: '22:00', to: '07:00', tz: 'UTC' }
		});
	});

	it('take quiet hours with two different times', () => {
		const q = DEFAULT_NOTIFY_PREFS.quiet;
		expect(quietError(q)).toBeNull();
		expect(quietError({ ...q, from: '07:00' })).toBe('same');
		expect(quietError({ ...q, to: '' })).toBe('time');
		expect(quietError({ ...q, from: '24:00' })).toBe('time');
	});

	it('match the schema the install writes', () => {
		const { off, quiet } = notifyPrefsSchema.properties;
		expect(off.items.pattern).toBe('^[a-z][a-z_]{0,31}$');
		expect(quiet.properties.from.pattern).toBe(HHMM.source);
		// dmart stores no empty list or text: `off` and `tz` may be missing
		expect(quiet.required).toEqual(['on', 'from', 'to']);
		expect(notifyPrefsSchema.required).toEqual(['quiet']);
		for (const tz of ['Asia/Baghdad', 'America/Argentina/Buenos_Aires', 'Etc/GMT+3', 'UTC'])
			expect(TIME_ZONE.test(tz), tz).toBe(true);
		for (const tz of ['', '/etc', 'Asia/Bag dad', '<b>'])
			expect(TIME_ZONE.test(tz), tz).toBe(false);
	});
});
