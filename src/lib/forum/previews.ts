/*
 * Link previews (round 3, feature 14), the browser's side. While a member writes a thread or a
 * reply, each link alone on its line (model/previews.ts previewLinks) is sent to Montada's
 * montada_api plugin (`GET /montada_api/preview?url=`), which fetches the page and its picture
 * from the server. The composer shows the cards (✕ drops one); on posting, the post is created
 * with them (text only), then each picture is uploaded as the post's own media attachment, as
 * pictures are (media.ts uploadMedia), and `previews` is patched to name it. A picture that can't
 * be uploaded (attachments off, over the size limit) leaves its card without one; nothing about
 * a preview ever fails the post.
 *
 * Offered only where it works: a member signed in, the forum updated (/settings/previews_ready),
 * the admin's switch on (`features.link_previews`, absent = on) and montada_api 1.2 or later
 * running for this forum (its status).
 */
import { getConfig } from '$lib/config';
import {
	getEntry,
	montadaPreview,
	montadaStatus,
	patch,
	type PreviewAnswer
} from '$lib/dmart/client';
import { PREVIEWS_READY, SUB } from '$lib/model/paths';
import {
	PREVIEW_DESCRIPTION_MAX,
	PREVIEW_SITE_MAX,
	PREVIEW_TITLE_MAX,
	PREVIEWS_MAX,
	previewLinks,
	previewRouteRunning,
	previewText,
	storedPreview,
	type LinkPreview
} from '$lib/model/previews';
import type { PostRef, Reply, Thread } from '$lib/model/types';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { IMAGE_TYPES, uploadMedia } from './media';
import { memberTagsState, type MemberTagsState } from './upgrade';

/** A preview the composer holds: its texts, and the picture the server fetched, to upload. */
export interface PreviewDraft {
	url: string;
	site: string;
	title: string;
	description: string;
	picture: File | null;
}

/** Whether "Update forum" made posts able to keep previews: its marker is there. */
export async function probePreviews(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, PREVIEWS_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probePreviews through the shared cache (the settings folder holds the marker). */
export function cachedPreviewsState(): Cached<MemberTagsState> {
	return cached('previews:ready', [SUB.settings], probePreviews);
}

/** Whether montada_api makes previews for this forum (its status; false on any failure). */
export async function probePreviewRoute(): Promise<boolean> {
	return previewRouteRunning(await montadaStatus(), getConfig().space);
}

/** probePreviewRoute through the shared cache (a minute old at most). */
export function cachedPreviewRoute(): Cached<boolean> {
	return cached('previews:route', [], probePreviewRoute, { maxAgeMs: 60_000 });
}

/** The bytes of a base64 string; null when it is not base64. */
function bytesOf(b64: string): Uint8Array<ArrayBuffer> | null {
	try {
		const bin = atob(b64);
		const out = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
		return out;
	} catch {
		return null;
	}
}

/** The raster type `b` starts like (PNG, JPEG, GIF, WebP), or null. */
export function sniffPicture(b: Uint8Array): string | null {
	const at = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
	if (b.length < 12) return null;
	if (b[0] === 0x89 && at(1, 'PNG\r\n\x1a\n')) return 'image/png';
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
	if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif';
	if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
	return null;
}

/**
 * The composer's draft of an answer: texts cut to the stored lengths, the picture as a File only
 * when its bytes are the raster type the server said (checked again here).
 */
export function draftOf(url: string, a: PreviewAnswer): PreviewDraft | null {
	const title = previewText(a.title, PREVIEW_TITLE_MAX);
	const description = previewText(a.description, PREVIEW_DESCRIPTION_MAX);
	if (!title && !description) return null;
	let picture: File | null = null;
	const bytes = a.image ? bytesOf(a.image.data) : null;
	const type = bytes ? sniffPicture(bytes) : null;
	if (bytes && type && type === a.image?.type && IMAGE_TYPES[type])
		picture = new File([bytes], `preview.${IMAGE_TYPES[type]}`, { type });
	return { url, site: previewText(a.site, PREVIEW_SITE_MAX), title, description, picture };
}

/** Answers already asked for in this tab, by link (null: no preview). */
const answers = new Map<string, PreviewDraft | null>();
const ANSWERS_MAX = 100;

/**
 * Why a preview was not made: 'none' (no preview of that link), 'busy' (asked too often this
 * minute), 'wait' (another preview of the member's is being made: ask again shortly), 'off'.
 */
export type PreviewMiss = 'none' | 'busy' | 'wait' | 'off';

/**
 * The preview of `url`, asked once per tab: a draft, or why there is none. A "busy" or "wait"
 * answer is not kept (ask again later).
 */
export async function fetchPreview(url: string): Promise<PreviewDraft | PreviewMiss> {
	if (answers.has(url)) return answers.get(url) ?? 'none';
	const r = await montadaPreview(url);
	if ('refused' in r) {
		if (r.refused === 429) return 'busy';
		if (r.refused === 409) return 'wait';
		if (r.refused === 403 || r.refused === 0) return 'off';
		answers.set(url, null);
		return 'none';
	}
	const d = draftOf(url, r.preview);
	answers.set(url, d);
	if (answers.size > ANSWERS_MAX) answers.delete(answers.keys().next().value!);
	return d ?? 'none';
}

/** The answer already in this tab for `url`: a draft, null for none, undefined when not asked. */
export function knownPreview(url: string): PreviewDraft | null | undefined {
	return answers.get(url);
}

/**
 * The drafts a post keeps: those whose link stands alone on a line of `md` as sent (a link
 * removed in the moment before posting leaves its card behind), each link once, PREVIEWS_MAX.
 */
export function keptDrafts(
	md: string,
	drafts: readonly PreviewDraft[] | undefined
): PreviewDraft[] {
	if (!drafts?.length) return [];
	const links = previewLinks(md);
	return links
		.map((url) => drafts.find((d) => d.url === url))
		.filter((d): d is PreviewDraft => !!d)
		.slice(0, PREVIEWS_MAX);
}

/** The previews a new post is created with: texts only, the pictures come after. */
export function initialPreviews(drafts: readonly PreviewDraft[]): Record<string, string | null>[] {
	return drafts.map((d) =>
		storedPreview({
			url: d.url,
			site: d.site,
			title: d.title,
			description: d.description,
			image: null
		})
	);
}

/**
 * Once the post exists: uploads each draft's picture as the post's own attachment (one at a
 * time) and patches `previews` to name them. Never throws: a picture that can't be uploaded
 * leaves its card without one. Returns the previews as stored.
 */
export async function attachPreviewPictures(
	post: Thread | Reply,
	drafts: readonly PreviewDraft[]
): Promise<LinkPreview[]> {
	const out: LinkPreview[] = drafts.map((d) => ({
		url: d.url,
		site: d.site,
		title: d.title,
		description: d.description,
		image: null
	}));
	if (!drafts.some((d) => d.picture)) return out;
	for (const [i, d] of drafts.entries()) {
		if (!d.picture) continue;
		try {
			const { shortname } = await uploadMedia(post.ref as PostRef, d.picture);
			out[i].image = `${shortname}.${IMAGE_TYPES[d.picture.type]}`;
		} catch (e) {
			console.warn('montada: a link preview picture was not attached', e);
		}
	}
	if (!out.some((p) => p.image)) return out;
	try {
		await patch('content', post.ref.subpath, post.ref.shortname, {
			payload: { content_type: 'json', body: { previews: out.map(storedPreview) } }
		});
		invalidate(post.ref.subpath);
	} catch (e) {
		console.warn('montada: could not link the preview pictures', e);
		return out.map((p) => ({ ...p, image: null }));
	}
	return out;
}
