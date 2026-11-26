import { describe, expect, it } from 'vitest';
import { stamp } from './stamp';

describe('stamp', () => {
	it('keeps a dmart time to the microsecond', () => {
		expect(stamp('2026-11-26T01:36:14.131436')).toBe('2026-11-26T01:36:14.131436');
	});

	it('reads a space between the date and the time', () => {
		expect(stamp('2026-11-26 01:36:14.131436')).toBe('2026-11-26T01:36:14.131436');
	});

	it('fills in a missing or short fraction', () => {
		expect(stamp('2026-11-26T01:36:14')).toBe('2026-11-26T01:36:14.000000');
		expect(stamp('2026-11-26T01:36:14.5')).toBe('2026-11-26T01:36:14.500000');
		expect(stamp('2026-11-26T01:36:14.1314')).toBe('2026-11-26T01:36:14.131400');
	});

	it('drops a zone suffix and digits past the microsecond', () => {
		expect(stamp('2026-11-26T01:36:14.131436+03:00')).toBe('2026-11-26T01:36:14.131436');
		expect(stamp('2026-11-26T01:36:14.5Z')).toBe('2026-11-26T01:36:14.500000');
		expect(stamp('2026-11-26T01:36:14.1314360')).toBe('2026-11-26T01:36:14.131436');
	});

	it('the same time written two ways gives one stamp, and stamps sort as times', () => {
		expect(stamp('2026-11-26 01:36:14.5')).toBe(stamp('2026-11-26T01:36:14.500000'));
		expect(stamp('2026-11-26T01:36:14.5')! > stamp('2026-11-26T01:36:14.49')!).toBe(true);
	});

	it('anything else is null', () => {
		expect(stamp('')).toBeNull();
		expect(stamp('yesterday')).toBeNull();
		expect(stamp(null)).toBeNull();
		expect(stamp(1764120974000)).toBeNull();
	});
});
