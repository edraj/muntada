// File attachments and voice notes (round 3, feature 7): the kinds a forum may allow, how a file
// is recognised (its extension AND its first bytes), what is sent to dmart for each, the forum's
// setting, and the token a post's text carries for an uploaded file.
//
// A file is a `media` attachment of its post, like a picture. Its text holds a Markdown link to
// the file's payload URL whose fragment marks it a file, `[Report.pdf](<payload URL>#file=<bytes>)`
// (`#voice=` for a voice note): the post view draws a card or a player for it (fileCards.ts), and
// anywhere else (excerpts, feeds, notifications, quotes) it reads as a link with the file's name.
//
// What dmart 1.8.2 serves is safe whatever was stored (verified: an HTML, SVG, XML or script file
// comes back `attachment` with nosniff and a sandboxing CSP, from /public and /managed alike), but
// attachment writes fire no plugin hook, so none of the limits below binds a direct API call: they
// are what the app itself lets through.

/** The kinds an admin allows, in the order the settings list them. */
export const FILE_KINDS = ['pdf', 'office', 'text', 'zip', 'audio'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** Who may attach files: every member, or trusted members and staff. */
export const FILE_WHO = ['members', 'trusted'] as const;
export type FileWho = (typeof FILE_WHO)[number];

/** At most this many files (voice notes included) in one post. */
export const FILES_PER_POST = 5;
/** A voice note stops recording after this many seconds. */
export const VOICE_MAX_SECONDS = 5 * 60;
/** The largest the forum may set when dmart's own limit is unknown (dmart refuses above 500). */
export const FILES_MAX_MB_CEILING = 500;

/** The forum's setting (`features.files`). Off until an admin turns it on. */
export interface FilesSettings {
	on: boolean;
	kinds: FileKind[];
	/** The largest file, in MB (at most dmart's MAX_UPLOAD_SIZE_MB). */
	max_mb: number;
	who: FileWho;
}

export const DEFAULT_FILES: Readonly<FilesSettings> = {
	on: false,
	kinds: [...FILE_KINDS],
	max_mb: 10,
	who: 'members'
};

/** The stored setting, made whole: anything missing or malformed reads as the default (off). */
export function filesSettings(raw: unknown): FilesSettings {
	const r =
		raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
	const kinds = Array.isArray(r.kinds)
		? FILE_KINDS.filter((k) => (r.kinds as unknown[]).includes(k))
		: [...DEFAULT_FILES.kinds];
	const mb = r.max_mb;
	return {
		on: r.on === true,
		kinds,
		max_mb:
			typeof mb === 'number' && Number.isInteger(mb) && mb >= 1 && mb <= FILES_MAX_MB_CEILING
				? mb
				: DEFAULT_FILES.max_mb,
		who: r.who === 'trusted' ? 'trusted' : 'members'
	};
}

/** Why a stored setting can't be saved (i18n keys of the `attachfiles` area). */
export function filesErrors(raw: unknown, uploadLimitMb: number | null): string[] {
	if (raw === undefined || raw === null) return [];
	const r = raw as Partial<FilesSettings>;
	const errs: string[] = [];
	const cap = uploadLimitMb ?? FILES_MAX_MB_CEILING;
	if (!Number.isInteger(r.max_mb) || (r.max_mb as number) < 1 || (r.max_mb as number) > cap)
		errs.push('attachfiles.err_max_mb');
	if (!Array.isArray(r.kinds) || r.kinds.some((k) => !FILE_KINDS.includes(k)))
		errs.push('attachfiles.err_kinds');
	else if (r.on === true && r.kinds.length === 0) errs.push('attachfiles.err_no_kinds');
	if (!FILE_WHO.includes(r.who as FileWho)) errs.push('attachfiles.err_who');
	return errs;
}

/** What a card shows for a file: its icon and its type's name. */
export type FileLook = 'pdf' | 'doc' | 'sheet' | 'slides' | 'text' | 'zip' | 'audio';

interface ExtRule {
	kind: FileKind;
	look: FileLook;
	/** The extension the stored file gets (an Ogg Opus `.opus` is stored as `.ogg`). */
	stored: string;
	/**
	 * The type sent with the upload. dmart stores a content type from it (and the extension) and
	 * serves the file by that: `audio/mpeg` makes it store `audio`, which it then serves as
	 * `audio/wav`, `audio/ogg`, `audio/mp4` or `audio/flac` by the extension (sent as their own
	 * types, the last three would be stored as plain `binary` and served as octet-stream, which
	 * some browsers won't play). A WebM is stored as `video` and served as `video/webm`, which an
	 * `<audio>` plays. Office and OpenDocument files go as octet-stream: dmart stores `binary` and
	 * serves them under their own type (or octet-stream), always as a download.
	 */
	send: string;
	/** Whether the file's first bytes are what the extension says. */
	sniff: (head: Uint8Array) => boolean;
}

const at = (head: Uint8Array, offset: number, bytes: number[]) =>
	bytes.every((b, i) => head[offset + i] === b);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

const isPdf = (h: Uint8Array) => at(h, 0, ascii('%PDF-'));
/** ZIP's local file header (or an empty archive's end record): .zip, OOXML and OpenDocument. */
const isZip = (h: Uint8Array) =>
	at(h, 0, [0x50, 0x4b, 0x03, 0x04]) || at(h, 0, [0x50, 0x4b, 0x05, 0x06]);
/** The compound file older Word, Excel and PowerPoint files are. */
const isCfb = (h: Uint8Array) => at(h, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
/** An ID3 tag, or an MPEG audio frame's sync bits. */
const isMp3 = (h: Uint8Array) =>
	at(h, 0, ascii('ID3')) || (h[0] === 0xff && (h[1] & 0xe0) === 0xe0 && (h[1] & 0x06) !== 0);
/** An ISO media file (M4A, MP4 audio): `ftyp` at byte 4. */
const isMp4 = (h: Uint8Array) => at(h, 4, ascii('ftyp'));
const isOgg = (h: Uint8Array) => at(h, 0, ascii('OggS'));
const isWav = (h: Uint8Array) => at(h, 0, ascii('RIFF')) && at(h, 8, ascii('WAVE'));
const isFlac = (h: Uint8Array) => at(h, 0, ascii('fLaC'));
/** EBML, which WebM (and Matroska) start with. */
const isWebm = (h: Uint8Array) => at(h, 0, [0x1a, 0x45, 0xdf, 0xa3]);

/**
 * Plain text: UTF-8 (with or without a BOM), no NUL byte, and not markup a browser would take
 * for a page (`<!doctype`, `<html`, `<svg`, `<?xml`, `<script`…), which a `.txt` never needs.
 */
export function isPlainText(head: Uint8Array): boolean {
	if (head.includes(0)) return false;
	let text: string;
	try {
		// a multi-byte character cut at the end of the sample is not an error
		text = new TextDecoder('utf-8', { fatal: true }).decode(trimPartial(head));
	} catch {
		return false;
	}
	const start = text
		.replace(/^\uFEFF/, '')
		.trimStart()
		.slice(0, 64)
		.toLowerCase();
	return !/^<(?:!doctype|html|head|body|svg|\?xml|script|iframe|object|embed|meta|style|link|!--)/.test(
		start
	);
}

/** The sample without a UTF-8 sequence cut off at its end. */
function trimPartial(b: Uint8Array): Uint8Array {
	let i = b.length - 1;
	let back = 0;
	while (i >= 0 && back < 4 && (b[i] & 0xc0) === 0x80) {
		i--;
		back++;
	}
	if (i < 0 || b[i] < 0xc0) return b; // ends on a whole character
	const need = b[i] >= 0xf0 ? 4 : b[i] >= 0xe0 ? 3 : 2;
	return back + 1 < need ? b.subarray(0, i) : b;
}

const OCTET = 'application/octet-stream';
const office = (ext: string, look: FileLook, sniff: (h: Uint8Array) => boolean): ExtRule => ({
	kind: 'office',
	look,
	stored: ext,
	send: OCTET,
	sniff
});
const audio = (stored: string, send: string, sniff: (h: Uint8Array) => boolean): ExtRule => ({
	kind: 'audio',
	look: 'audio',
	stored,
	send,
	sniff
});

/** Every extension the app accepts as a file, lower case. Anything else is refused. */
const RULES: Readonly<Record<string, ExtRule>> = {
	pdf: { kind: 'pdf', look: 'pdf', stored: 'pdf', send: 'application/pdf', sniff: isPdf },
	doc: office('doc', 'doc', isCfb),
	docx: office('docx', 'doc', isZip),
	odt: office('odt', 'doc', isZip),
	xls: office('xls', 'sheet', isCfb),
	xlsx: office('xlsx', 'sheet', isZip),
	ods: office('ods', 'sheet', isZip),
	ppt: office('ppt', 'slides', isCfb),
	pptx: office('pptx', 'slides', isZip),
	odp: office('odp', 'slides', isZip),
	txt: { kind: 'text', look: 'text', stored: 'txt', send: 'text/plain', sniff: isPlainText },
	zip: { kind: 'zip', look: 'zip', stored: 'zip', send: 'application/zip', sniff: isZip },
	mp3: audio('mp3', 'audio/mpeg', isMp3),
	m4a: audio('m4a', 'audio/mpeg', isMp4),
	ogg: audio('ogg', 'audio/mpeg', isOgg),
	oga: audio('ogg', 'audio/mpeg', isOgg),
	opus: audio('ogg', 'audio/mpeg', isOgg),
	wav: audio('wav', 'audio/mpeg', isWav),
	flac: audio('flac', 'audio/mpeg', isFlac),
	webm: audio('webm', 'audio/webm', isWebm)
};

/**
 * Extensions refused by name whatever the settings: documents a browser runs script from, and
 * programs. (They are not in RULES either; naming them gives a clearer message.)
 */
export const REFUSED_EXTS: readonly string[] = [
	'html',
	'htm',
	'xhtml',
	'shtml',
	'svg',
	'svgz',
	'xml',
	'xsl',
	'js',
	'mjs',
	'cjs',
	'exe',
	'msi',
	'bat',
	'cmd',
	'com',
	'scr',
	'ps1',
	'sh',
	'jar',
	'apk',
	'dll'
];

/** Bytes read from the start of a file to recognise it. */
export const SNIFF_BYTES = 4096;

/** The lower-case extension of a file name ('' when none). */
export function extOf(name: string): string {
	return /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toLowerCase() ?? '';
}

/** The extensions a stored file may have (what a token may point at). */
const STORED_EXTS = new Set(Object.values(RULES).map((r) => r.stored));
export function isStoredFileExt(ext: string): boolean {
	return STORED_EXTS.has(ext.toLowerCase());
}

/** The kind of a stored file's extension, or null. */
export function kindOfStored(ext: string): FileKind | null {
	const e = ext.toLowerCase();
	return isStoredFileExt(e) ? (RULES[e]?.kind ?? null) : null;
}

/** How a stored file looks on its card (icon and type name), by its extension. */
export function lookOf(ext: string): FileLook {
	return RULES[ext.toLowerCase()]?.look ?? 'doc';
}

/** Whether a stored file plays in an `<audio>` (an audio kind). */
export function isAudioExt(ext: string): boolean {
	return kindOfStored(ext) === 'audio';
}

/** The `accept` of a file picker for `kinds`: their extensions. */
export function acceptFor(kinds: readonly FileKind[]): string {
	return Object.entries(RULES)
		.filter(([, r]) => kinds.includes(r.kind))
		.map(([ext]) => `.${ext}`)
		.join(',');
}

/** The extensions of `kinds`, for a hint ("PDF, DOCX, …"). */
export function extsFor(kinds: readonly FileKind[]): string[] {
	return Object.entries(RULES)
		.filter(([, r]) => kinds.includes(r.kind))
		.map(([ext]) => ext);
}

export type FileRefusal = 'off' | 'kind' | 'refused' | 'mismatch' | 'too_large' | 'empty';

/**
 * Why a file can't be attached under `s`, or null when it can, decided on its name, size and
 * first bytes (`head`, up to SNIFF_BYTES): its extension must belong to an allowed kind and its
 * bytes must be that kind's.
 */
export function fileRefusal(
	f: { name: string; size: number },
	head: Uint8Array,
	s: FilesSettings
): FileRefusal | null {
	if (!s.on) return 'off';
	const ext = extOf(f.name);
	if (REFUSED_EXTS.includes(ext)) return 'refused';
	const rule = RULES[ext];
	if (!rule || !s.kinds.includes(rule.kind)) return 'kind';
	if (f.size <= 0) return 'empty';
	if (f.size > s.max_mb * 1024 * 1024) return 'too_large';
	if (!rule.sniff(head)) return 'mismatch';
	return null;
}

/** What is sent to dmart for an accepted file: the stored name (never the local one) and type. */
export function uploadForm(name: string): { ext: string; file: string; type: string } | null {
	const rule = RULES[extOf(name)];
	return rule ? { ext: rule.stored, file: `file.${rule.stored}`, type: rule.send } : null;
}

/* ------------------------------------------------------------------ tokens */

/** The fragment that makes a payload link a file: `#file=<bytes>` or `#voice=<bytes>`. */
const MARK = /^#(file|voice)=(\d{1,12})$/;

/** The size and whether it is a voice note, from a link's fragment; null when it is no file's. */
export function fileMark(hash: string): { size: number; voice: boolean } | null {
	const m = MARK.exec(hash);
	return m ? { size: Number(m[2]), voice: m[1] === 'voice' } : null;
}

/**
 * A file's name as a token's text: one line of at most 80 characters, every character Markdown
 * or the post renderer could read as markup escaped, so the link shows the name as it is.
 */
export function tokenName(name: string, fallback = 'file'): string {
	const line = name.replace(/\s+/g, ' ').trim().slice(0, 80) || fallback;
	return line.replace(/[\\`*_[\]()<>|~$!]/g, '\\$&');
}

/** A token's text as it reads (tokenName's escapes taken out). */
export function plainName(text: string): string {
	return text.replace(/\\(.)/g, '$1');
}

/** The token for an uploaded file at `url` (its payload URL). */
export function fileToken(name: string, url: string, size: number, voice = false): string {
	return `[${tokenName(name)}](${url}#${voice ? 'voice' : 'file'}=${Math.max(0, Math.round(size))})`;
}

/**
 * A queued file's placeholder until the post exists: `[name](pending-file:<id>)` (a picture's is
 * `![alt](pending:<id>)`; ids are shared, one per queued file).
 */
export function filePlaceholder(id: string, name: string): string {
	return `[${tokenName(name)}](pending-file:${id})`;
}

/** A file's placeholder. */
export const FILE_PLACEHOLDER = /\[((?:\\.|[^\\\]])*)\]\(pending-file:([A-Za-z0-9_-]+)\)/g;

/**
 * How many files `md` holds: its file links (to a payload, marked as a file) and the queued
 * files' placeholders.
 */
export function countFiles(md: string): number {
	const tokens = [...md.matchAll(/\]\([^()\s]*\/payload\/media\/[^()\s#]+#(?:file|voice)=\d+\)/g)];
	const pending = [...md.matchAll(FILE_PLACEHOLDER)];
	return tokens.length + pending.length;
}

/** A size in the reader's language: "820 bytes", "12.3 KB", "4.1 MB". */
export function formatSize(bytes: number, locale: string): string {
	const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
	let v = Math.max(0, bytes);
	let u = 0;
	while (v >= 1024 && u < units.length - 1) {
		v /= 1024;
		u++;
	}
	try {
		return new Intl.NumberFormat(locale, {
			style: 'unit',
			unit: units[u],
			unitDisplay: u === 0 ? 'long' : 'short',
			maximumFractionDigits: u === 0 || v >= 100 ? 0 : 1
		}).format(v);
	} catch {
		return `${v.toFixed(u === 0 ? 0 : 1)} ${['B', 'KB', 'MB', 'GB'][u]}`;
	}
}

/** The name a downloaded file is saved under: the card's name, with the stored extension. */
export function downloadName(name: string, ext: string): string {
	const clean = name.replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').trim() || 'file';
	return extOf(clean) === ext.toLowerCase() ? clean : `${clean}.${ext.toLowerCase()}`;
}

/* ------------------------------------------------------------------ voice notes */

/** The recording types tried, best first, and the extension each is stored with. */
export const VOICE_TYPES: readonly { type: string; ext: string }[] = [
	{ type: 'audio/webm;codecs=opus', ext: 'webm' },
	{ type: 'audio/ogg;codecs=opus', ext: 'ogg' },
	{ type: 'audio/webm', ext: 'webm' },
	{ type: 'audio/mp4', ext: 'm4a' }
];

/** The extension for a recorder's actual type (what MediaRecorder reports it made). */
export function voiceExt(type: string): string | null {
	const t = type.toLowerCase();
	if (t.startsWith('audio/webm') || t.startsWith('video/webm')) return 'webm';
	if (t.startsWith('audio/ogg')) return 'ogg';
	if (t.startsWith('audio/mp4') || t.startsWith('video/mp4') || t.startsWith('audio/aac'))
		return 'm4a';
	return null;
}

/** A duration as m:ss. */
export function clock(seconds: number): string {
	const s = Math.max(0, Math.floor(seconds));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
