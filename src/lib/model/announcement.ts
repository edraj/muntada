/*
 * The announcement bar (settings `announcement`): one short line of inline markdown an admin shows
 * above every page, in a tone, to everyone, visitors only or members only, until an optional end
 * date-time, switched on or off. Pure rules here: what a stored value reads as, who sees it when,
 * and the key a reader's dismissal is remembered by.
 */

export type AnnouncementTone = 'info' | 'warning' | 'success';
export type AnnouncementAudience = 'everyone' | 'visitors' | 'members';

export interface Announcement {
	on: boolean;
	/** Inline markdown (bold, italic, links), at most ANNOUNCEMENT_MAX characters. */
	text: string;
	tone: AnnouncementTone;
	audience: AnnouncementAudience;
	/** When it stops showing, epoch ms; null: until it is switched off. */
	ends_at: number | null;
}

/** The longest announcement (the settings schema's maxLength). */
export const ANNOUNCEMENT_MAX = 280;
export const ANNOUNCEMENT_TONES: readonly AnnouncementTone[] = ['info', 'warning', 'success'];
export const ANNOUNCEMENT_AUDIENCES: readonly AnnouncementAudience[] = [
	'everyone',
	'visitors',
	'members'
];

/** A new, empty announcement (off). */
export function blankAnnouncement(): Announcement {
	return { on: false, text: '', tone: 'info', audience: 'everyone', ends_at: null };
}

const isTone = (v: unknown): v is AnnouncementTone =>
	typeof v === 'string' && (ANNOUNCEMENT_TONES as readonly string[]).includes(v);
const isAudience = (v: unknown): v is AnnouncementAudience =>
	typeof v === 'string' && (ANNOUNCEMENT_AUDIENCES as readonly string[]).includes(v);

/**
 * A stored announcement with every key the app reads, or null when there is none or it is not an
 * object. dmart leaves stored nulls and empty strings out of what it returns: a missing `ends_at`
 * is none, a missing text is ''. An unknown tone or audience reads as the default.
 */
export function normalizeAnnouncement(raw: unknown): Announcement | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const a = raw as Record<string, unknown>;
	const ends = a.ends_at;
	return {
		on: a.on === true,
		// past the limit (a hand-edited body) it is cut, so every later settings save still passes
		text: typeof a.text === 'string' ? a.text.slice(0, ANNOUNCEMENT_MAX) : '',
		tone: isTone(a.tone) ? a.tone : 'info',
		audience: isAudience(a.audience) ? a.audience : 'everyone',
		ends_at: typeof ends === 'number' && Number.isFinite(ends) ? Math.trunc(ends) : null
	};
}

/** The i18n keys (announcement area) of what makes an announcement unsavable; none when fine. */
export function announcementErrors(a: Announcement | null): string[] {
	if (!a) return [];
	const errs: string[] = [];
	if (a.text.length > ANNOUNCEMENT_MAX) errs.push('announcement.err_too_long');
	if (a.on && !a.text.trim()) errs.push('announcement.err_empty');
	if (!isTone(a.tone) || !isAudience(a.audience)) errs.push('announcement.err_invalid');
	if (a.ends_at !== null && !(Number.isSafeInteger(a.ends_at) && a.ends_at > 0))
		errs.push('announcement.err_invalid');
	return errs;
}

/**
 * Whether the reader sees the announcement now: it is on, has text, is for them (members: a
 * signed-in member; visitors: nobody signed in) and has not ended.
 */
export function announcementShown(
	a: Announcement | null | undefined,
	o: { signedIn: boolean; member: boolean; now?: number }
): a is Announcement {
	if (!a?.on || !a.text.trim()) return false;
	if (a.audience === 'members' && !o.member) return false;
	if (a.audience === 'visitors' && o.signedIn) return false;
	return a.ends_at === null || (o.now ?? Date.now()) < a.ends_at;
}

/**
 * The key a reader's dismissal is kept under: a hash of the text (FNV-1a, 32 bits, hex), so an
 * edited text shows again to everyone who dismissed the old one.
 */
export function announcementKey(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(16).padStart(8, '0');
}

const LINK = /!?\[([^\]]*)\]\([^)]*\)/g;
const AUTOLINK = /<((?:https?|mailto):[^>\s]+)>/g;
const CODE = /`([^`]+)`/g;
const STARS = /(\*{1,3})(?=\S)(.+?)(?<=\S)\1/g;
const UNDERSCORES = /(^|[^\p{L}\p{N}_])(_{1,3})(?=\S)(.+?)(?<=\S)\2(?![\p{L}\p{N}_])/gu;
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|~<>])/g;

/**
 * The announcement's text without its inline markdown (link targets, bold and italic marks), as
 * the bar shows it while the renderer loads: the same words in the same place, so the bar never
 * draws empty and then grows.
 */
export function announcementPlain(md: string): string {
	let s = md
		.replace(/\s*\r?\n\s*/g, ' ')
		.replace(LINK, '$1')
		.replace(AUTOLINK, '$1')
		.replace(CODE, '$1');
	for (let before = ''; before !== s;) {
		before = s;
		s = s.replace(STARS, '$2').replace(UNDERSCORES, '$1$3');
	}
	return s.replace(ESCAPED, '$1').trim();
}
