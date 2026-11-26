// The web app manifest for "install as an app". Pure logic plus a small DOM
// manager: no Svelte or $app imports, so it unit-tests on its own.

export interface AppIcon {
	url: string;
	width: number;
	height: number;
	type: string;
}

// The installed app must not depend on a sign-in: use the public payload URL.
export function publicPayloadUrl(url: string): string {
	return url.replace('/managed/payload/', '/public/payload/');
}

const ICON_TYPES: Record<string, string> = {
	png: 'image/png',
	webp: 'image/webp',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	avif: 'image/avif',
	ico: 'image/x-icon'
};

// The icon's type from its file name (dmart keeps the uploaded extension); '' when unknown.
export function iconType(url: string): string {
	const ext = /\.([A-Za-z0-9]+)(?:[?#]|$)/.exec(url)?.[1]?.toLowerCase();
	return ext && Object.hasOwn(ICON_TYPES, ext) ? ICON_TYPES[ext] : '';
}

// Chromium wants a square icon of at least 192 for installability.
export function usableIcon(w: number, h: number): boolean {
	return w === h && w >= 192;
}

export function buildManifest(i: {
	name: string;
	lang: 'en' | 'ar';
	origin: string;
	color: string | null;
	icon: AppIcon | null;
}): Record<string, unknown> | null {
	if (!i.icon) return null;
	const manifest: Record<string, unknown> = {
		id: i.origin + '/',
		start_url: i.origin + '/',
		scope: i.origin + '/',
		display: 'standalone',
		name: i.name,
		short_name: i.name,
		lang: i.lang,
		dir: i.lang === 'ar' ? 'rtl' : 'ltr',
		icons: [
			{
				src: i.icon.url,
				sizes: `${i.icon.width}x${i.icon.height}`,
				// left out when unknown: an empty type is not a MIME type
				...(i.icon.type ? { type: i.icon.type } : {}),
				purpose: 'any'
			}
		]
	};
	if (i.color !== null) {
		manifest.background_color = i.color;
		manifest.theme_color = i.color;
	}
	return manifest;
}

// A manifest wants colours it can parse, not oklch() or var(): ask the browser.
export function normaliseColor(v: string, probe: (v: string) => string | null): string | null {
	return probe(v);
}

// fillStyle hands back oklch(...) unchanged, but the pixel read is plain rgb.
// The canvas silently ignores values it cannot parse (var(--x), currentcolor)
// and keeps the old fill, so assign over two different sentinels: a value left
// as the sentinel both times was ignored. Manifest colours must be opaque.
const SENTINELS = ['#010203', '#040506'];

export function browserColorProbe(v: string): string | null {
	if (typeof CSS === 'undefined' || !CSS.supports('color', v)) return null;
	const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
	if (!ctx) return null;
	let ignored = true;
	for (const sentinel of SENTINELS) {
		ctx.fillStyle = sentinel;
		ctx.fillStyle = v;
		if (ctx.fillStyle !== sentinel) ignored = false;
	}
	if (ignored) return null;
	ctx.clearRect(0, 0, 1, 1);
	ctx.fillRect(0, 0, 1, 1);
	const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
	return a === 255 ? `rgb(${r}, ${g}, ${b})` : null;
}

export class ManifestLink {
	private link: HTMLLinkElement | null = null;
	private url: string | null = null;
	private json: string | null = null;

	/** An equal manifest keeps its URL (settings reload often, unchanged). */
	set(manifest: Record<string, unknown> | null): void {
		if (!manifest) {
			this.destroy();
			return;
		}
		const json = JSON.stringify(manifest);
		if (this.link && json === this.json) return;
		this.json = json;
		const blob = new Blob([json], { type: 'application/manifest+json' });
		const next = URL.createObjectURL(blob);
		if (!this.link) {
			this.link = document.createElement('link');
			this.link.rel = 'manifest';
			document.head.appendChild(this.link);
		}
		this.link.href = next;
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = next;
	}

	destroy(): void {
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = null;
		this.json = null;
		this.link?.remove();
		this.link = null;
	}
}
