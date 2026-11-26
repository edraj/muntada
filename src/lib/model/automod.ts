/*
 * Auto-moderation (round 3, feature 11): the rules an admin sets in Settings, stored at
 * /automod/rules (only staff and the plugins read them; members never do). The montada_automod
 * dmart plugin applies them to every post (plugins/montada/lib/automod.mjs, which also matches
 * the words): a blocked word removes a new post and undoes an edit, a held word or a newcomer's
 * link sends a new post to the approval queue.
 */

export const AUTOMOD_SHORTNAME = 'rules';
export const AUTOMOD_SCHEMA = 'automod';
/** Lines a word list keeps at most, and characters a line (automod.mjs MAX_WORDS). */
export const AUTOMOD_MAX_WORDS = 1000;
export const AUTOMOD_MAX_WORD_LENGTH = 100;
/** The bounds of "links from members with fewer than N posts" (automod.mjs LINKS_MIN/MAX). */
export const LINKS_MIN_POSTS = 1;
export const LINKS_MAX_POSTS = 50;
export const LINKS_DEFAULT_POSTS = 5;

export interface AutomodRules {
	/** A post with one of these words is refused (one per line; a trailing `*` for prefixes). */
	blocked: string[];
	/** A new post with one of these waits in the approval queue. */
	held: string[];
	/** Posts a member needs before its links aren't held (null: off). */
	links_min_posts: number | null;
}

/** Why the queue holds a post the plugin moved there (`held` in its body). */
export type HeldReason = 'words' | 'links';

export const isHeldReason = (v: unknown): v is HeldReason => v === 'words' || v === 'links';

export function blankAutomod(): AutomodRules {
	return { blocked: [], held: [], links_min_posts: null };
}

/** A textarea's lines as a word list: trimmed, blank lines and repeats dropped. */
export function wordLines(text: string): string[] {
	const out: string[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (line && !out.includes(line)) out.push(line);
	}
	return out;
}

const lines = (v: unknown): string[] =>
	Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [];

/** A stored rules body as read (anything missing or malformed: off). */
export function normalizeAutomod(raw: unknown): AutomodRules {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const n = r.links_min_posts;
	return {
		blocked: lines(r.blocked),
		held: lines(r.held),
		links_min_posts:
			typeof n === 'number' && Number.isInteger(n) && n >= LINKS_MIN_POSTS && n <= LINKS_MAX_POSTS
				? n
				: null
	};
}

/** Whether any rule is on (the client then reads a new post back: posting.ts). */
export function hasAutomodRules(r: AutomodRules): boolean {
	return r.blocked.length > 0 || r.held.length > 0 || r.links_min_posts !== null;
}

/** What the admin's form would store refuses (i18n keys); [] when it may be saved. */
export function automodErrors(r: AutomodRules): string[] {
	const errs: string[] = [];
	if (r.blocked.length > AUTOMOD_MAX_WORDS || r.held.length > AUTOMOD_MAX_WORDS)
		errs.push('automod.error_too_many');
	if ([...r.blocked, ...r.held].some((l) => l.length > AUTOMOD_MAX_WORD_LENGTH))
		errs.push('automod.error_too_long');
	const n = r.links_min_posts;
	if (n !== null && (!Number.isInteger(n) || n < LINKS_MIN_POSTS || n > LINKS_MAX_POSTS))
		errs.push('automod.error_links');
	return errs;
}
