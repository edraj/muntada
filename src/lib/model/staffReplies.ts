// Saved replies for staff (round 3, feature 10): a library of answers the forum's staff share,
// each a title and a markdown text, kept in /staff_replies/<auto> (schema `staff_reply`). Anyone
// who may moderate somewhere (built-in moderators and admins, custom roles with Moderate) reads,
// adds, edits and deletes every entry; nobody else reads one (permissions.ts mod_replies,
// customRoles.ts `replies`). Pure: the reads and writes are in forum/staffReplies.ts.
const DRAFT = 'http://json-schema.org/draft-07/schema#';

export const STAFF_REPLY_TITLE_MAX = 120;
export const STAFF_REPLY_BODY_MAX = 5000;
/** The library is read in one query: at most this many entries, the newest. */
export const STAFF_REPLIES_MAX = 500;

/** One saved reply: its title (what the list shows and search finds) and its markdown text. */
export const staffReplySchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		title: { type: 'string', minLength: 1, maxLength: STAFF_REPLY_TITLE_MAX },
		body: { type: 'string', minLength: 1, maxLength: STAFF_REPLY_BODY_MAX }
	},
	required: ['title', 'body'],
	additionalProperties: false
};

/** The placeholders a saved reply may hold, filled in where it is inserted. */
export const PLACEHOLDERS = ['author', 'thread'] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

/**
 * What the placeholders stand for where a reply is inserted: `author`, the person written to (a
 * thread's or post's author, the member warned); `thread`, the thread's title. Null or empty:
 * nothing to fill in, and the placeholder stays as written, for staff to see and edit.
 */
export type PlaceholderValues = Partial<Record<Placeholder, string | null>>;

/** `text` with `{author}` and `{thread}` filled in from `values` (pure; other braces untouched). */
export function fillPlaceholders(text: string, values: PlaceholderValues): string {
	return text.replace(/\{(author|thread)\}/g, (whole, key: Placeholder) => {
		const v = values[key];
		return v && v.trim() ? v : whole;
	});
}

/**
 * The text as search compares it: lower case, Arabic diacritics and tatweel dropped, the alef
 * forms, alef maqsura and taa marbuta folded, so `احمد` finds `أَحمد`.
 */
export function foldForSearch(s: string): string {
	return s
		.toLowerCase()
		.normalize('NFC')
		.replace(/[ً-ٰٟـ]/g, '')
		.replace(/[أإآٱ]/g, 'ا')
		.replace(/ى/g, 'ي')
		.replace(/ة/g, 'ه');
}

/**
 * The entries matching `q`: every word of it in the title or the text. Those with every word in
 * the title come first; each group keeps the order given. An empty query keeps them all.
 */
export function matchStaffReplies<T extends { title: string; body: string }>(
	entries: readonly T[],
	q: string
): T[] {
	const words = foldForSearch(q).split(/\s+/).filter(Boolean);
	if (!words.length) return [...entries];
	const inTitle: T[] = [];
	const inText: T[] = [];
	for (const e of entries) {
		const title = foldForSearch(e.title);
		const all = `${title}\n${foldForSearch(e.body)}`;
		if (words.every((w) => title.includes(w))) inTitle.push(e);
		else if (words.every((w) => all.includes(w))) inText.push(e);
	}
	return [...inTitle, ...inText];
}

/** Entries by title, in the reader's language's order (pure). */
export function sortStaffReplies<T extends { title: string }>(
	entries: readonly T[],
	locale: string
): T[] {
	const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
	return [...entries].sort((a, b) => collator.compare(a.title, b.title));
}

/**
 * `text` put in place of `value`'s selection (start..end), cut so the result stays within `max`
 * characters (a reason field's limit: `maxlength` stops typing, not a script). Returns the new
 * value and where the caret goes (right after what was inserted).
 */
export function insertAt(
	value: string,
	start: number,
	end: number,
	text: string,
	max = Infinity
): { value: string; caret: number } {
	const from = Math.max(0, Math.min(start, value.length));
	const to = Math.max(from, Math.min(end, value.length));
	const room = Math.max(0, max - (value.length - (to - from)));
	const put = text.length > room ? text.slice(0, room) : text;
	return { value: value.slice(0, from) + put + value.slice(to), caret: from + put.length };
}

export type StaffReplyProblem = 'title_empty' | 'body_empty' | 'title_long' | 'body_long';

/** What is wrong with a title and text before they are saved, or null (both trimmed first). */
export function checkStaffReply(title: string, body: string): StaffReplyProblem | null {
	const t = title.trim();
	const b = body.trim();
	if (!t) return 'title_empty';
	if (t.length > STAFF_REPLY_TITLE_MAX) return 'title_long';
	if (!b) return 'body_empty';
	if (b.length > STAFF_REPLY_BODY_MAX) return 'body_long';
	return null;
}
