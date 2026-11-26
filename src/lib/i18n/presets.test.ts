import { describe, it, expect } from 'vitest';
import { THEME_PRESET_KEYS } from '$lib/model/defaults';
import en from './en/customize.json';
import ar from './ar/customize.json';

describe('preset names', () => {
	for (const [locale, messages] of [
		['en', en],
		['ar', ar]
	] as const) {
		it(`every preset has a ${locale} name`, () => {
			const m = messages as Record<string, string>;
			for (const key of THEME_PRESET_KEYS) {
				expect(m[`preset_${key}`], `preset_${key}`).toBeTruthy();
			}
		});
	}
});
