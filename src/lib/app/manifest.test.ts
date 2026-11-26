import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	ManifestLink,
	browserColorProbe,
	buildManifest,
	iconType,
	normaliseColor,
	publicPayloadUrl,
	usableIcon,
	type AppIcon
} from './manifest';

const icon: AppIcon = {
	url: 'http://d/public/payload/a.png',
	width: 512,
	height: 512,
	type: 'image/png'
};
const base = { name: 'Forum', lang: 'en' as const, origin: 'http://x.test', color: null, icon };

describe('buildManifest', () => {
	it('is null without an icon', () => {
		expect(buildManifest({ ...base, icon: null })).toBeNull();
	});

	it('describes the app with the icon and direction', () => {
		const m = buildManifest({ ...base, name: 'منتدى', lang: 'ar' })!;
		expect(m.dir).toBe('rtl');
		expect(m.name).toBe('منتدى');
		expect(m.short_name).toBe('منتدى');
		expect(m.scope).toBe('http://x.test/');
		expect(m.display).toBe('standalone');
		expect((m.icons as { sizes: string }[])[0].sizes).toBe('512x512');
		expect(m).not.toHaveProperty('theme_color');
	});

	it('names the icon type only when it is known', () => {
		const icons = (m: Record<string, unknown> | null) => m!.icons as Record<string, unknown>[];
		expect(icons(buildManifest(base))[0].type).toBe('image/png');
		expect(icons(buildManifest({ ...base, icon: { ...icon, type: '' } }))[0]).not.toHaveProperty(
			'type'
		);
	});

	it('adds colours when given', () => {
		const m = buildManifest({ ...base, color: 'rgb(1, 2, 3)' })!;
		expect(m.theme_color).toBe('rgb(1, 2, 3)');
		expect(m.background_color).toBe('rgb(1, 2, 3)');
		expect(m.dir).toBe('ltr');
	});
});

describe('publicPayloadUrl', () => {
	it('turns a managed payload URL into the public one', () => {
		expect(
			publicPayloadUrl('http://d/managed/payload/media/s/settings/forum/app_icon.png?v=1')
		).toBe('http://d/public/payload/media/s/settings/forum/app_icon.png?v=1');
		expect(publicPayloadUrl('http://d/public/payload/a.png')).toBe('http://d/public/payload/a.png');
	});
});

describe('usableIcon', () => {
	it('needs a square of at least 192', () => {
		expect(usableIcon(512, 512)).toBe(true);
		expect(usableIcon(512, 256)).toBe(false);
		expect(usableIcon(128, 128)).toBe(false);
	});
});

describe('normaliseColor', () => {
	it('returns what the probe says', () => {
		expect(normaliseColor('x', () => null)).toBeNull();
		expect(normaliseColor('oklch(0.7 0.1 200)', () => 'rgb(64, 177, 183)')).toBe(
			'rgb(64, 177, 183)'
		);
	});
});

describe('iconType', () => {
	it('reads the type from the file name, before the version', () => {
		expect(iconType('http://d/public/payload/media/s/settings/forum/app_icon.png?v=ab12')).toBe(
			'image/png'
		);
		expect(iconType('http://d/public/payload/media/s/settings/forum/logo.WEBP')).toBe('image/webp');
		expect(iconType('http://d/p/logo.jpg?v=1')).toBe('image/jpeg');
		expect(iconType('http://d/p/logo.bin')).toBe('');
		expect(iconType('http://d/p/logo')).toBe('');
		expect(iconType('http://d/p/logo.constructor')).toBe('');
	});
});

describe('ManifestLink', () => {
	let n = 0;
	const revoke = vi.fn();
	beforeEach(() => {
		n = 0;
		revoke.mockClear();
		URL.createObjectURL = vi.fn(() => `blob:test/${++n}`);
		URL.revokeObjectURL = revoke;
	});
	afterEach(() => {
		document.head.innerHTML = '';
	});
	const links = () => document.head.querySelectorAll('link[rel="manifest"]');

	it('keeps one link and revokes the previous URL', () => {
		const l = new ManifestLink();
		l.set({ a: 1 });
		expect(links()).toHaveLength(1);
		expect(links()[0].getAttribute('href')).toBe('blob:test/1');
		l.set({ a: 2 });
		expect(revoke).toHaveBeenCalledWith('blob:test/1');
		expect(links()).toHaveLength(1);
		expect(links()[0].getAttribute('href')).toBe('blob:test/2');
	});

	it('keeps the URL when the manifest is unchanged', () => {
		const l = new ManifestLink();
		l.set({ a: 1 });
		l.set({ a: 1 });
		expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
		expect(revoke).not.toHaveBeenCalled();
		expect(links()[0].getAttribute('href')).toBe('blob:test/1');
		// set again after removal: a new link
		l.set(null);
		l.set({ a: 1 });
		expect(links()).toHaveLength(1);
		expect(links()[0].getAttribute('href')).toBe('blob:test/2');
	});

	it('removes the link on null and on destroy', () => {
		const l = new ManifestLink();
		l.set({ a: 1 });
		l.set(null);
		expect(links()).toHaveLength(0);
		expect(revoke).toHaveBeenCalledWith('blob:test/1');
		l.set({ a: 2 });
		l.destroy();
		expect(links()).toHaveLength(0);
		expect(revoke).toHaveBeenCalledWith('blob:test/2');
	});
});

describe('browserColorProbe', () => {
	// a fake 2D context: its fillStyle setter ignores anything but #rrggbb
	function stub(pixel: number[], supported = true, hasCtx = true) {
		let fill = '#000000';
		const ctx = {
			get fillStyle() {
				return fill;
			},
			set fillStyle(x: string) {
				if (/^#[0-9a-f]{6}$/.test(x) || x.startsWith('rgb')) fill = x;
			},
			clearRect: () => {},
			fillRect: () => {},
			getImageData: () => ({ data: pixel })
		};
		vi.stubGlobal('CSS', { supports: () => supported });
		vi.spyOn(document, 'createElement').mockReturnValue({
			getContext: () => (hasCtx ? ctx : null)
		} as unknown as HTMLElement);
	}
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('returns rgb for an accepted opaque colour', () => {
		stub([64, 177, 183, 255]);
		expect(browserColorProbe('rgb(64, 177, 183)')).toBe('rgb(64, 177, 183)');
	});
	it('is null for a value the canvas ignores', () => {
		stub([0, 0, 0, 255]);
		expect(browserColorProbe('var(--x)')).toBeNull();
	});
	it('is null for transparent and semi-transparent pixels', () => {
		stub([0, 0, 0, 0]);
		expect(browserColorProbe('rgb(0, 0, 0)')).toBeNull();
		stub([10, 20, 30, 128]);
		expect(browserColorProbe('rgb(10, 20, 30)')).toBeNull();
	});
	it('is null when unsupported or without a 2d context', () => {
		stub([1, 2, 3, 255], false);
		expect(browserColorProbe('x')).toBeNull();
		stub([1, 2, 3, 255], true, false);
		expect(browserColorProbe('rgb(1, 2, 3)')).toBeNull();
	});
});
