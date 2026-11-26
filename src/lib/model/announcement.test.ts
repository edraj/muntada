import { describe, expect, it } from 'vitest';
import {
	ANNOUNCEMENT_MAX,
	announcementErrors,
	announcementKey,
	announcementPlain,
	announcementShown,
	blankAnnouncement,
	normalizeAnnouncement,
	type Announcement
} from './announcement';

const on = (o: Partial<Announcement> = {}): Announcement => ({
	...blankAnnouncement(),
	on: true,
	text: 'Maintenance **tonight**',
	...o
});

describe('normalizeAnnouncement', () => {
	it('reads nothing, or anything but an object, as none', () => {
		for (const v of [undefined, null, 'x', 3, []]) expect(normalizeAnnouncement(v)).toBeNull();
	});

	it('fills what dmart leaves out and what is unknown with the defaults', () => {
		expect(normalizeAnnouncement({ on: true, tone: 'loud', audience: 'robots' })).toEqual({
			on: true,
			text: '',
			tone: 'info',
			audience: 'everyone',
			ends_at: null
		});
		expect(
			normalizeAnnouncement({
				on: 'yes',
				text: 'Hi',
				tone: 'warning',
				audience: 'members',
				ends_at: 1796303000000.7
			})
		).toEqual({
			on: false,
			text: 'Hi',
			tone: 'warning',
			audience: 'members',
			ends_at: 1796303000000
		});
	});

	it('cuts a hand-edited text at the limit, so every later save still passes', () => {
		const a = normalizeAnnouncement({
			on: true,
			text: 'x'.repeat(400),
			tone: 'info',
			audience: 'everyone'
		});
		expect(a?.text).toHaveLength(ANNOUNCEMENT_MAX);
		expect(announcementErrors(a)).toEqual([]);
	});
});

describe('announcementErrors', () => {
	it('passes none, an empty one that is off, and a good one', () => {
		expect(announcementErrors(null)).toEqual([]);
		expect(announcementErrors(blankAnnouncement())).toEqual([]);
		expect(announcementErrors(on({ ends_at: 1796303000000 }))).toEqual([]);
	});

	it('refuses a text past 280 characters, an empty one shown, and a bad end', () => {
		expect(announcementErrors(on({ text: 'x'.repeat(281) }))).toEqual([
			'announcement.err_too_long'
		]);
		expect(announcementErrors(on({ text: '  ' }))).toEqual(['announcement.err_empty']);
		expect(announcementErrors(on({ ends_at: -5 }))).toEqual(['announcement.err_invalid']);
		expect(announcementErrors(on({ tone: 'loud' as never }))).toEqual(['announcement.err_invalid']);
	});
});

describe('announcementShown', () => {
	const visitor = { signedIn: false, member: false };
	const member = { signedIn: true, member: true };

	it('shows an announcement that is on and has text, to its audience', () => {
		expect(announcementShown(on(), visitor)).toBe(true);
		expect(announcementShown(on(), member)).toBe(true);
		expect(announcementShown(on({ audience: 'visitors' }), visitor)).toBe(true);
		expect(announcementShown(on({ audience: 'visitors' }), member)).toBe(false);
		expect(announcementShown(on({ audience: 'members' }), member)).toBe(true);
		expect(announcementShown(on({ audience: 'members' }), visitor)).toBe(false);
		// signed in without the member role: not a visitor, not a member
		const account = { signedIn: true, member: false };
		expect(announcementShown(on({ audience: 'visitors' }), account)).toBe(false);
		expect(announcementShown(on({ audience: 'members' }), account)).toBe(false);
	});

	it('hides one that is off, empty, missing, or past its end', () => {
		expect(announcementShown(on({ on: false }), visitor)).toBe(false);
		expect(announcementShown(on({ text: ' ' }), visitor)).toBe(false);
		expect(announcementShown(null, visitor)).toBe(false);
		expect(announcementShown(undefined, visitor)).toBe(false);
		expect(announcementShown(on({ ends_at: 1000 }), { ...visitor, now: 999 })).toBe(true);
		expect(announcementShown(on({ ends_at: 1000 }), { ...visitor, now: 1000 })).toBe(false);
	});
});

describe('announcementKey', () => {
	it('is the same for the same text and changes with it', () => {
		expect(announcementKey('Hello')).toBe(announcementKey('Hello'));
		expect(announcementKey('Hello')).not.toBe(announcementKey('Hello!'));
		expect(announcementKey('')).toMatch(/^[0-9a-f]{8}$/);
		expect(announcementKey('صيانة الليلة')).toMatch(/^[0-9a-f]{8}$/);
	});
});

describe('announcementPlain', () => {
	it('is the text the bar shows before its markdown renders: marks and link targets out', () => {
		expect(
			announcementPlain('Maintenance **tonight** at *ten*: see [status](https://s.example)')
		).toBe('Maintenance tonight at ten: see status');
		expect(announcementPlain('__bold__ and _it_ and ***both***')).toBe('bold and it and both');
		expect(announcementPlain('صيانة **الليلة**')).toBe('صيانة الليلة');
		expect(announcementPlain('a * b, snake_case_word, 2*3')).toBe('a * b, snake_case_word, 2*3');
	});
});
