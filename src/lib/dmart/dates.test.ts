import { describe, expect, it } from 'vitest';
import { FAR_FUTURE_MS, dateRange } from './dates';

describe('dateRange', () => {
	it('bounds a field by absolute instants in epoch milliseconds', () => {
		const from = new Date('2026-11-30T21:00:00Z');
		const to = new Date('2026-12-01T09:30:00.250Z');
		expect(dateRange('created_at', from, to)).toBe(
			`@created_at:[${Date.UTC(2026, 10, 30, 21)} ${Date.UTC(2026, 11, 1, 9, 30, 0, 250)}]`
		);
	});

	it('has no upper end without `to`', () => {
		const from = new Date(1_800_000_000_000);
		expect(dateRange('updated_at', from)).toBe(`@updated_at:[1800000000000 ${FAR_FUTURE_MS}]`);
	});

	it('far future is the last second of 2999 (UTC)', () => {
		expect(FAR_FUTURE_MS).toBe(Date.UTC(2999, 11, 31, 23, 59, 59));
	});
});
