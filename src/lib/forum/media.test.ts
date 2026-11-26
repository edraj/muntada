import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { defaultSettings } from '$lib/model/defaults';
import { filePlaceholder } from '$lib/model/files';
import type { ForumSettings } from '$lib/model/types';

const h = vi.hoisted(() => ({
	client: {
		upload: vi.fn(),
		payloadUrl: vi.fn(
			(rt: string, subpath: string, shortname: string, ext: string) =>
				`http://d:8383/managed/payload/${rt}/montada${subpath}/${shortname}.${ext}`
		)
	},
	forum: { settings: null as ForumSettings | null }
}));

vi.mock('$lib/dmart/client', () => h.client);
vi.mock('$lib/state/forum.svelte', () => ({ forum: h.forum }));

import {
	PENDING_PREFIX,
	MediaError,
	pendingId,
	placeholder,
	replacePlaceholders,
	downscaleImage,
	isAvatarPicture,
	uploadMedia,
	uploadPending
} from './media';
import { markVoice } from './files';

const post = { subpath: '/c/pub/general', shortname: 'ab12' };
const png = (name: string, bytes = 10) =>
	new File([new Uint8Array(bytes)], name, { type: 'image/png' });

beforeEach(() => {
	vi.clearAllMocks();
	h.forum.settings = defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'ocean' });
	h.client.upload.mockResolvedValue({ resource_type: 'media', shortname: 'm1', subpath: '' });
});

describe('replacePlaceholders', () => {
	it('swaps known ids for their URL and turns unknown ones into their alt text', () => {
		expect(replacePlaceholders('![a](pending:1) ![b](pending:2)', { '1': 'u1' })).toBe(
			'![a](u1) b'
		);
	});

	it('with no URLs leaves a clean text-only body (what a post is created with)', () => {
		const md = `hi ${placeholder(pendingId(0), 'cat.png')}\n${placeholder(pendingId(1), 'x.jpg')}`;
		expect(replacePlaceholders(md, {})).toBe('hi cat\nx');
	});

	it('leaves ordinary images and links alone', () => {
		const md = '![x](http://d:8383/x.png) [pending:1](pending:1)';
		expect(replacePlaceholders(md, { '1': 'u1' })).toBe(md);
	});

	it('round-trips placeholder()', () => {
		const md = placeholder(pendingId(0), 'my [cat] (1).png');
		expect(md.startsWith('![')).toBe(true);
		expect(md).toContain(`(${PENDING_PREFIX}1)`);
		expect(replacePlaceholders(md, { '1': 'U' })).toMatch(/^!\[[^\]]*\]\(U\)$/);
	});
});

describe('uploadMedia', () => {
	it('rejects an oversize file before any network call', async () => {
		h.forum.settings!.features.max_attachment_mb = 1;
		const big = png('big.png', 1024 * 1024 + 1);
		await expect(uploadMedia(post, big)).rejects.toBeInstanceOf(MediaError);
		await expect(uploadMedia(post, big)).rejects.toMatchObject({ code: 'too_large' });
		expect(h.client.upload).not.toHaveBeenCalled();
	});

	it('rejects non-raster files (svg) and disabled attachments before any network call', async () => {
		const svg = new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' });
		await expect(uploadMedia(post, svg)).rejects.toMatchObject({ code: 'not_image' });
		h.forum.settings!.features.attachments = false;
		await expect(uploadMedia(post, png('a.png'))).rejects.toMatchObject({ code: 'disabled' });
		expect(h.client.upload).not.toHaveBeenCalled();
	});

	it('uploads a media attachment on the post and returns its payload URL', async () => {
		const out = await uploadMedia(post, png('Photo.PNG'));
		expect(h.client.upload).toHaveBeenCalledTimes(1);
		const [rt, subpath, shortname, file] = h.client.upload.mock.calls[0];
		expect([rt, subpath, shortname]).toEqual(['media', '/c/pub/general/ab12', 'auto']);
		expect((file as File).name).toMatch(/\.png$/);
		// exactly is_active: a top-level tags or acl would be refused (member_interact)
		expect(h.client.upload.mock.calls[0][4]).toEqual({ is_active: true });
		expect(h.client.payloadUrl).toHaveBeenCalledWith('media', '/c/pub/general/ab12', 'm1', 'png');
		expect(out).toEqual({
			shortname: 'm1',
			url: 'http://d:8383/managed/payload/media/montada/c/pub/general/ab12/m1.png'
		});
	});
});

describe('file placeholders', () => {
	it('become the file’s link (its URL carries the mark), or its name when it failed', () => {
		const md = `a ${filePlaceholder('1', 'Q3.pdf')} b ${filePlaceholder('2', 'x.zip')} ![p](pending:3)`;
		expect(replacePlaceholders(md, { '1': 'u1#file=5', '3': 'u3' })).toBe(
			'a [Q3.pdf](u1#file=5) b x.zip ![p](u3)'
		);
	});

	it('are uploaded as files, under a fixed name and the type of their kind', async () => {
		const pdf = new File(['%PDF-1.4'], 'Q3 report.pdf', { type: 'application/pdf' });
		const voice = markVoice(
			new File([new Uint8Array(9)], 'voice-note.webm', { type: 'audio/webm' })
		);
		const md = `${filePlaceholder(pendingId(0), 'Q3 report.pdf')}\n${placeholder(pendingId(1), 'b.png')}\n${filePlaceholder(pendingId(2), 'Voice note')}`;
		const out = await uploadPending(post, md, [pdf, png('b.png'), voice]);
		expect(out.failed).toEqual([]);
		expect(out.urls).toEqual({
			'1': 'http://d:8383/managed/payload/media/montada/c/pub/general/ab12/m1.pdf#file=8',
			'2': 'http://d:8383/managed/payload/media/montada/c/pub/general/ab12/m1.png',
			'3': 'http://d:8383/managed/payload/media/montada/c/pub/general/ab12/m1.webm#voice=9'
		});
		const sent = h.client.upload.mock.calls.map((c) => [(c[3] as File).name, (c[3] as File).type]);
		expect(sent).toEqual([
			['file.pdf', 'application/pdf'],
			['image.png', 'image/png'],
			['file.webm', 'audio/webm']
		]);
	});
});

describe('uploadPending', () => {
	it('uploads only the files whose placeholder is still in the text', async () => {
		const md = `${placeholder(pendingId(1), 'b.png')}`;
		const out = await uploadPending(post, md, [png('a.png'), png('b.png')]);
		expect(h.client.upload).toHaveBeenCalledTimes(1);
		expect(out.failed).toEqual([]);
		expect(Object.keys(out.urls)).toEqual(['2']);
	});

	const mdFor = (n: number) =>
		Array.from({ length: n }, (_, i) => placeholder(pendingId(i), `f${i}.png`)).join('\n');
	const files = (n: number) => Array.from({ length: n }, (_, i) => png(`f${i}.png`));

	it('runs at most 3 uploads at a time and uses every slot', async () => {
		let running = 0;
		let peak = 0;
		h.client.upload.mockImplementation(async () => {
			peak = Math.max(peak, ++running);
			await new Promise((r) => setTimeout(r, 5));
			running--;
			return { resource_type: 'media', shortname: 'm1', subpath: '' };
		});
		const out = await uploadPending(post, mdFor(8), files(8));
		expect(peak).toBe(3);
		expect(h.client.upload).toHaveBeenCalledTimes(8);
		expect(Object.keys(out.urls)).toHaveLength(8);
	});

	it('keeps urls and failures in the original order whatever order uploads finish in', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		// files are re-named image.<ext> on upload, so key the mock on call order (= file order)
		let n = 0;
		h.client.upload.mockImplementation(async () => {
			const i = n++;
			await new Promise((r) => setTimeout(r, 20 - i * 4));
			if (i === 1 || i === 3) throw new Error('boom');
			return { resource_type: 'media', shortname: `m${i}`, subpath: '' };
		});
		const out = await uploadPending(post, mdFor(5), files(5));
		expect(Object.keys(out.urls)).toEqual(['1', '3', '5']);
		expect(out.failed).toEqual(['f1.png', 'f3.png']);
	});
});

describe('isAvatarPicture', () => {
	it('takes a picture of any raster type, never an SVG or another file', () => {
		const f = (name: string, type: string) => new File(['x'], name, { type });
		for (const [name, type] of [
			['a.png', 'image/png'],
			['a.jpg', 'image/jpeg'],
			['a.webp', 'image/webp'],
			['a.gif', 'image/gif'],
			['a.avif', 'image/avif']
		])
			expect(isAvatarPicture(f(name, type)), type).toBe(true);
		for (const [name, type] of [
			['a.svg', 'image/svg+xml'],
			['a.svg', 'IMAGE/SVG+XML'],
			['a.pdf', 'application/pdf'],
			['a.png', '']
		])
			expect(isAvatarPicture(f(name, type)), type).toBe(false);
	});
});

describe('downscaleImage', () => {
	type Enc = { type: string; quality?: number };
	const calls = {
		draws: [] as number[][],
		encodes: [] as Enc[],
		canvas: [] as number[][],
		closed: 0
	};
	const setup = (opts: {
		width: number;
		height: number;
		alpha?: boolean;
		webp?: boolean;
		outBytes?: number;
	}) => {
		calls.draws = [];
		calls.encodes = [];
		calls.canvas = [];
		calls.closed = 0;
		vi.stubGlobal(
			'createImageBitmap',
			vi.fn(async () => ({
				width: opts.width,
				height: opts.height,
				close: () => void calls.closed++
			}))
		);
		vi.stubGlobal(
			'OffscreenCanvas',
			class {
				constructor(w: number, h: number) {
					calls.canvas.push([w, h]);
				}
				getContext() {
					return {
						drawImage: (_b: unknown, x: number, y: number, w: number, h: number) =>
							calls.draws.push([x, y, w, h]),
						getImageData: (_x: number, _y: number, w: number, h: number) => {
							const d = new Uint8ClampedArray(w * h * 4).fill(255);
							if (opts.alpha) d[3] = 0;
							return { data: d };
						}
					};
				}
				async convertToBlob(enc: Enc) {
					calls.encodes.push(enc);
					const type = enc.type === 'image/webp' && opts.webp === false ? 'image/png' : enc.type;
					return new Blob([new Uint8Array(opts.outBytes ?? 100)], { type });
				}
			}
		);
	};
	const big = (name: string, type: string, bytes = 2 * 1024 * 1024) =>
		new File([new Uint8Array(bytes)], name, { type });

	afterEach(() => vi.unstubAllGlobals());

	it('is a no-op where createImageBitmap does not exist (jsdom, old browsers)', async () => {
		const f = big('a.jpg', 'image/jpeg');
		expect(await downscaleImage(f, 2048)).toBe(f);
	});

	it('leaves an animated WebP or APNG alone without decoding it (a still frame would lose the animation)', async () => {
		setup({ width: 4000, height: 3000 });
		const withHead = (head: string, name: string, type: string) => {
			const bytes = new Uint8Array(2 * 1024 * 1024);
			for (let i = 0; i < head.length; i++) bytes[i] = head.charCodeAt(i);
			return new File([bytes], name, { type });
		};
		const webp = withHead(
			'RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0\0\0\0\0\0\0ANIM',
			'a.webp',
			'image/webp'
		);
		const apng = withHead(
			'\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\bacTL',
			'a.png',
			'image/png'
		);
		expect(await downscaleImage(webp, 2048)).toBe(webp);
		expect(await downscaleImage(apng, 2048)).toBe(apng);
		expect(createImageBitmap).not.toHaveBeenCalled();
	});

	it('leaves GIFs, SVGs and non-images alone without decoding them', async () => {
		setup({ width: 5000, height: 4000 });
		for (const f of [
			big('a.gif', 'image/gif'),
			big('a.svg', 'image/svg+xml'),
			big('a.txt', 'text/plain')
		])
			expect(await downscaleImage(f, 2048)).toBe(f);
		expect(createImageBitmap).not.toHaveBeenCalled();
	});

	it('leaves an image within the edge and under 1 MB alone', async () => {
		setup({ width: 2048, height: 1000 });
		const f = big('a.jpg', 'image/jpeg', 1000);
		expect(await downscaleImage(f, 2048)).toBe(f);
		expect(calls.closed).toBe(1);
	});

	it('re-encodes an image within the edge but over 1 MB, when that is smaller', async () => {
		setup({ width: 1000, height: 800 });
		const out = await downscaleImage(big('a.jpg', 'image/jpeg'), 2048);
		expect(out.name).toBe('a.webp');
		expect(calls.canvas).toEqual([[1000, 800]]);
	});

	it('scales the long edge down to maxEdge, keeping the ratio, as WebP 0.85', async () => {
		setup({ width: 4000, height: 3000 });
		const out = await downscaleImage(big('IMG_1.jpeg', 'image/jpeg'), 2048);
		expect(calls.canvas).toEqual([[2048, 1536]]);
		expect(calls.draws).toEqual([[0, 0, 2048, 1536]]);
		expect(calls.encodes).toEqual([{ type: 'image/webp', quality: 0.85 }]);
		expect(out.type).toBe('image/webp');
		expect(out.name).toBe('IMG_1.webp');
		expect(out.size).toBe(100);
		expect(calls.closed).toBe(1);
	});

	it('scales portrait images by their height', async () => {
		setup({ width: 3000, height: 6000 });
		await downscaleImage(big('a.png', 'image/png'), 256);
		expect(calls.canvas).toEqual([[128, 256]]);
	});

	it('keeps a transparent PNG as PNG', async () => {
		setup({ width: 4000, height: 4000, alpha: true });
		const out = await downscaleImage(big('a.png', 'image/png'), 2048);
		expect(calls.encodes.map((e) => e.type)).toEqual(['image/png']);
		expect(out.type).toBe('image/png');
		expect(out.name).toBe('a.png');
	});

	it('uses WebP for an opaque PNG', async () => {
		setup({ width: 4000, height: 4000 });
		const out = await downscaleImage(big('a.png', 'image/png'), 2048);
		expect(out.type).toBe('image/webp');
	});

	it('falls back to JPEG 0.85 when the browser cannot produce WebP', async () => {
		setup({ width: 4000, height: 3000, webp: false });
		const out = await downscaleImage(big('a.png', 'image/png'), 2048);
		expect(calls.encodes.map((e) => e.type)).toEqual(['image/webp', 'image/jpeg']);
		expect(calls.encodes[1].quality).toBe(0.85);
		expect(out.type).toBe('image/jpeg');
		expect(out.name).toBe('a.jpg');
	});

	it('returns the original when the result is not smaller', async () => {
		setup({ width: 4000, height: 3000, outBytes: 5 * 1024 * 1024 });
		const f = big('a.jpg', 'image/jpeg');
		expect(await downscaleImage(f, 2048)).toBe(f);
	});

	it('returns the original when decoding fails', async () => {
		vi.stubGlobal(
			'createImageBitmap',
			vi.fn(async () => {
				throw new Error('bad image');
			})
		);
		const f = big('a.jpg', 'image/jpeg');
		expect(await downscaleImage(f, 2048)).toBe(f);
	});
});
