import { describe, expect, it } from 'vitest';
import { defaultSettings } from '$lib/model/defaults';
import { themeFromPreset } from '$lib/theme/presets';
import { categoriesHomeWith, themeSaveChange } from './themeSave';

const base = defaultSettings({ name: { en: 'Montada' }, locale: 'en', preset: 'ocean' });
const theme = themeFromPreset('ocean');

describe('themeSaveChange', () => {
	it('saves the theme and the layout together, keeping the home page', () => {
		const next = themeSaveChange(base, theme, 'classic', false);
		expect(next.layout).toBe('classic');
		expect(next.theme).toBe(theme);
		expect(next.home).toEqual(base.home);
	});
	it('sets the home page to Categories when the tip was taken', () => {
		expect(themeSaveChange(base, theme, 'classic', true).home).toEqual({
			default_view: 'categories'
		});
	});
	it('keeps the home page when the tip was taken and the layout switched back to Default', () => {
		expect(categoriesHomeWith(true, 'default')).toBe(false);
		expect(categoriesHomeWith(true, 'classic')).toBe(true);
		expect(categoriesHomeWith(false, 'classic')).toBe(false);
		expect(themeSaveChange(base, theme, 'default', true).home).toEqual(base.home);
	});
});
