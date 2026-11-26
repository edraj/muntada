import { describe, it, expect } from 'vitest';
import { FONTS, READING_FONTS, fontStack } from './fonts';

describe('fonts', () => {
	it('the Latin theme fonts draw Arabic in IBM Plex Sans Arabic', () => {
		expect(FONTS['noto-sans'].family).toMatch(/^'Noto Sans', 'IBM Plex Sans Arabic'/);
		expect(FONTS.inter.family).toMatch(/^'Inter', 'IBM Plex Sans Arabic'/);
	});

	it('Arabic pages put IBM Plex Sans Arabic first for the Latin theme fonts only', () => {
		expect(FONTS['noto-sans'].arabicFamily).toMatch(/^'IBM Plex Sans Arabic', 'Noto Sans'/);
		expect(FONTS.inter.arabicFamily).toMatch(/^'IBM Plex Sans Arabic', 'Inter'/);
		for (const k of ['ibm-plex-sans-arabic', 'noto-sans-arabic', 'cairo', 'tajawal'] as const)
			expect(FONTS[k].arabicFamily).toBeUndefined();
	});

	it('fontStack picks the Arabic-page stack in Arabic only', () => {
		expect(fontStack('noto-sans', 'ar')).toBe(FONTS['noto-sans'].arabicFamily);
		expect(fontStack('noto-sans', 'en')).toBe(FONTS['noto-sans'].family);
		expect(fontStack('cairo', 'ar')).toBe(FONTS.cairo.family);
	});

	it('every font and reading font loads without throwing', async () => {
		for (const f of [...Object.values(FONTS), ...Object.values(READING_FONTS)]) {
			await expect(f.load()).resolves.not.toBeInstanceOf(Error);
		}
	});
});
