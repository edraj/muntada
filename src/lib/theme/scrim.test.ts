import { describe, expect, it } from 'vitest';
import { DAFTAR_THEME, OCEAN_THEME } from '$lib/model/defaults';
import { THEME_PRESETS } from './presets';
import { contrast, cssUrl, hexRgb, scrimOpacity, type Rgb } from './scrim';

const rgb = (hex: string): Rgb => hexRgb(hex)!;
const mix = (top: Rgb, under: Rgb, a: number): Rgb =>
	[0, 1, 2].map((i) => Math.round(a * top[i] + (1 - a) * under[i])) as unknown as Rgb;

/** Photos from black to white, through every hue corner of the sRGB cube and mid greys. */
const PHOTOS: Rgb[] = [];
for (const r of [0, 128, 255])
	for (const g of [0, 128, 255]) for (const b of [0, 128, 255]) PHOTOS.push([r, g, b]);

describe('hexRgb', () => {
	it('reads 3, 4, 6 and 8 digit hex colors (ignoring alpha)', () => {
		expect(hexRgb('#16181D')).toEqual([22, 24, 29]);
		expect(hexRgb(' #fff ')).toEqual([255, 255, 255]);
		expect(hexRgb('#0f0a')).toEqual([0, 255, 0]);
		expect(hexRgb('#0369a1ff')).toEqual([3, 105, 161]);
	});
	it('is null for anything else', () => {
		for (const v of ['oklch(0.2 0 0)', 'red', '#12', '16181D']) expect(hexRgb(v)).toBeNull();
	});
});

describe('contrast', () => {
	it('is the WCAG ratio', () => {
		expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
		expect(contrast([255, 255, 255], [255, 255, 255])).toBe(1);
		expect(contrast(rgb('#0369a1'), rgb('#f0f9ff'))).toBeCloseTo(5.57, 2);
	});
});

describe('scrimOpacity', () => {
	it('keeps the text at 4.5:1 or better over any photo', () => {
		const pairs: [string, string[]][] = [];
		for (const p of Object.values(THEME_PRESETS)) {
			pairs.push([p.light.primary, [p.light['primary-foreground']]]);
			pairs.push([p.dark.card, [p.dark['card-foreground'], p.dark['muted-foreground']]]);
		}
		for (const [scrim, texts] of pairs) {
			const a = scrimOpacity(rgb(scrim), texts.map(rgb));
			for (const photo of PHOTOS) {
				for (const t of texts) {
					expect(
						contrast(rgb(t), mix(rgb(scrim), photo, a)),
						`${scrim} ${t}`
					).toBeGreaterThanOrEqual(
						4.45 // the photo grid is rounded to whole channel values
					);
				}
			}
		}
	});

	it('lets more of the photo through for a darker ink', () => {
		const daftar = scrimOpacity(rgb(DAFTAR_THEME.light.primary), [rgb('#FFFFFF')]);
		const ocean = scrimOpacity(rgb(OCEAN_THEME.light.primary), [
			rgb(OCEAN_THEME.light['primary-foreground'])
		]);
		expect(daftar).toBe(0.7); // the floor: ink is dark enough for white text over any photo
		expect(ocean).toBeGreaterThan(daftar);
		expect(ocean).toBeLessThan(1);
	});

	it('is opaque when no tint can keep the text readable', () => {
		// mid grey on mid grey: even the bare pair is far below 4.5:1
		expect(scrimOpacity([120, 120, 120], [[150, 150, 150]])).toBe(1);
	});

	it('honours another target and floor', () => {
		expect(scrimOpacity(rgb('#16181D'), [rgb('#FFFFFF')], { target: 3, min: 0.3 })).toBeLessThan(
			scrimOpacity(rgb('#16181D'), [rgb('#FFFFFF')], { min: 0.3 })
		);
	});
});

describe('cssUrl', () => {
	it('quotes the URL for a CSS url() and percent-encodes what would end it', () => {
		expect(cssUrl('http://d:8383/p/a.jpg?v=1')).toBe('url("http://d:8383/p/a.jpg?v=1")');
		expect(cssUrl('http://d/a".jpg\\x\n')).toBe('url("http://d/a%22.jpg%5Cx%0A")');
	});
});
