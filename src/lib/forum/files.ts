// File attachments and voice notes (model/files.ts): whether the reader may attach, the checks
// before a file is queued, its upload as a `media` attachment of its post, its download under its
// own name, and whether "Update forum" brought the setting yet.
import { fetchPayload, getEntry, payloadUrl, upload } from '$lib/dmart/client';
import { getConfig } from '$lib/config';
import {
	FILES_PER_POST,
	SNIFF_BYTES,
	countFiles,
	downloadName,
	fileRefusal,
	filesSettings,
	uploadForm,
	VOICE_TYPES,
	type FileRefusal,
	type FilesSettings
} from '$lib/model/files';
import { ATTACHMENTS_READY, attachmentSubpath, SUB } from '$lib/model/paths';
import type { PostRef } from '$lib/model/types';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { forum } from '$lib/state/forum.svelte';
import { session } from '$lib/state/session.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

/** The forum's file setting as stored (off when it never was). */
export function forumFiles(): FilesSettings {
	return filesSettings(forum.settings?.features.files);
}

/**
 * Whether the signed-in member may attach files: files are on, and either every member may or
 * the member is trusted (`<space>_trusted`) or staff. Never a suspended account.
 */
export function mayAttachFiles(s: FilesSettings = forumFiles()): boolean {
	if (!s.on || !session.isMember || session.suspended) return false;
	if (s.who === 'members' || session.isModerator) return true;
	return (session.user?.roles ?? []).includes(`${getConfig().space}_trusted`);
}

/** Whether this browser can record a voice note (MediaRecorder and a microphone API). */
export function voiceSupported(): boolean {
	return (
		typeof MediaRecorder !== 'undefined' &&
		typeof navigator !== 'undefined' &&
		typeof navigator.mediaDevices?.getUserMedia === 'function' &&
		VOICE_TYPES.some((v) => safeSupported(v.type))
	);
}

function safeSupported(type: string): boolean {
	try {
		return MediaRecorder.isTypeSupported(type);
	} catch {
		return false;
	}
}

/** The recording type to ask MediaRecorder for, or undefined for its own default. */
export function voiceRecordingType(): string | undefined {
	return VOICE_TYPES.find((v) => safeSupported(v.type))?.type;
}

/** Voice notes the composer recorded (their tokens say so, so the post shows a player). */
const voiceNotes = new WeakSet<File>();
export function markVoice(file: File): File {
	voiceNotes.add(file);
	return file;
}
export function isVoice(file: File): boolean {
	return voiceNotes.has(file);
}

/**
 * Why `file` can't be attached, or null when it can: an allowed kind by its extension and by its
 * first bytes, within the size limit. (Five per post is the composer's to count: roomFor.)
 */
export async function checkFile(
	file: File,
	s: FilesSettings = forumFiles()
): Promise<FileRefusal | null> {
	let head: Uint8Array;
	try {
		head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
	} catch {
		head = new Uint8Array();
	}
	return fileRefusal(file, head, s);
}

/** How many more files a post whose text is `md` can take (FILES_PER_POST in all). */
export function roomFor(md: string): number {
	return Math.max(0, FILES_PER_POST - countFiles(md));
}

/**
 * Uploads `file` as a `media` attachment of `post` ("auto" shortname) and returns the URL its
 * token links to: the payload URL with the file's mark (`#file=<bytes>`, `#voice=` for a voice
 * note). The local name is not sent: dmart stores `<shortname>.<ext>`; the name lives in the
 * token's text. Throws when the extension is not a file's or dmart refuses.
 */
export async function uploadFile(post: PostRef, file: File): Promise<string> {
	const form = uploadForm(file.name);
	if (!form) throw new Error(`${file.name} is not an attachable file`);
	const named = new File([file], form.file, { type: form.type });
	const sub = attachmentSubpath(post);
	const rec = await upload('media', sub, 'auto', named, { is_active: true });
	const shortname = rec?.shortname;
	if (!shortname || shortname === 'auto') throw new Error('dmart did not return the attachment');
	const mark = isVoice(file) ? 'voice' : 'file';
	return `${payloadUrl('media', sub, shortname, form.ext)}#${mark}=${file.size}`;
}

/**
 * Saves the file at `url` under `name` (with its stored extension): fetched and handed to the
 * browser as a download, so it keeps its name (dmart's own download names it by its shortname).
 * When the fetch fails, the browser is sent to dmart's download (`?download=1`) instead.
 */
export async function downloadFile(url: string, name: string, ext: string): Promise<void> {
	const save = downloadName(name, ext);
	let blob: Blob;
	try {
		blob = await fetchPayload(url);
	} catch (e) {
		console.warn('montada: the download failed, asking dmart for it instead', e);
		const a = document.createElement('a');
		a.href = `${url}${url.includes('?') ? '&' : '?'}download=1`;
		a.rel = 'noopener';
		a.click();
		return;
	}
	const href = URL.createObjectURL(blob);
	try {
		const a = document.createElement('a');
		a.href = href;
		a.download = save;
		a.rel = 'noopener';
		document.body.append(a);
		a.click();
		a.remove();
	} finally {
		setTimeout(() => URL.revokeObjectURL(href), 60_000);
	}
}

/* ------------------------------------------------------------------ readiness */

/** Whether "Update forum" brought file attachments: one read of the marker its step writes. */
export async function probeFiles(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, ATTACHMENTS_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeFiles through the shared cache (tagged with /settings, where the marker is written). */
export function cachedFilesState(): Cached<MemberTagsState> {
	return cached('files:state', [SUB.settings], probeFiles);
}
