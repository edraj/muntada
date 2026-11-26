// A post's Markdown as one line of plain text for a notification, as the client's excerpt()
// (src/lib/markdown.ts) gives it after rendering: no Markdown marks, images left out, spoilers
// masked, whitespace collapsed, at most `max` characters. The plugin has no DOM, so this is an
// approximation of the rendered text; it never carries a spoiler's words.

/** What a spoiler shows in an excerpt (spoilers.ts SPOILER_MASK). */
export const SPOILER_MASK = '░░░░';

/** @param {unknown} md @param {number} [max] */
export function excerpt(md, max = 140) {
	let s = typeof md === 'string' ? md : '';
	s = s
		// spoilers first: their words must never reach an inbox
		.replace(/\|\|(?=\S)([\s\S]*?\S)\|\|/g, SPOILER_MASK)
		// fences and their info strings (the code itself stays, as it renders)
		.replace(/^ {0,3}(`{3,}|~{3,}).*$/gm, '')
		// images: an <img> has no text
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
		// links: their text
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
		// raw HTML tags (the sanitized render keeps only their text)
		.replace(/<\/?[A-Za-z][^>]*>/g, '')
		// block marks at line starts: headings, quotes, list bullets and numbers, rules
		.replace(/^ {0,3}(?:>\s?)+/gm, '')
		.replace(/^ {0,3}#{1,6}\s+/gm, '')
		.replace(/^ {0,3}(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/gm, '')
		.replace(/^ {0,3}(?:[-*_]\s*){3,}$/gm, '')
		// table pipes and alignment rows
		.replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, '')
		.replace(/\|/g, ' ')
		// inline marks: code ticks, emphasis, strike-through
		.replace(/`+/g, '')
		.replace(/(\*\*|\*|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
		// underscores only around words (snake_case stays as written)
		.replace(/(?<![\p{L}\p{N}])(__|_)(?=\S)([\s\S]*?\S)\1(?![\p{L}\p{N}])/gu, '$2');
	const text = s.replace(/\s+/g, ' ').trim();
	if (text.length <= max) return text;
	return text.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}
