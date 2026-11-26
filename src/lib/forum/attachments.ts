import { payloadUrl } from '$lib/dmart/client';
import type { ResponseEntry } from '$lib/dmart/client';

type AttachmentRecord = {
	shortname?: string;
	attributes?: {
		updated_at?: string;
		payload?: { body?: unknown; checksum?: string };
	};
};

/**
 * The stored file of a media attachment on a retrieved entry (fetched with attachments),
 * as "<shortname>.<ext>?v=<version>" — the version busts browser caches when it is replaced.
 * dmart stores an uploaded attachment's payload.body as "<shortname>.<ext>".
 */
export function mediaFile(entry: ResponseEntry, shortname: string): string | null {
	const media = (entry.attachments as Record<string, unknown> | undefined)?.media;
	if (!Array.isArray(media)) return null;
	const att = (media as AttachmentRecord[]).find((m) => m?.shortname === shortname);
	const body = att?.attributes?.payload?.body;
	if (typeof body !== 'string' || !/^[^/?#]+\.[A-Za-z0-9]+$/.test(body)) return null;
	const v = att?.attributes?.payload?.checksum ?? att?.attributes?.updated_at;
	return v ? `${body}?v=${encodeURIComponent(String(v).slice(0, 16))}` : body;
}

/** URL of a file from mediaFile(), attached to the entry at `parentSubpath`/`parentShortname`. */
export function mediaFileUrl(
	parentSubpath: string,
	parentShortname: string,
	file: string
): string | null {
	const [name, version] = file.split('?');
	const dot = name.lastIndexOf('.');
	if (dot <= 0) return null;
	const sub = `${parentSubpath.replace(/\/+$/, '')}/${parentShortname}`;
	const url = payloadUrl('media', sub, name.slice(0, dot), name.slice(dot + 1));
	return version ? `${url}?${version}` : url;
}
