import type { FontKey, ReadingFontKey } from '$lib/model/types';

export interface FontDef {
	/** Proper name of the typeface (shown as-is, never translated). */
	label: string;
	/** CSS font-family stack written to --font-sans. */
	family: string;
	/**
	 * The stack for Arabic pages, when it differs. Only the Latin theme fonts have one: there the
	 * line box takes its spacing from the first font, so Arabic drawn as a fallback sat about
	 * 1.6px below the icons beside it. With IBM Plex Sans Arabic first it sits within half a pixel.
	 */
	arabicFamily?: string;
	/** Loads the bundled @fontsource faces (no third-party network). */
	load: () => Promise<unknown>;
}

const STACK = 'ui-sans-serif, system-ui, sans-serif';

// Noto Sans and Inter carry no Arabic glyphs: Arabic text draws in IBM Plex Sans Arabic, which
// Arabic pages also put first (`arabicFamily`). Its faces are unicode-range scoped, so each subset
// downloads only when a page uses it (English pages fetch its Arabic subset only).
const PLEX_ARABIC = () =>
	Promise.all([
		import('@fontsource/ibm-plex-sans-arabic/400.css'),
		import('@fontsource/ibm-plex-sans-arabic/600.css'),
		import('@fontsource/ibm-plex-sans-arabic/700.css')
	]);
export const FONTS: Record<FontKey, FontDef> = {
	'noto-sans': {
		label: 'Noto Sans',
		family: `'Noto Sans', 'IBM Plex Sans Arabic', ${STACK}`,
		arabicFamily: `'IBM Plex Sans Arabic', 'Noto Sans', ${STACK}`,
		load: () =>
			Promise.all([
				import('@fontsource/noto-sans/400.css'),
				import('@fontsource/noto-sans/600.css'),
				import('@fontsource/noto-sans/700.css'),
				PLEX_ARABIC()
			])
	},
	inter: {
		label: 'Inter',
		family: `'Inter', 'IBM Plex Sans Arabic', ${STACK}`,
		arabicFamily: `'IBM Plex Sans Arabic', 'Inter', ${STACK}`,
		load: () =>
			Promise.all([
				import('@fontsource/inter/400.css'),
				import('@fontsource/inter/600.css'),
				import('@fontsource/inter/700.css'),
				PLEX_ARABIC()
			])
	},
	'ibm-plex-sans-arabic': {
		label: 'IBM Plex Sans Arabic',
		family: `'IBM Plex Sans Arabic', ${STACK}`,
		load: PLEX_ARABIC
	},
	'noto-sans-arabic': {
		label: 'Noto Sans Arabic',
		family: `'Noto Sans Arabic', ${STACK}`,
		load: () =>
			Promise.all([
				import('@fontsource/noto-sans-arabic/400.css'),
				import('@fontsource/noto-sans-arabic/600.css'),
				import('@fontsource/noto-sans-arabic/700.css')
			])
	},
	cairo: {
		label: 'Cairo',
		family: `'Cairo', ${STACK}`,
		load: () =>
			Promise.all([
				import('@fontsource/cairo/400.css'),
				import('@fontsource/cairo/600.css'),
				import('@fontsource/cairo/700.css')
			])
	},
	tajawal: {
		label: 'Tajawal',
		family: `'Tajawal', ${STACK}`,
		load: () =>
			Promise.all([
				import('@fontsource/tajawal/400.css'),
				import('@fontsource/tajawal/500.css'),
				import('@fontsource/tajawal/700.css')
			])
	}
};

export const FONT_KEYS = Object.keys(FONTS) as FontKey[];

/** The font-family stack a theme font uses on pages in `locale`. */
export function fontStack(key: FontKey, locale: string): string {
	const f = FONTS[key] ?? FONTS.inter;
	return (locale === 'ar' && f.arabicFamily) || f.family;
}

/** Post-body faces. `ui` reuses whatever the interface font is, so it has nothing to load. */
export const READING_FONTS: Record<ReadingFontKey, FontDef> = {
	'daftar-serif': {
		label: 'Noto Serif',
		family: `'Noto Serif', 'Noto Naskh Arabic', ui-serif, Georgia, serif`,
		load: () =>
			Promise.all([
				import('@fontsource/noto-serif/400.css'),
				import('@fontsource/noto-serif/700.css'),
				import('@fontsource/noto-naskh-arabic/arabic-400.css'),
				import('@fontsource/noto-naskh-arabic/arabic-700.css')
			])
	},
	ui: {
		label: 'Interface font',
		family: 'var(--font-sans)',
		load: () => Promise.resolve()
	}
};

export const READING_FONT_KEYS = Object.keys(READING_FONTS) as ReadingFontKey[];
