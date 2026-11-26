import { describe, expect, it } from 'vitest';
import { isLayoutKey, LAYOUT_KEYS, LAYOUT_PAGING } from './keys';

describe('layout keys', () => {
	it('accepts only built layouts', () => {
		expect(isLayoutKey('default')).toBe(true);
		expect(isLayoutKey('classic')).toBe(true);
		expect(isLayoutKey('saha')).toBe(true);
		expect(isLayoutKey('jawab')).toBe(true);
		expect(isLayoutKey('halqa')).toBe(true);
		expect(isLayoutKey('bogus')).toBe(false);
		expect(isLayoutKey(undefined)).toBe(false);
	});
	it('gives every layout a paging mode, Default its growing window', () => {
		for (const key of LAYOUT_KEYS) expect(['window', 'pages']).toContain(LAYOUT_PAGING[key]);
		expect(LAYOUT_PAGING.default).toBe('window');
	});
	it('pages Classic, windows Default, Saha, Jawab and Halqa', () => {
		expect(LAYOUT_KEYS).toContain('saha');
		expect(LAYOUT_KEYS).toContain('jawab');
		expect(LAYOUT_KEYS).toContain('halqa');
		expect(LAYOUT_PAGING).toEqual({
			default: 'window',
			classic: 'pages',
			saha: 'window',
			jawab: 'window',
			halqa: 'window'
		});
	});
});
