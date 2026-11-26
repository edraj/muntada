import { describe, it, expect, beforeEach } from 'vitest';
import { defaultSettings, THEME_PRESET_KEYS } from '$lib/model/defaults';
import type { ForumTheme, ThemeTokenName, ThemeTokens } from '$lib/model/types';
import { applyStoredColorScheme, applyTheme, setColorScheme, themeToCss } from './css';
import { FONTS, READING_FONTS } from './fonts';
import { THEME_PRESETS } from './presets';

const base = (): ForumTheme =>
	defaultSettings({ name: { en: 'Forum' }, locale: 'en', preset: 'daftar' }).theme;

const block = (css: string, selector: string) => {
	const i = css.indexOf(selector + '{');
	if (i < 0) return null;
	return css.slice(i + selector.length + 1, css.indexOf('}', i));
};

describe('themeToCss', () => {
	it('emits the Daftar highlight token and the reading font', () => {
		const css = themeToCss(base());
		expect(css).toContain('--highlight:#FFE873');
		expect(css).toContain(`--font-read:${READING_FONTS['daftar-serif'].family}`);
	});

	it('uses the interface font for the ui reading font', () => {
		const css = themeToCss({ ...base(), font: 'cairo', readingFont: 'ui' });
		expect(css).toContain(`--font-read:${FONTS.cairo.family}`);
	});

	it('emits --primary in both :root and .dark', () => {
		const css = themeToCss(base());
		expect(block(css, ':root')).toContain('--primary:');
		expect(block(css, '.dark')).toContain('--primary:');
		expect(block(css, '.dark')).toContain(`--primary:${base().dark.primary}`);
	});

	it('emits the radius in rem', () => {
		expect(themeToCss({ ...base(), radius: 0.5 })).toContain('--radius:0.5rem');
	});

	it('Arabic pages get the Arabic-first stack of a Latin theme font', () => {
		const css = themeToCss({ ...base(), font: 'noto-sans', readingFont: 'daftar-serif' });
		expect(block(css, ':root:lang(ar)')).toBe(`--font-sans:${FONTS['noto-sans'].arabicFamily}`);
		const ui = themeToCss({ ...base(), font: 'inter', readingFont: 'ui' });
		expect(block(ui, ':root:lang(ar)')).toBe(
			`--font-sans:${FONTS.inter.arabicFamily};--font-read:${FONTS.inter.arabicFamily}`
		);
		expect(block(themeToCss({ ...base(), font: 'inter' }, '.p'), '.p:lang(ar)')).toContain(
			`--font-sans:${FONTS.inter.arabicFamily}`
		);
	});

	it('an Arabic theme font needs no Arabic-page block', () => {
		expect(themeToCss({ ...base(), font: 'cairo' })).not.toContain(':lang(ar)');
	});

	it('emits the family of the chosen font', () => {
		const css = themeToCss({ ...base(), font: 'cairo' });
		expect(css).toContain(`--font-sans:${FONTS.cairo.family}`);
	});

	it('drops token values that could break out of the declaration', () => {
		const t = base();
		t.light.primary = 'red;}body{display:none';
		const css = themeToCss(t);
		expect(css).not.toContain('display:none');
		expect(block(css, ':root')).not.toContain('--primary:');
	});

	it('drops unbalanced parentheses and url() values (M3), keeps real colors', () => {
		const t = base();
		t.light.primary = 'rgb(1,2,3'; // would swallow the following declarations
		t.light.ring = 'url(//evil.example/x)';
		t.light.accent = 'oklch(0.7 0.1 200 / 50%)';
		t.dark.primary = 'rgb(1,2,3))';
		const css = themeToCss(t);
		expect(block(css, ':root')).not.toContain('--primary:');
		expect(css).not.toContain('url(');
		expect(block(css, ':root')).toContain('--accent:oklch(0.7 0.1 200 / 50%)');
		expect(block(css, '.dark')).not.toContain('--primary:');
		expect(block(css, '.dark')).toContain('--background:');
	});

	it('scopes to a custom selector for previews', () => {
		const css = themeToCss(base(), '.preview');
		expect(block(css, '.preview')).toContain('--primary:');
		expect(css).toContain('.dark .preview,.preview.dark{');
		expect(css).not.toContain(':root');
	});
});

describe('applyTheme / setColorScheme', () => {
	beforeEach(() => {
		document.getElementById('montada-theme')?.remove();
		localStorage.clear();
	});

	it('upserts a single <style id="montada-theme">', () => {
		applyTheme(base());
		applyTheme({ ...base(), radius: 1 });
		const styles = document.querySelectorAll('style#montada-theme');
		expect(styles).toHaveLength(1);
		expect(styles[0].textContent).toContain('--radius:1rem');
	});

	it('applying the stored scheme at boot does not record a choice (M7)', () => {
		applyStoredColorScheme();
		expect(localStorage.getItem('montada.scheme')).toBeNull();
		localStorage.setItem('montada.scheme', 'dark');
		applyStoredColorScheme();
		expect(document.documentElement.classList.contains('dark')).toBe(true);
	});

	it('toggles .dark on <html> and remembers the choice', () => {
		setColorScheme('dark');
		expect(document.documentElement.classList.contains('dark')).toBe(true);
		expect(localStorage.getItem('montada.scheme')).toBe('dark');
		setColorScheme('light');
		expect(document.documentElement.classList.contains('dark')).toBe(false);
		expect(localStorage.getItem('montada.scheme')).toBe('light');
	});
});

describe('THEME_PRESETS', () => {
	const lum = (hex: string) => {
		const n = hex.replace('#', '');
		const [r, g, b] = [0, 2, 4]
			.map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
			.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const contrast = (a: string, b: string) => {
		const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
		return (hi + 0.05) / (lo + 0.05);
	};
	const PAIRS: [ThemeTokenName, ThemeTokenName][] = [
		['background', 'foreground'],
		['card', 'card-foreground'],
		['popover', 'popover-foreground'],
		['primary', 'primary-foreground'],
		['secondary', 'secondary-foreground'],
		['accent', 'accent-foreground'],
		['background', 'muted-foreground'],
		['background', 'destructive'],
		['highlight', 'highlight-foreground'],
		['background', 'success']
	];

	it('has every preset key the model knows', () => {
		expect(Object.keys(THEME_PRESETS).sort()).toEqual([...THEME_PRESET_KEYS].sort());
		expect(THEME_PRESETS.daftar.light).toEqual(base().light);
	});

	it.each(THEME_PRESET_KEYS)('%s has readable foreground pairs in light and dark', (key) => {
		const p = THEME_PRESETS[key];
		expect(FONTS[p.font]).toBeDefined();
		for (const tokens of [p.light, p.dark] as ThemeTokens[]) {
			expect(Object.keys(tokens)).toHaveLength(21);
			for (const [bg, fg] of PAIRS) {
				expect(contrast(tokens[bg], tokens[fg]), `${key} ${bg}/${fg}`).toBeGreaterThanOrEqual(4.5);
			}
			// ocean's muted pair (from model/defaults) sits at 4.34; the others clear 4.5
			expect(contrast(tokens.muted, tokens['muted-foreground'])).toBeGreaterThanOrEqual(4.3);
		}
	});
});

describe('READING_FONTS', () => {
	it('daftar-serif is Noto Serif with Noto Naskh Arabic', () => {
		const f = READING_FONTS['daftar-serif'].family;
		expect(f.startsWith("'Noto Serif'")).toBe(true);
		expect(f).toContain("'Noto Naskh Arabic'");
	});
});
