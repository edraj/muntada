/*
 * The search page's words (round 3: search alerts keep them too). The page sends the typed words
 * to dmart, whose plain-word search normalizes them and the stored text alike (dmart 1.8.2
 * Dmart.QueryGrammar/TextSearch.cs Normalize). normalizeSearchText is that rule, so a saved
 * search can be told apart from another without asking dmart; Montada's follow plugin matches
 * new threads with its own copy (plugins/montada/lib/searches.mjs normalize), and a unit test
 * holds the two to the same cases.
 */

/**
 * The visitor's words with dmart search syntax removed (`@field:`, groups, `or`, `|`, quotes,
 * leading `-`), so typed text is always plain smart-text words.
 */
export function cleanSearchText(text: string): string {
	return text
		.replace(/[@()|:"*\\]/g, ' ')
		.split(/\s+/)
		.map((w) => w.replace(/^-+/, ''))
		.filter((w) => w !== '' && !/^(or|and)$/i.test(w))
		.join(' ');
}

const MARKS = /^[\p{Mn}\p{Mc}\p{Me}\p{Cf}]$/u;
const LETTER_OR_DIGIT = /^[\p{L}\p{Nd}]$/u;
const DIGIT = /^\p{Nd}$/u;
const HAMZA_ABOVE = 'ٔ';
const YEH = 'ي';
const WAW = 'و';
const TATWEEL = 'ـ';

/** A decimal digit's value: its distance from the zero its run of ten starts with. */
function digitValue(c: string): number {
	let start = c.charCodeAt(0);
	while (start > 0 && DIGIT.test(String.fromCharCode(start - 1))) start--;
	return (c.charCodeAt(0) - start) % 10;
}

/** The Arabic letter variants people use interchangeably, and any digit as its ASCII digit. */
function fold(c: string): string {
	switch (c) {
		case 'ٱ': // ٱ
			return 'ا'; // ا
		case 'ى': // ى
		case 'ی': // ی
			return YEH;
		case 'ة': // ة
			return 'ه'; // ه
		case 'ک': // ک
			return 'ك'; // ك
	}
	if (c.charCodeAt(0) >= 128 && DIGIT.test(c)) return String(digitValue(c));
	return c;
}

/**
 * dmart's search normalization: lowercase words separated by single spaces. Case, accents and
 * Arabic diacritics go (the text is decomposed and its marks dropped, which also turns أ إ آ
 * into ا), ٱ → ا, ى and ی → ي, ة → ه, ک → ك, tatweel goes, ئ and ؤ stay letters of their own,
 * any digit becomes its ASCII digit, and anything else that is not a letter or digit separates
 * words. Read one UTF-16 unit at a time, as .NET reads a string.
 */
export function normalizeSearchText(text: string): string {
	if (!text) return '';
	const d = text.normalize('NFD');
	let out = '';
	let pendingSpace = false;
	for (let i = 0; i < d.length; i++) {
		const raw = d[i];
		if (raw === HAMZA_ABOVE && out && !pendingSpace) {
			const last = out[out.length - 1];
			if (last === YEH || last === WAW) {
				out = out.slice(0, -1) + (last === YEH ? 'ئ' : 'ؤ');
				continue;
			}
		}
		if (MARKS.test(raw) || raw === TATWEEL) continue;
		const c = fold(raw);
		if (LETTER_OR_DIGIT.test(c)) {
			if (pendingSpace && out) out += ' ';
			pendingSpace = false;
			out += c.toLowerCase();
		} else {
			pendingSpace = true;
		}
	}
	return out;
}

/**
 * The words a search looks for, as dmart reads them: the typed text cleaned of search syntax,
 * normalized, each word once (dmart's `or` and `and` are never words).
 */
export function searchWords(text: string): string[] {
	const words = normalizeSearchText(cleanSearchText(text))
		.split(' ')
		.filter((w) => w !== '' && w !== 'or' && w !== 'and');
	return [...new Set(words)];
}
