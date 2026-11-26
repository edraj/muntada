import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	montadaPreview: vi.fn(),
	montadaStatus: vi.fn(),
	getEntry: vi.fn(),
	patch: vi.fn(),
	uploadMedia: vi.fn()
}));

vi.mock('$lib/dmart/client', () => ({
	DmartError: class extends Error {},
	montadaPreview: h.montadaPreview,
	montadaStatus: h.montadaStatus,
	getEntry: h.getEntry,
	patch: h.patch
}));
vi.mock('./media', () => ({
	IMAGE_TYPES: {
		'image/png': 'png',
		'image/jpeg': 'jpg',
		'image/gif': 'gif',
		'image/webp': 'webp'
	},
	uploadMedia: h.uploadMedia
}));
vi.mock('$lib/state/cache.svelte', () => ({ cached: vi.fn(), invalidate: vi.fn() }));
vi.mock('$lib/config', () => ({ getConfig: () => ({ space: 'montada' }) }));

import type { Reply } from '$lib/model/types';
import {
	attachPreviewPictures,
	draftOf,
	fetchPreview,
	initialPreviews,
	keptDrafts,
	knownPreview,
	sniffPicture,
	type PreviewDraft
} from './previews';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array(20).fill(1)]);
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const answer = (over: Record<string, unknown> = {}) => ({
	url: 'https://a.test/',
	site: 'A',
	title: 'Title',
	description: 'Words',
	image: { type: 'image/png', data: b64(PNG) },
	...over
});

beforeEach(() => {
	for (const f of Object.values(h)) f.mockReset();
});

describe('draftOf', () => {
	it('turns an answer into a draft with its picture as a file', async () => {
		const d = draftOf('https://a.test/', answer())!;
		expect(d).toMatchObject({
			url: 'https://a.test/',
			site: 'A',
			title: 'Title',
			description: 'Words'
		});
		expect(d.picture?.type).toBe('image/png');
		expect(d.picture?.name).toBe('preview.png');
		expect(new Uint8Array(await d.picture!.arrayBuffer())).toEqual(PNG);
	});

	it("drops a picture whose bytes aren't what the server said, or that isn't base64", () => {
		const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
		expect(
			draftOf('u', answer({ image: { type: 'image/png', data: b64(svg) } }))?.picture
		).toBeNull();
		expect(
			draftOf('u', answer({ image: { type: 'image/jpeg', data: b64(PNG) } }))?.picture
		).toBeNull();
		expect(draftOf('u', answer({ image: { type: 'image/png', data: '%%%' } }))?.picture).toBeNull();
	});

	it('is nothing for an answer without a title or a description', () => {
		expect(draftOf('u', answer({ title: '', description: ' ' }))).toBeNull();
	});
});

describe('sniffPicture', () => {
	it('knows the four raster types and nothing else', () => {
		const pad = (s: string) => new TextEncoder().encode(s.padEnd(16, '\0'));
		expect(sniffPicture(PNG)).toBe('image/png');
		expect(sniffPicture(Uint8Array.from([0xff, 0xd8, 0xff, ...Array(12).fill(0)]))).toBe(
			'image/jpeg'
		);
		expect(sniffPicture(pad('GIF89a'))).toBe('image/gif');
		expect(sniffPicture(pad('RIFF\0\0\0\0WEBP'))).toBe('image/webp');
		expect(sniffPicture(pad('<svg'))).toBeNull();
		expect(sniffPicture(new Uint8Array(2))).toBeNull();
	});
});

describe('fetchPreview', () => {
	it('asks once per link: an answer, or why there is none', async () => {
		h.montadaPreview.mockResolvedValueOnce({ preview: answer() });
		const d = await fetchPreview('https://once.test/');
		expect(typeof d).toBe('object');
		expect(await fetchPreview('https://once.test/')).toBe(d);
		expect(knownPreview('https://once.test/')).toBe(d);
		expect(h.montadaPreview).toHaveBeenCalledTimes(1);

		h.montadaPreview.mockResolvedValueOnce({ refused: 404 });
		expect(await fetchPreview('https://none.test/')).toBe('none');
		expect(knownPreview('https://none.test/')).toBeNull();

		// too many: not kept, asked again later
		h.montadaPreview.mockResolvedValueOnce({ refused: 429 });
		expect(await fetchPreview('https://busy.test/')).toBe('busy');
		expect(knownPreview('https://busy.test/')).toBeUndefined();

		// another preview of the member's is being made: not kept either
		h.montadaPreview.mockResolvedValueOnce({ refused: 409 });
		expect(await fetchPreview('https://wait.test/')).toBe('wait');
		expect(knownPreview('https://wait.test/')).toBeUndefined();

		h.montadaPreview.mockResolvedValueOnce({ refused: 403 });
		expect(await fetchPreview('https://off.test/')).toBe('off');
	});
});

describe('initialPreviews / attachPreviewPictures', () => {
	const reply = { ref: { subpath: '/c/pub/general/t1', shortname: 'r1' } } as unknown as Reply;
	const draft = (url: string, picture: File | null): PreviewDraft => ({
		url,
		site: '',
		title: 'T',
		description: '',
		picture
	});
	const file = () => new File([PNG], 'preview.png', { type: 'image/png' });

	it('keeps only the drafts whose link still stands alone on a line of the text sent', () => {
		const a = draft('https://a.test/', null);
		const b = draft('https://b.test/', null);
		expect(keptDrafts('https://b.test/\nhttps://a.test/', [a, b])).toEqual([b, a]);
		// a link deleted (or put in a sentence) just before posting leaves its card behind
		expect(keptDrafts('see https://a.test/ now', [a, b])).toEqual([]);
		expect(keptDrafts('https://a.test/', undefined)).toEqual([]);
	});

	it('creates the post with the texts only', () => {
		expect(initialPreviews([draft('https://a.test/', file())])).toEqual([
			{ url: 'https://a.test/', title: 'T', image: null }
		]);
	});

	it("uploads each picture as the post's own attachment, then names it in one patch", async () => {
		h.uploadMedia.mockResolvedValueOnce({ shortname: 'abc123', url: 'x' });
		const out = await attachPreviewPictures(reply, [
			draft('https://a.test/', file()),
			draft('https://b.test/', null)
		]);
		expect(h.uploadMedia).toHaveBeenCalledWith(reply.ref, expect.any(File));
		expect(out.map((p) => p.image)).toEqual(['abc123.png', null]);
		expect(h.patch).toHaveBeenCalledTimes(1);
		expect(h.patch.mock.calls[0][3]).toEqual({
			payload: {
				content_type: 'json',
				body: {
					previews: [
						{ url: 'https://a.test/', title: 'T', image: 'abc123.png' },
						{ url: 'https://b.test/', title: 'T', image: null }
					]
				}
			}
		});
	});

	it('never fails the post: a refused upload leaves the card without its picture', async () => {
		h.uploadMedia.mockRejectedValueOnce(new Error('Attachments are turned off'));
		const out = await attachPreviewPictures(reply, [draft('https://a.test/', file())]);
		expect(out[0].image).toBeNull();
		expect(h.patch).not.toHaveBeenCalled();
		h.uploadMedia.mockResolvedValueOnce({ shortname: 'abc123', url: 'x' });
		h.patch.mockRejectedValueOnce(new Error('refused'));
		const out2 = await attachPreviewPictures(reply, [draft('https://a.test/', file())]);
		expect(out2[0].image).toBeNull();
	});

	it('writes nothing more when no preview has a picture', async () => {
		await attachPreviewPictures(reply, [draft('https://a.test/', null)]);
		expect(h.uploadMedia).not.toHaveBeenCalled();
		expect(h.patch).not.toHaveBeenCalled();
	});
});
