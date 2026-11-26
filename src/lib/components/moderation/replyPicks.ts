// The thread page's reply checkboxes (bulk moderation, round 3): the order the page shows them in
// and the words that name each one. Light, and free of dmart code: every post's footer uses it.
import type { Reply } from '$lib/model/types';

/**
 * The keys of the reply checkboxes (BulkCheck, group "replies") on the page, in document order:
 * the order a shift-click's range and a bulk delete follow. A reply drawn twice (the accepted
 * answer's copy under the question) counts once, where it shows first.
 */
export function replyOrder(): string[] {
	if (typeof document === 'undefined') return [];
	const keys = [...document.querySelectorAll<HTMLElement>('[data-bulk-pick="replies"]')].map(
		(el) => el.dataset.key ?? ''
	);
	return [...new Set(keys.filter(Boolean))];
}

const EXCERPT = 60;

/**
 * A reply's opening words, to tell its checkbox from another of the same author's: its text with
 * the markdown marks dropped, cut at EXCERPT characters ('' for a deleted reply).
 */
export function replyExcerpt(r: Pick<Reply, 'body'>): string {
	if (r.body.deleted) return '';
	const text = (r.body.body ?? '')
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/[#>*_`~|]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return text.length > EXCERPT ? `${text.slice(0, EXCERPT - 1)}…` : text;
}
