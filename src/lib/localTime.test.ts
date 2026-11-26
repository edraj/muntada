import { describe, expect, it } from 'vitest';
import { fromLocalInput, toLocalInput } from './localTime';

describe('datetime-local values', () => {
	it('round-trip an instant in the browser’s zone, to the minute', () => {
		const ms = new Date(2026, 11, 24, 18, 30).getTime();
		expect(toLocalInput(ms)).toBe('2026-12-24T18:30');
		expect(fromLocalInput('2026-12-24T18:30')).toBe(ms);
		expect(fromLocalInput(' 2026-12-24T18:30:15 ')).toBe(ms + 15_000);
	});

	it('read nothing as none', () => {
		expect(toLocalInput(null)).toBe('');
		expect(toLocalInput(undefined)).toBe('');
		expect(toLocalInput(Number.NaN)).toBe('');
		for (const v of ['', '2026-12-24', 'soon', '2026-13-45T99:99'])
			expect(fromLocalInput(v)).toBeNull();
	});
});
