import { payloadUrl, upload } from '$lib/dmart/client';
import { FILE_PLACEHOLDER } from '$lib/model/files';
import { attachmentSubpath } from '$lib/model/paths';
import type { PostRef } from '$lib/model/types';
import { forum } from '$lib/state/forum.svelte';
import { uploadFile } from './files';

/**
 * Images in a post being written are `![alt](pending:<id>)` until the post exists; then each is
 * uploaded as a `media` attachment on the post and the placeholder becomes its payload URL.
 * Files (forum/files.ts) are `[name](pending-file:<id>)` the same way, and become a file's token.
 * The editor queues files append-only, so the id of `files[i]` is always `pendingId(i)`.
 */
export const PENDING_PREFIX = 'pending:';

/** Raster images only: an SVG is a document, not a picture. MIME type → stored extension. */
export const IMAGE_TYPES: Readonly<Record<string, string>> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/gif': 'gif',
	'image/webp': 'webp'
};
const EXT_TYPES: Readonly<Record<string, string>> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp'
};

export type MediaErrorCode = 'disabled' | 'not_image' | 'too_large' | 'failed';

/** Refusals decided before any upload; `code` is for translated messages. */
export class MediaError extends Error {
	code: MediaErrorCode;
	constructor(code: MediaErrorCode, message: string) {
		super(message);
		this.name = 'MediaError';
		this.code = code;
	}
}

/** The placeholder id of the file queued at `index`. */
export function pendingId(index: number): string {
	return String(index + 1);
}

/** Markdown that stands for a queued file until it is uploaded. */
export function placeholder(id: string, name: string): string {
	const alt =
		name
			.replace(/\.[A-Za-z0-9]{1,5}$/, '')
			.replace(/[[\]()\\!`*_<>\r\n]+/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 60) || 'image';
	return `![${alt}](${PENDING_PREFIX}${id})`;
}

const PLACEHOLDER = /!\[((?:\\.|[^\\\]])*)\]\(pending:([A-Za-z0-9_-]+)\)/g;

/**
 * `![n](pending:<id>)` → `![n](<url>)` and `[n](pending-file:<id>)` → `[n](<url>)` (a file's URL
 * carries its mark); an id without a URL leaves only its alt text or name.
 */
export function replacePlaceholders(md: string, urls: Record<string, string>): string {
	return md
		.replace(PLACEHOLDER, (_m, alt: string, id: string) =>
			Object.hasOwn(urls, id) ? `![${alt}](${urls[id]})` : alt
		)
		.replace(FILE_PLACEHOLDER, (_m, name: string, id: string) =>
			Object.hasOwn(urls, id) ? `[${name}](${urls[id]})` : name
		);
}

/** Ids of the placeholders present in `md`, pictures' and files' alike. */
export function placeholderIds(md: string): string[] {
	return [...new Set([...pictureIds(md), ...fileIds(md)])];
}

/** Ids of the pictures' placeholders in `md`. */
export function pictureIds(md: string): string[] {
	return [...md.matchAll(PLACEHOLDER)].map((m) => m[2]);
}

/** Ids of the files' placeholders in `md`. */
export function fileIds(md: string): string[] {
	return [...md.matchAll(FILE_PLACEHOLDER)].map((m) => m[2]);
}

/** The largest upload the forum accepts, in bytes. */
export function maxAttachmentBytes(): number {
	const mb = forum.settings?.features.max_attachment_mb;
	return (typeof mb === 'number' && mb > 0 ? mb : 5) * 1024 * 1024;
}

function extensionOf(file: File): string | null {
	const byType = IMAGE_TYPES[file.type];
	if (byType) return byType;
	if (file.type) return null;
	const ext = /\.([A-Za-z0-9]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
	return EXT_TYPES[ext] ? IMAGE_TYPES[EXT_TYPES[ext]] : null;
}

/** Why `file` cannot be attached, or null when it can (no network involved). */
export function checkMedia(file: File): MediaError | null {
	if (forum.settings?.features.attachments === false)
		return new MediaError('disabled', 'Attachments are turned off');
	if (!extensionOf(file)) return new MediaError('not_image', `${file.name} is not an image`);
	if (file.size > maxAttachmentBytes())
		return new MediaError('too_large', `${file.name} is larger than the upload limit`);
	return null;
}

/**
 * Whether `file` may be an avatar: a picture, never an SVG (a member's grants refuse storing one:
 * model/payloadTypes.ts). Formats the browser converts on the way (downscaleImage) pass as theirs.
 */
export function isAvatarPicture(file: File): boolean {
	const type = file.type.toLowerCase();
	return type.startsWith('image/') && !type.includes('svg');
}

/** Post photos are shrunk to this long edge (px) before they are queued. */
export const POST_PHOTO_EDGE = 2048;
/** Avatars are shrunk to this long edge (px) before they are uploaded. */
export const AVATAR_EDGE = 256;

const KEEP_BELOW_BYTES = 1024 * 1024;
const QUALITY = 0.85;

type Surface = {
	canvas: OffscreenCanvas | HTMLCanvasElement;
	ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
};

function surface(w: number, h: number): Surface | null {
	if (typeof OffscreenCanvas !== 'undefined') {
		const canvas = new OffscreenCanvas(w, h);
		const ctx = canvas.getContext('2d');
		return ctx ? { canvas, ctx } : null;
	}
	if (typeof document === 'undefined') return null;
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d');
	return ctx ? { canvas, ctx } : null;
}

function encode(canvas: Surface['canvas'], type: string, quality?: number): Promise<Blob | null> {
	if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality });
	return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** True when a sample of the drawn pixels has any non-opaque one. */
function hasAlpha(ctx: Surface['ctx'], w: number, h: number): boolean {
	const step = Math.max(1, Math.floor(Math.max(w, h) / 64));
	// read the pixels once, look at a grid of about 64x64 sample points
	const { data } = ctx.getImageData(0, 0, w, h);
	for (let y = 0; y < h; y += step)
		for (let x = 0; x < w; x += step) if (data[(y * w + x) * 4 + 3] < 255) return true;
	return false;
}

/** Whether downscaleImage may make this file smaller (a still raster image, in a browser that decodes here). */
export function mayShrink(file: File): boolean {
	const type = file.type.toLowerCase();
	if (!type.startsWith('image/') || type === 'image/gif' || type.includes('svg')) return false;
	return typeof createImageBitmap === 'function';
}

/** An animated WebP (an `ANIM` chunk) or APNG (`acTL` before the image data): kept as is. */
async function isAnimated(file: File): Promise<boolean> {
	const type = file.type.toLowerCase();
	if (type !== 'image/webp' && type !== 'image/png' && type !== 'image/apng') return false;
	const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
	const text = new TextDecoder('latin1').decode(head); // byte for byte: chunk names are ASCII
	if (type === 'image/webp') return text.includes('ANIM');
	const actl = text.indexOf('acTL');
	const idat = text.indexOf('IDAT');
	return actl !== -1 && (idat === -1 || actl < idat);
}

/**
 * Shrinks a picked image so its long edge is at most `maxEdge` and re-encodes it (WebP 0.85, JPEG
 * where WebP is unavailable, PNG for transparent PNGs). Returns `file` itself when it is a GIF
 * (animation), an SVG or not an image, when the browser cannot decode it here, when it already fits
 * `maxEdge` and is under 1 MB, or when the result would not be smaller. Never throws.
 */
export async function downscaleImage(file: File, maxEdge: number): Promise<File> {
	if (!mayShrink(file)) return file;
	const type = file.type.toLowerCase();
	let bitmap: ImageBitmap | null = null;
	try {
		if (await isAnimated(file)) return file;
		bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
		const { width, height } = bitmap;
		const scale = Math.min(1, maxEdge / Math.max(width, height));
		if (scale === 1 && file.size < KEEP_BELOW_BYTES) return file;
		const w = Math.max(1, Math.round(width * scale));
		const h = Math.max(1, Math.round(height * scale));
		const s = surface(w, h);
		if (!s) return file;
		s.ctx.drawImage(bitmap, 0, 0, w, h);
		let blob: Blob | null = null;
		if ((type === 'image/png' || type === 'image/webp') && hasAlpha(s.ctx, w, h)) {
			blob = await encode(s.canvas, 'image/png');
		} else {
			blob = await encode(s.canvas, 'image/webp', QUALITY);
			if (blob?.type !== 'image/webp') blob = await encode(s.canvas, 'image/jpeg', QUALITY);
		}
		if (!blob || !IMAGE_TYPES[blob.type] || blob.size >= file.size) return file;
		const name = file.name.replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'image';
		return new File([blob], `${name}.${IMAGE_TYPES[blob.type]}`, { type: blob.type });
	} catch {
		return file;
	} finally {
		bitmap?.close();
	}
}

/**
 * Uploads `file` as a `media` attachment of `post` (shortname "auto") and returns its URL.
 * Refuses disabled attachments, non-images and files over `features.max_attachment_mb`
 * before any network call. The local file name is not sent, only its extension.
 */
export async function uploadMedia(
	post: PostRef,
	file: File
): Promise<{ shortname: string; url: string }> {
	const refusal = checkMedia(file);
	if (refusal) throw refusal;
	const ext = extensionOf(file) as string;
	const named = new File([file], `image.${ext}`, { type: EXT_TYPES[ext] });
	const sub = attachmentSubpath(post);
	const rec = await upload('media', sub, 'auto', named, { is_active: true });
	const shortname = rec?.shortname;
	if (!shortname || shortname === 'auto')
		throw new MediaError('failed', 'dmart did not return the attachment');
	return { shortname, url: payloadUrl('media', sub, shortname, ext) };
}

/** How many post photos are uploaded at the same time. */
const UPLOAD_CONCURRENCY = 3;

/**
 * Uploads the queued files whose placeholder is still in `md` (a file whose placeholder was
 * deleted is skipped), up to 3 at a time: a picture's placeholder as a picture, a file's as a
 * file (forum/files.ts). `urls` and `failed` come back in file order. Never throws: failures
 * come back as file names.
 */
export async function uploadPending(
	post: PostRef,
	md: string,
	files: readonly File[]
): Promise<{ urls: Record<string, string>; failed: string[] }> {
	const pictures = new Set(pictureIds(md));
	const attached = new Set(fileIds(md));
	const todo = files
		.map((file, i) => ({ file, id: pendingId(i) }))
		.filter((t) => pictures.has(t.id) || attached.has(t.id));
	const results: (string | null)[] = new Array(todo.length).fill(null);
	let next = 0;
	const worker = async (): Promise<void> => {
		while (next < todo.length) {
			const at = next++;
			const { file, id } = todo[at];
			try {
				results[at] = pictures.has(id)
					? (await uploadMedia(post, file)).url
					: await uploadFile(post, file);
			} catch (e) {
				console.warn('montada: upload failed', file.name, e);
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, todo.length) }, worker));
	const urls: Record<string, string> = {};
	const failed: string[] = [];
	todo.forEach(({ file, id }, i) => {
		const url = results[i];
		if (url === null) failed.push(file.name);
		else urls[id] = url;
	});
	return { urls, failed };
}

/** File names as a localized list, for "these uploads failed" messages. */
export function fileList(names: readonly string[], locale: 'en' | 'ar'): string {
	try {
		return new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
	} catch {
		return names.join(', ');
	}
}
