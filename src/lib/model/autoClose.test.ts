import { describe, expect, it } from 'vitest';
import type { ResponseRecord } from '@edraj/tsdmart';
import { AUTO_CLOSE_DAYS, autoCloseDaysOf, autoClosedAfter } from './autoClose';
import { toCategory, toThread } from './mappers';
import { buildThreadSchema, categorySchema } from './schemas';
import { wikiRestrictedFields } from './wiki';

const rec = (subpath: string, shortname: string, body: Record<string, unknown>): ResponseRecord =>
	({
		resource_type: 'content',
		shortname,
		subpath,
		attributes: {
			owner_shortname: 'alice',
			created_at: '2026-12-01T10:00:00.000000',
			updated_at: '2026-12-01T10:00:00.000000',
			payload: { content_type: 'json', schema_shortname: 'thread_discussion', body }
		}
	}) as unknown as ResponseRecord;

describe('auto-close', () => {
	it('a category closes threads after one of the offered days, or never', () => {
		expect([...AUTO_CLOSE_DAYS]).toEqual([7, 14, 30, 60, 90, 180, 365]);
		for (const d of AUTO_CLOSE_DAYS) expect(autoCloseDaysOf(d)).toBe(d);
		for (const v of [null, undefined, 0, 8, '30', 30.5, -7]) expect(autoCloseDaysOf(v)).toBeNull();
		expect(categorySchema.properties.auto_close_days.enum).toEqual([...AUTO_CLOSE_DAYS, null]);
	});

	it('reads a category’s setting as stored, anything else as off', () => {
		const c = (b: Record<string, unknown>) =>
			toCategory({ ...rec('/categories', 'q', { name: { en: 'Q' }, tier: 'pub', ...b }) });
		expect(c({ auto_close_days: 30 }).auto_close_days).toBe(30);
		expect(c({}).auto_close_days).toBeNull();
		expect(c({ auto_close_days: 3 }).auto_close_days).toBeNull();
	});

	it('a thread says it was closed automatically only while locked with the mark', () => {
		const t = (b: Record<string, unknown>) =>
			toThread(rec('/c/pub/general', 't1', { title: 'T', body: '', ...b }));
		const auto = t({ locked: true, closed_reason: 'auto', closed_days: 30 });
		expect(auto.body).toMatchObject({ closed_reason: 'auto', closed_days: 30 });
		expect(autoClosedAfter(auto.body)).toBe(30);
		// a moderator's lock, an open thread, a mark something else wrote
		expect(autoClosedAfter(t({ locked: true }).body)).toBeNull();
		expect(autoClosedAfter(t({ closed_reason: 'auto', closed_days: 30 }).body)).toBeNull();
		expect(t({ locked: true, closed_reason: 'spam', closed_days: 3 }).body).not.toHaveProperty(
			'closed_reason'
		);
		expect(
			autoClosedAfter(t({ locked: true, closed_reason: 'auto', closed_days: -1 }).body)
		).toBeNull();
		expect(t({ locked: false }).body).not.toHaveProperty('closed_days');
	});

	it('the mark is in every thread schema, and closed to wiki editors', () => {
		const props = (
			buildThreadSchema({ key: 'x', label: {}, icon: '', qa: false, fields: [] }) as {
				properties: Record<string, unknown>;
			}
		).properties;
		expect(props.closed_reason).toEqual({ type: ['string', 'null'], enum: ['auto', null] });
		// one of the days a category may pick, nothing else
		expect(props.closed_days).toEqual({
			type: ['integer', 'null'],
			enum: [7, 14, 30, 60, 90, 180, 365, null]
		});
		expect(wikiRestrictedFields()).toEqual(
			expect.arrayContaining(['payload.body.closed_reason', 'payload.body.closed_days'])
		);
	});
});
