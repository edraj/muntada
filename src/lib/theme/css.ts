import type { ForumTheme, ThemeTokenName, ThemeTokens } from '$lib/model/types';
import { FONTS, READING_FONTS } from './fonts';
import { scheme, type ColorScheme } from './scheme.svelte';

export { scheme, type ColorScheme };

export const TOKEN_NAMES: readonly ThemeTokenName[] = [
	'background',
	'foreground',
	'card',
	'card-foreground',
	'popover',
	'popover-foreground',
	'primary',
	'primary-foreground',
	'secondary',
	'secondary-foreground',
	'muted',
	'muted-foreground',
	'accent',
	'accent-foreground',
	'destructive',
	'border',
	'input',
	'ring',
	'highlight',
	'highlight-foreground',
	'success'
];

const STYLE_ID = 'montada-theme';
const SCHEME_KEY = 'montada.scheme';
// Any CSS color (hex, rgb(), oklch(… / a), named) but nothing that can end the declaration.
const SAFE_VALUE = /^[#\w\s.,%()/+-]+$/;

/** A token value that can't escape its declaration or swallow the next ones. */
export function isSafeColor(v: string): boolean {
	if (!v || !SAFE_VALUE.test(v) || /url\s*\(/i.test(v)) return false;
	let depth = 0;
	for (const ch of v) {
		if (ch === '(') depth++;
		else if (ch === ')' && --depth < 0) return false;
	}
	if (depth !== 0) return false;
	// In a browser, also require a real color (jsdom has no CSS.supports).
	if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
		return CSS.supports('color', v);
	}
	return true;
}

function declarations(tokens: Partial<ThemeTokens> | undefined): string[] {
	const out: string[] = [];
	for (const name of TOKEN_NAMES) {
		const v = tokens?.[name];
		if (typeof v === 'string' && isSafeColor(v.trim())) out.push(`--${name}:${v.trim()}`);
	}
	return out;
}

/**
 * The theme as CSS custom properties: `:root{…;--radius:…rem;--font-sans:…}\n.dark{…}`, plus
 * `:root:lang(ar){--font-sans:…}` when Arabic pages use a different font stack.
 * Pass `selector` (e.g. '.theme-preview') to scope it to an element instead of the page;
 * its dark block then matches both `.dark <selector>` and `<selector>.dark`.
 */
export function themeToCss(t: ForumTheme, selector = ':root'): string {
	const radius = Number.isFinite(t.radius) ? Math.min(Math.max(t.radius, 0), 3) : 0.5;
	const font = (FONTS[t.font] ?? FONTS.inter).family;
	const read = t.readingFont === 'ui' ? font : READING_FONTS['daftar-serif'].family;
	const root = [
		...declarations(t.light),
		`--radius:${radius}rem`,
		`--font-sans:${font}`,
		`--font-read:${read}`
	];
	// Arabic pages put the Arabic face first when the theme font is Latin (see FontDef.arabicFamily).
	const arabic = (FONTS[t.font] ?? FONTS.inter).arabicFamily;
	const ar = arabic
		? `\n${selector}:lang(ar){--font-sans:${arabic}${t.readingFont === 'ui' ? `;--font-read:${arabic}` : ''}}`
		: '';
	const dark = selector === ':root' ? '.dark' : `.dark ${selector},${selector}.dark`;
	return `${selector}{${root.join(';')}}${ar}\n${dark}{${declarations(t.dark).join(';')}}`;
}

/** Upserts `<style id="montada-theme">` and loads the theme's font. */
export function applyTheme(t: ForumTheme, doc: Document = document): void {
	let el = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
	if (!el) {
		el = doc.createElement('style');
		el.id = STYLE_ID;
		doc.head.appendChild(el);
	}
	const css = themeToCss(t);
	if (el.textContent !== css) el.textContent = css;
	for (const font of [FONTS[t.font], READING_FONTS[t.readingFont]]) {
		font?.load().catch(() => {
			// the fallback stack still renders
		});
	}
}

function prefersDark(): boolean {
	return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyScheme(): void {
	const dark = scheme.mode === 'dark' || (scheme.mode === 'system' && prefersDark());
	scheme.dark = dark;
	if (typeof document === 'undefined') return;
	document.documentElement.classList.toggle('dark', dark);
	document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

let watchingSystem = false;
function watchSystem(): void {
	if (watchingSystem || typeof matchMedia !== 'function') return;
	watchingSystem = true;
	matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
		if (scheme.mode === 'system') applyScheme();
	});
}

/** The visitor's stored choice ('system' when none). */
export function getColorScheme(): ColorScheme {
	try {
		const v = localStorage.getItem(SCHEME_KEY);
		if (v === 'light' || v === 'dark' || v === 'system') return v;
	} catch {
		// storage unavailable
	}
	return 'system';
}

/** Applies the stored choice ('system' when none) without recording it as the visitor's choice. */
export function applyStoredColorScheme(): void {
	scheme.mode = getColorScheme();
	watchSystem();
	applyScheme();
}

/** Toggles `.dark` on <html> (following the OS for 'system') and remembers the choice. */
export function setColorScheme(s: ColorScheme): void {
	scheme.mode = s;
	try {
		localStorage.setItem(SCHEME_KEY, s);
	} catch {
		// storage unavailable: the choice lasts for this page only
	}
	watchSystem();
	applyScheme();
}
