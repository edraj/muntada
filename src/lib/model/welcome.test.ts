import { describe, expect, it } from 'vitest';
import {
	WELCOME_DAYS,
	hasPictureOrBio,
	isNewAccount,
	parseWelcomeRecord,
	welcomeProgress,
	welcomeSteps,
	welcomeVerdict,
	withMarks,
	type WelcomeFacts
} from './welcome';

const DAY = 86_400_000;

/** Every fact known: a member who did nothing yet, on a forum with every step. */
const facts = (o: Partial<WelcomeFacts> = {}): WelcomeFacts => ({
	profile: false,
	rules: true,
	rulesRead: false,
	followOffered: true,
	follows: false,
	posted: false,
	pushOffered: true,
	pushOn: false,
	...o
});

describe('isNewAccount', () => {
	const now = new Date('2026-12-10T12:00:00Z');

	it('is under WELCOME_DAYS from the join date', () => {
		expect(isNewAccount(new Date(now.getTime() - DAY), now)).toBe(true);
		expect(isNewAccount(new Date(now.getTime() - (WELCOME_DAYS * DAY - 1)), now)).toBe(true);
		expect(isNewAccount(new Date(now.getTime() - WELCOME_DAYS * DAY), now)).toBe(false);
		expect(isNewAccount(new Date(now.getTime() - 400 * DAY), now)).toBe(false);
	});

	it('counts a join date ahead of the clock as new, and no join date as not', () => {
		expect(isNewAccount(new Date(now.getTime() + 60_000), now)).toBe(true);
		expect(isNewAccount(null, now)).toBe(false);
		expect(isNewAccount(undefined, now)).toBe(false);
	});
});

describe('welcomeSteps', () => {
	it('lists every step in order, push last and optional', () => {
		expect(welcomeSteps(facts())).toEqual([
			{ key: 'profile', done: false, optional: false },
			{ key: 'rules', done: false, optional: false },
			{ key: 'follow', done: false, optional: false },
			{ key: 'post', done: false, optional: false },
			{ key: 'push', done: false, optional: true }
		]);
	});

	it('leaves out the rules without a Rules page, follows on a forum without them, push where it is not offered', () => {
		const steps = welcomeSteps(
			facts({ rules: false, followOffered: false, follows: undefined, pushOffered: false })
		);
		expect(steps?.map((s) => s.key)).toEqual(['profile', 'post']);
	});

	it('marks each step from its fact', () => {
		const steps = welcomeSteps(
			facts({ profile: true, rulesRead: true, follows: true, posted: true, pushOn: true })
		);
		expect(steps?.every((s) => s.done)).toBe(true);
	});

	it('waits while a fact that decides a step is read', () => {
		for (const o of [
			{ profile: undefined },
			{ posted: undefined },
			{ followOffered: undefined },
			{ follows: undefined },
			{ pushOffered: undefined },
			{ pushOn: undefined }
		] as Partial<WelcomeFacts>[])
			expect(welcomeSteps(facts(o)), JSON.stringify(o)).toBeNull();
	});

	it('does not wait for the follows or the device where those steps are not offered', () => {
		expect(
			welcomeSteps(
				facts({ followOffered: false, follows: undefined, pushOffered: false, pushOn: undefined })
			)
		).not.toBeNull();
	});
});

describe('welcomeProgress and welcomeVerdict', () => {
	it('counts the needed steps only', () => {
		const steps = welcomeSteps(facts({ profile: true, rulesRead: true, pushOn: true }))!;
		expect(welcomeProgress(steps)).toEqual({ done: 2, total: 4 });
		expect(welcomeVerdict(steps)).toBe('show');
	});

	it('is done once every needed step is, with push still off', () => {
		const steps = welcomeSteps(
			facts({ profile: true, rulesRead: true, follows: true, posted: true, pushOn: false })
		)!;
		expect(welcomeProgress(steps)).toEqual({ done: 4, total: 4 });
		expect(welcomeVerdict(steps)).toBe('done');
	});

	it('is done with fewer steps on a forum without rules or follows', () => {
		const steps = welcomeSteps(
			facts({ rules: false, followOffered: false, profile: true, posted: true })
		)!;
		expect(welcomeProgress(steps)).toEqual({ done: 2, total: 2 });
		expect(welcomeVerdict(steps)).toBe('done');
	});

	it('waits while the steps are read', () => {
		expect(welcomeVerdict(null)).toBe('wait');
	});
});

describe('the record', () => {
	it('reads the true flags only; anything else is empty', () => {
		expect(parseWelcomeRecord('{"rules":true,"hidden":true,"done":false,"x":true}')).toEqual({
			rules: true,
			hidden: true
		});
		expect(parseWelcomeRecord('{"posted":true,"done":true}')).toEqual({ posted: true, done: true });
		for (const raw of [null, undefined, '', 'nope', '[true]', '3', 'null'])
			expect(parseWelcomeRecord(raw)).toEqual({});
	});

	it('adds marks, and keeps the same record when it holds them', () => {
		const r = { rules: true } as const;
		expect(withMarks(r, { rules: true })).toBe(r);
		expect(withMarks(r, { hidden: true })).toEqual({ rules: true, hidden: true });
	});
});

describe('hasPictureOrBio', () => {
	it('needs a picture or a bio that is more than spaces', () => {
		expect(hasPictureOrBio(null)).toBe(false);
		expect(hasPictureOrBio({ avatar: null, bio: '  ' })).toBe(false);
		expect(hasPictureOrBio({ avatar: null, bio: 'Hello' })).toBe(true);
		expect(hasPictureOrBio({ avatar: 'avatar.png', bio: '' })).toBe(true);
	});
});
