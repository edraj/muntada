/**
 * File cards (round 3, feature 7): a link in a post to one of the forum's own file attachments,
 * marked as a file by its fragment (model/files.ts: `[Report.pdf](<payload URL>#file=<bytes>)`),
 * becomes a placeholder the post view mounts a card or a player in (FileCard, by PostBody). The
 * placeholder holds a plain link to the file, which is what shows where no card is mounted (the
 * Rules and About pages, a bio).
 *
 * The placeholders are made by the post renderer (markdown.ts) after sanitizing, with DOM calls,
 * and their marker attributes are forbidden to authors there, so an author's own HTML can't make
 * one. A card is made only for a dmart media payload URL of this forum (`isForumMedia`) whose
 * file has a stored file extension (never from the name the author wrote); its icon and type
 * come from that extension.
 */
import { fileMark, isAudioExt, isStoredFileExt } from './model/files';
import { isShortname } from './model/paths';

/** The marker attributes of a placeholder (markdown.ts forbids them in an author's HTML). */
export const FILE_CARD_ATTRS = [
	'data-file-card',
	'data-file-ext',
	'data-file-size',
	'data-file-voice',
	'data-file-name'
] as const;

/** What a placeholder stands for (read back by PostBody to mount the card). */
export interface FileCardData {
	/** The file's payload URL (in the viewer's scope, no fragment). */
	url: string;
	ext: string;
	size: number;
	voice: boolean;
	/** The name the author's link shows. */
	name: string;
}

/**
 * The file a link stands for, or null: its fragment marks a file, and its address without the
 * fragment is one of the forum's media payload URLs ending in `<shortname>.<ext>` with a stored
 * file extension.
 */
export function linkedFile(
	a: Element,
	isForumMedia: (url: string) => boolean
): FileCardData | null {
	const href = a.getAttribute('href');
	if (!href) return null;
	const hashAt = href.indexOf('#');
	if (hashAt < 0) return null;
	const mark = fileMark(href.slice(hashAt));
	if (!mark) return null;
	const url = href.slice(0, hashAt);
	if (url.includes('?') || !isForumMedia(url)) return null;
	const file = /\/([^/]+)\.([A-Za-z0-9]{1,8})$/.exec(url);
	if (!file || !isShortname(decode(file[1])) || !isStoredFileExt(file[2])) return null;
	const name = (a.textContent ?? '').replace(/\s+/g, ' ').trim() || `${file[1]}.${file[2]}`;
	return {
		url,
		ext: file[2].toLowerCase(),
		size: mark.size,
		voice: mark.voice && isAudioExt(file[2]),
		name
	};
}

function decode(s: string): string {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

/** The data of a placeholder made by fileCards, or null when the element is none. */
export function placeholderData(el: Element): FileCardData | null {
	const url = el.getAttribute('data-file-card');
	const ext = el.getAttribute('data-file-ext');
	const size = Number(el.getAttribute('data-file-size'));
	if (!url || !ext || !isStoredFileExt(ext) || !Number.isFinite(size)) return null;
	return {
		url,
		ext,
		size,
		voice: el.hasAttribute('data-file-voice'),
		name: el.getAttribute('data-file-name') ?? ''
	};
}

/** A placeholder for `f` (DOM calls only: nothing of the author's markup in it). */
function placeholder(doc: Document, f: FileCardData): HTMLElement {
	const box = doc.createElement('span');
	box.setAttribute('data-file-card', f.url);
	box.setAttribute('data-file-ext', f.ext);
	box.setAttribute('data-file-size', String(f.size));
	if (f.voice) box.setAttribute('data-file-voice', '');
	box.setAttribute('data-file-name', f.name);
	box.setAttribute('data-no-translate', '');
	const link = doc.createElement('a');
	// where no card is mounted: a download (an audio file, a page of its own player)
	link.setAttribute('href', isAudioExt(f.ext) ? f.url : `${f.url}?download=1`);
	link.setAttribute('rel', 'nofollow noopener noreferrer');
	link.setAttribute('target', '_blank');
	link.setAttribute('dir', 'auto');
	link.textContent = f.name;
	box.append(link);
	return box;
}

/** The next sibling of `n` that is not whitespace-only text. */
function nextFilled(n: Node): Node | null {
	let s = n.nextSibling;
	while (s && s.nodeType === 3 && !(s.textContent ?? '').trim()) s = s.nextSibling;
	return s;
}

/**
 * Replaces every link of the sanitized tree that stands for one of the forum's files with its
 * placeholder. Runs after DOMPurify and the URL hook (so the links already point where the
 * viewer loads them from). A card is a block of its own: the line break after its line (files
 * listed one per line) goes, or it would leave an empty line between two cards.
 */
export function fileCards(root: HTMLElement, isForumMedia: (url: string) => boolean): void {
	for (const a of Array.from(root.querySelectorAll('a[href]'))) {
		const f = linkedFile(a, isForumMedia);
		if (!f) continue;
		const box = placeholder(root.ownerDocument, f);
		a.replaceWith(box);
		const after = nextFilled(box);
		if (after?.nodeName === 'BR') after.parentNode?.removeChild(after);
	}
}
