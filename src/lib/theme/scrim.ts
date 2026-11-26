// A flat tint over a photo behind text (the sign-in brand panel's background image): how
// opaque it must be for the text to stay readable whatever the photo.

/** An sRGB color, channels 0 to 255. */
export type Rgb = readonly [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

const linear = (v: number): number => {
	const c = v / 255;
	return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** WCAG relative luminance. */
export function luminance([r, g, b]: Rgb): number {
	return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

/** `top` at opacity `alpha` over `under`, composited in sRGB as browsers do. */
const over = (top: Rgb, under: Rgb, alpha: number): Rgb =>
	[0, 1, 2].map((i) => alpha * top[i] + (1 - alpha) * under[i]) as unknown as Rgb;

/**
 * Whether `text` keeps `target`:1 on `scrim` at `alpha` over every photo. The composite runs
 * from scrim-over-black to scrim-over-white (and takes every luminance between), so that whole
 * range must sit far enough on one side of the text.
 */
function readable(scrim: Rgb, text: Rgb, alpha: number, target: number): boolean {
	const t = luminance(text);
	const darkest = luminance(over(scrim, BLACK, alpha));
	const lightest = luminance(over(scrim, WHITE, alpha));
	return (
		(lightest < t && (t + 0.05) / (lightest + 0.05) >= target) ||
		(darkest > t && (darkest + 0.05) / (t + 0.05) >= target)
	);
}

/**
 * The opacity of a flat `scrim` laid over any photo that keeps every one of `texts` at
 * `target`:1 or better: the least multiple of 0.05 from `min`, else 1 (an opaque scrim is the
 * theme's own pair, the best there is).
 */
export function scrimOpacity(
	scrim: Rgb,
	texts: Rgb[],
	{ target = 4.5, min = 0.7 }: { target?: number; min?: number } = {}
): number {
	for (let a = min; a < 1; a = Math.round((a + 0.05) * 100) / 100) {
		if (texts.every((t) => readable(scrim, t, a, target))) return a;
	}
	return 1;
}

/** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` as sRGB (alpha ignored); null for other colors. */
export function hexRgb(css: string): Rgb | null {
	const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(css.trim());
	if (!m) return null;
	const h = m[1].length <= 4 ? [...m[1]].map((c) => c + c).join('') : m[1];
	return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;
}

/**
 * Any CSS color a theme may hold, as sRGB: hex directly, anything else (rgb(), hsl(), oklch(),
 * named) drawn on a 1px canvas. Null where there is no canvas (outside a browser).
 */
export function cssColorRgb(css: string): Rgb | null {
	const hex = hexRgb(css);
	if (hex || typeof document === 'undefined') return hex;
	const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
	if (!ctx) return null;
	ctx.fillStyle = css;
	ctx.fillRect(0, 0, 1, 1);
	const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
	return [r, g, b];
}

/** A CSS `url()` for `href`, with the characters that could end it percent-encoded. */
export function cssUrl(href: string): string {
	return `url("${href.replace(/["\\\n\r]/g, encodeURIComponent)}")`;
}
