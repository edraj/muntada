/*
 * The tag rule: what a tag may be. Tags go into a dmart search string (`@payload.body.tags:<tag>`)
 * and into a URL path, so a tag is only letters, marks, digits, `_` and `-`, never one dmart reads
 * as a value (`null`, `true`, `false`).
 */

/** One character a tag may hold. */
export const TAG_CHARS = /[\p{L}\p{M}\p{N}_-]/u;

/** Words dmart reads as values in a search (`null` means "field missing"). */
export const RESERVED_TAGS: readonly string[] = ['null', 'true', 'false'];

export const MAX_TAG_LENGTH = 32;
export const MAX_TAGS = 5;

export function isSafeTag(t: string): boolean {
	if (!t || [...t].length > MAX_TAG_LENGTH) return false;
	if (![...t].every((c) => TAG_CHARS.test(c))) return false;
	if (/^[-_]|[-_]$/.test(t)) return false;
	return !RESERVED_TAGS.includes(t.toLowerCase());
}

/** A tag as the rule wants it from what was typed ('' when nothing usable is left). */
export function cleanTag(raw: string): string {
	const kept = [...raw.trim().replace(/\s+/g, '-').toLocaleLowerCase()]
		.filter((c) => TAG_CHARS.test(c))
		.slice(0, MAX_TAG_LENGTH)
		.join('')
		.replace(/^[-_]+|[-_]+$/g, '');
	return kept && !RESERVED_TAGS.includes(kept) ? kept : '';
}

/** The path of a tag's page, or null for a tag the rule does not allow (an old one like `c++`). */
export function tagPath(t: string): `/tag/${string}` | null {
	return isSafeTag(t) ? `/tag/${encodeURIComponent(t)}` : null;
}
