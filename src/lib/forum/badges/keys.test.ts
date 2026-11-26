import { describe, expect, it } from 'vitest';
import { newKey } from './keys';

describe('newKey', () => {
	it('makes t/g + 8 lowercase letters or digits', () => {
		expect(newKey('t')).toMatch(/^t[a-z0-9]{8}$/);
		expect(newKey('g', () => 0)).toBe('g00000000');
		expect(newKey('g', () => 0.9999999)).toBe('gzzzzzzzz');
	});
	it('makes custom role keys: r + 8 lowercase letters or digits', () => {
		expect(newKey('r', () => 0)).toBe('r00000000');
		expect(newKey('r')).toMatch(/^r[a-z0-9]{8}$/);
	});
	it('does not repeat across calls', () => {
		const keys = new Set(Array.from({ length: 50 }, () => newKey('t')));
		expect(keys.size).toBe(50);
	});
});
