/*
 * A post's own words as one line of plain text, for Halqa's previews (a conversation row's last
 * reply, the chat's pinned strip). Its own module: the thread view reads it without the list's
 * row logic (and so without pulling Default's row module out of the list pages' chunk).
 */
import { excerpt } from '$lib/markdown';

/** How long a preview line may be: one line of the row, cut by CSS anyway. */
export const PREVIEW_MAX = 140;

/** A post's own words: the lines it quotes are left out, unless it is only a quote. */
export function ownWords(md: string, max = PREVIEW_MAX): string {
	const own = (md ?? '')
		.split('\n')
		.filter((l) => !/^\s*>/.test(l))
		.join('\n');
	return excerpt(own.trim() ? own : md, max);
}
