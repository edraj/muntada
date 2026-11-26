import { DAFTAR_THEME, OCEAN_THEME, THEME_PRESET_KEYS } from '$lib/model/defaults';
import type { FontKey, ForumTheme, ThemeTokens } from '$lib/model/types';

export type ThemePresetKey = (typeof THEME_PRESET_KEYS)[number];

export interface ThemePreset {
	light: ThemeTokens;
	dark: ThemeTokens;
	radius: number;
	font: FontKey;
}

// Every *-foreground pair (and muted-foreground/destructive on background) clears WCAG AA 4.5:1;
// css.test.ts checks it. Ocean is the model default (model/defaults.ts).
export const THEME_PRESETS: Record<ThemePresetKey, ThemePreset> = {
	daftar: {
		light: { ...DAFTAR_THEME.light },
		dark: { ...DAFTAR_THEME.dark },
		radius: 0.5,
		font: 'noto-sans'
	},
	ocean: {
		light: { ...OCEAN_THEME.light },
		dark: { ...OCEAN_THEME.dark },
		radius: 0.5,
		font: 'inter'
	},
	sand: {
		light: {
			background: '#fdfaf5',
			foreground: '#292218',
			card: '#ffffff',
			'card-foreground': '#292218',
			popover: '#ffffff',
			'popover-foreground': '#292218',
			primary: '#9a5b13',
			'primary-foreground': '#fffaf0',
			secondary: '#f3e8d6',
			'secondary-foreground': '#4a3518',
			muted: '#f4efe7',
			'muted-foreground': '#6b5d4b',
			accent: '#f6e3c3',
			'accent-foreground': '#4a3518',
			destructive: '#b91c1c',
			border: '#e7dccb',
			input: '#e7dccb',
			ring: '#9a5b13',
			highlight: '#fde68a',
			'highlight-foreground': '#292218',
			success: '#15803d'
		},
		dark: {
			background: '#17130e',
			foreground: '#f1e9dc',
			card: '#201a13',
			'card-foreground': '#f1e9dc',
			popover: '#201a13',
			'popover-foreground': '#f1e9dc',
			primary: '#e0a458',
			'primary-foreground': '#2a1a06',
			secondary: '#2e261c',
			'secondary-foreground': '#f1e9dc',
			muted: '#2a231a',
			'muted-foreground': '#b5a58e',
			accent: '#3a2c1a',
			'accent-foreground': '#f6e3c3',
			destructive: '#f87171',
			border: '#352c21',
			input: '#352c21',
			ring: '#e0a458',
			highlight: '#4a3818',
			'highlight-foreground': '#f6e3c3',
			success: '#4ade80'
		},
		radius: 0.75,
		font: 'cairo'
	},
	forest: {
		light: {
			background: '#fbfdfb',
			foreground: '#10241a',
			card: '#ffffff',
			'card-foreground': '#10241a',
			popover: '#ffffff',
			'popover-foreground': '#10241a',
			primary: '#166534',
			'primary-foreground': '#f0fdf4',
			secondary: '#dcfce7',
			'secondary-foreground': '#14532d',
			muted: '#eff5f0',
			'muted-foreground': '#4f6357',
			accent: '#d1fae5',
			'accent-foreground': '#064e3b',
			destructive: '#b91c1c',
			border: '#d9e5dc',
			input: '#d9e5dc',
			ring: '#166534',
			highlight: '#fde68a',
			'highlight-foreground': '#10241a',
			success: '#166534'
		},
		dark: {
			background: '#0a1510',
			foreground: '#e3efe7',
			card: '#0f1e17',
			'card-foreground': '#e3efe7',
			popover: '#0f1e17',
			'popover-foreground': '#e3efe7',
			primary: '#4ade80',
			'primary-foreground': '#052e16',
			secondary: '#17291f',
			'secondary-foreground': '#e3efe7',
			muted: '#15241c',
			'muted-foreground': '#9db5a6',
			accent: '#1d3a2b',
			'accent-foreground': '#d1fae5',
			destructive: '#f87171',
			border: '#1f3328',
			input: '#1f3328',
			ring: '#4ade80',
			highlight: '#4a3d12',
			'highlight-foreground': '#fef3c7',
			success: '#4ade80'
		},
		radius: 0.375,
		font: 'ibm-plex-sans-arabic'
	},
	mono: {
		light: {
			background: '#ffffff',
			foreground: '#111111',
			card: '#ffffff',
			'card-foreground': '#111111',
			popover: '#ffffff',
			'popover-foreground': '#111111',
			primary: '#171717',
			'primary-foreground': '#fafafa',
			secondary: '#f2f2f2',
			'secondary-foreground': '#171717',
			muted: '#f4f4f4',
			'muted-foreground': '#595959',
			accent: '#ebebeb',
			'accent-foreground': '#171717',
			destructive: '#b91c1c',
			border: '#e3e3e3',
			input: '#e3e3e3',
			ring: '#404040',
			highlight: '#fde68a',
			'highlight-foreground': '#111111',
			success: '#15803d'
		},
		dark: {
			background: '#0d0d0d',
			foreground: '#ededed',
			card: '#161616',
			'card-foreground': '#ededed',
			popover: '#161616',
			'popover-foreground': '#ededed',
			primary: '#ededed',
			'primary-foreground': '#171717',
			secondary: '#222222',
			'secondary-foreground': '#ededed',
			muted: '#1f1f1f',
			'muted-foreground': '#a3a3a3',
			accent: '#2a2a2a',
			'accent-foreground': '#ededed',
			destructive: '#f87171',
			border: '#2a2a2a',
			input: '#2a2a2a',
			ring: '#a3a3a3',
			highlight: '#3a3a3a',
			'highlight-foreground': '#ededed',
			success: '#4ade80'
		},
		radius: 0,
		font: 'noto-sans-arabic'
	}
};

export function isPresetKey(k: string): k is ThemePresetKey {
	return (THEME_PRESET_KEYS as readonly string[]).includes(k);
}

/** A fresh, editable ForumTheme built from a preset (deep copies, safe to mutate). */
export function themeFromPreset(key: ThemePresetKey): ForumTheme {
	const p = THEME_PRESETS[key];
	return {
		preset: key,
		light: { ...p.light },
		dark: { ...p.dark },
		radius: p.radius,
		font: p.font,
		readingFont: 'daftar-serif'
	};
}
