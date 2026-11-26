import { describe, expect, it } from 'vitest';
import { iconInk } from './iconInk';

describe('iconInk', () => {
	it('is white on a dark colour', () => {
		expect(iconInk('#1e3a8a')).toBe('light');
		expect(iconInk('#000')).toBe('light');
	});
	it('is dark on a light colour', () => {
		expect(iconInk('#facc15')).toBe('dark');
		expect(iconInk('#fff')).toBe('dark');
	});
	it('picks by contrast on a mid colour', () => {
		expect(iconInk('#2563eb')).toBe('light');
		expect(iconInk('#22c55e')).toBe('dark');
	});
	it('falls back to white for a colour it cannot read', () => {
		expect(iconInk('rebeccapurple')).toBe('light');
	});
});
