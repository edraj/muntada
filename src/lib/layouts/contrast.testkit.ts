/**
 * Contrast of a layout's text over its tinted surfaces in every colour preset, light and dark
 * (not a test file: vitest's unit project only collects `*.test.ts`). A Tailwind tint such as
 * `bg-muted/60` is the token at that opacity over what lies under it; the browser composites it
 * in sRGB, rounded to whole channel values, as `over` does.
 */
import { THEME_PRESETS } from '$lib/theme/presets';
import type { ThemeTokenName, ThemeTokens } from '$lib/model/types';

export type Rgb = readonly [number, number, number];

const rgb = (hex: string): Rgb => {
	const n = hex.replace('#', '');
	return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16)) as unknown as Rgb;
};

const luminance = (c: Rgb) => {
	const [r, g, b] = c
		.map((v) => v / 255)
		.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio of two colours. */
export function contrast(a: Rgb, b: Rgb): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

/** `top` at `alpha` over `under`. */
export const over = (top: Rgb, under: Rgb, alpha: number): Rgb =>
	top.map((t, i) => Math.round(alpha * t + (1 - alpha) * under[i])) as unknown as Rgb;

/** Every preset's tokens in light and dark, as colours, named `<preset> <scheme>`. */
export function schemes(): { name: string; token: (k: ThemeTokenName) => Rgb }[] {
	return Object.entries(THEME_PRESETS).flatMap(([key, p]) =>
		(['light', 'dark'] as const).map((scheme) => {
			const tokens: ThemeTokens = p[scheme];
			return { name: `${key} ${scheme}`, token: (k: ThemeTokenName) => rgb(tokens[k]) };
		})
	);
}

/** WCAG AA for normal text. */
export const AA = 4.5;
