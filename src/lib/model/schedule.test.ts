import { describe, expect, it } from 'vitest';
import type { MontadaStatus } from '$lib/dmart/client';
import {
	JOBS_FRESH_MS,
	SCHEDULE_MAX_MS,
	SCHEDULE_MIN_MS,
	fromLocalInput,
	jobsRunning,
	localInputValue,
	scheduleError,
	toScheduled
} from './schedule';

const NOW = new Date('2026-12-09T10:00:00Z');

describe('jobsRunning: "Publish later" shows only while the scheduler runs for this forum', () => {
	const status = (
		run: Partial<NonNullable<MontadaStatus['plugins'][string]['run']>> | null,
		o = {}
	) =>
		({
			space: 'montada',
			plugins: {
				montada_jobs: {
					active: true,
					version: '1.0.0',
					...(run ? { run: { at: NOW, ageMs: 30_000, ok: true, ready: true, ...run } } : {}),
					...o
				}
			}
		}) as MontadaStatus;

	it('a recent run that worked on an updated forum', () => {
		expect(jobsRunning(status({}), 'montada')).toBe(true);
	});

	it('not without montada_api, for another forum, off, never run, failing, not updated or stopped', () => {
		expect(jobsRunning(null, 'montada')).toBe(false);
		expect(jobsRunning(status({}), 'other')).toBe(false);
		expect(jobsRunning(status({}, { active: false }), 'montada')).toBe(false);
		expect(jobsRunning(status(null), 'montada')).toBe(false);
		expect(jobsRunning(status({ ok: false }), 'montada')).toBe(false);
		expect(jobsRunning(status({ ready: false }), 'montada')).toBe(false);
		expect(jobsRunning(status({ ageMs: JOBS_FRESH_MS }), 'montada')).toBe(false);
		expect(jobsRunning({ space: 'montada', plugins: {} }, 'montada')).toBe(false);
	});
});

describe('the publish time', () => {
	it('5 minutes to 90 days ahead', () => {
		const at = (ms: number) => new Date(NOW.getTime() + ms);
		expect(scheduleError(at(SCHEDULE_MIN_MS), NOW)).toBeNull();
		expect(scheduleError(at(SCHEDULE_MAX_MS), NOW)).toBeNull();
		expect(scheduleError(at(SCHEDULE_MIN_MS - 1), NOW)).toBe('too_soon');
		expect(scheduleError(at(-60_000), NOW)).toBe('too_soon');
		expect(scheduleError(at(SCHEDULE_MAX_MS + 1), NOW)).toBe('too_late');
		expect(scheduleError(null, NOW)).toBe('invalid');
		expect(scheduleError(new Date('nope'), NOW)).toBe('invalid');
	});

	it('a datetime-local value is the author’s own wall clock, both ways', () => {
		const d = new Date(2026, 11, 24, 9, 5);
		expect(localInputValue(d)).toBe('2026-12-24T09:05');
		expect(fromLocalInput('2026-12-24T09:05')?.getTime()).toBe(d.getTime());
		expect(fromLocalInput('')).toBeNull();
		expect(fromLocalInput('tomorrow')).toBeNull();
	});
});

describe('toScheduled', () => {
	const rec = (o: Record<string, unknown> = {}, body: Record<string, unknown> = {}) => ({
		subpath: '/scheduled/alice/general',
		shortname: 'abc',
		attributes: {
			created_at: '2026-12-09T09:00:00.000000',
			payload: {
				content_type: 'json',
				schema_shortname: 'thread_discussion',
				body: { title: 'T', body: 'B', tags: ['x', 1], publish_at: NOW.getTime(), ...body }
			}
		},
		...o
	});

	it('reads a member’s scheduled thread', () => {
		expect(toScheduled(rec())).toMatchObject({
			ref: { subpath: '/scheduled/alice/general', shortname: 'abc' },
			author: 'alice',
			category: 'general',
			title: 'T',
			body: 'B',
			tags: ['x'],
			publishAt: NOW,
			failed: null
		});
	});

	it('says why the forum could not publish it (an unknown reason reads as failed)', () => {
		expect(toScheduled(rec({}, { publish_failed: true, publish_error: 'suspended' }))?.failed).toBe(
			'suspended'
		);
		expect(toScheduled(rec({}, { publish_failed: true, publish_error: '<b>' }))?.failed).toBe(
			'failed'
		);
		expect(toScheduled(rec({}, { publish_error: 'suspended' }))?.failed).toBeNull();
	});

	it('is nothing for the jobs account’s staging copies, other places or broken records', () => {
		expect(toScheduled(rec({}, { publish_at: undefined }))).toBeNull();
		expect(toScheduled(rec({ subpath: '/scheduled/montada_jobs' }))).toBeNull();
		expect(toScheduled(rec({ subpath: '/pending/alice/general' }))).toBeNull();
		expect(
			toScheduled(rec({ attributes: { payload: { schema_shortname: 'reply', body: {} } } }))
		).toBeNull();
	});
});
