// What montada_follow knows of saved searches (round 3, search alerts; the app's
// model/searchAlerts.ts): which members a new thread matches. Pure, so the unit tests cover it;
// the hook is follow.mjs's (a search alert shares the new-thread alerts' batches, writes and
// shortname, so a member gets one alert per thread whatever led to it).
//
// A member saves a search with a `follow_record` in their own folder, /follows/<member>/<name>,
// whose body holds `kind: 'search'`, the words as typed (`query`, the search page's cleaned
// text) and, optionally, the search's category (its key) and tag. The record is written by the
// member, so nothing in it is trusted: a body that breaks a rule is skipped whole (a filter is
// never dropped, which would widen the search), and each member counts for SEARCHES_PER_MEMBER
// searches at most: their slots, the names fs_0 … fs_9 (SEARCH_SLOTS, the app's
// SEARCH_ALERT_SLOTS), the only ones read, so more records written straight to dmart crowd out
// no one.
//
// Matching normalizes like the app's search, which is dmart's own plain-word search (dmart
// 1.8.2 Dmart.QueryGrammar/TextSearch.cs): `normalize` is its Normalize, `indexForm` its
// IndexForm (Arabic light stem, Light10). The app's copy of normalize is
// src/lib/model/searchText.ts; a unit test holds the two to the same cases. A saved word is
// found in a thread's title, text or tags when it is part of one of its words (dmart finds a
// word inside the words it is part of), or when their light stems agree or the word's stem
// begins one of theirs (dmart's prefix match). dmart's spelling corrections, English stems
// (the database's) and Arabic typed on an English layout are left out: an alert asks for every
// word, as typed or near it, nothing it would only guess.
import { isCategoryKey, isSafeTag, isShortname } from './forum.mjs';

/** Searches one member is alerted for at most (the app lets them save as many). */
export const SEARCHES_PER_MEMBER = 10;
/** The names a member's saved searches take (model/searchAlerts.ts SEARCH_ALERT_SLOTS). */
export const SEARCH_SLOTS = Object.freeze(
	Array.from({ length: SEARCHES_PER_MEMBER }, (_, i) => `fs_${i}`)
);
/** Saved searches read in all, at most (members beyond it are not alerted: a log line says so). */
export const SEARCHES_MAX = 5_000;
/** A saved search's words, as typed, at most this long (the schema says so too). */
export const QUERY_MAX = 100;
/** What of a thread is searched, at most (dmart's search text stops there too). */
export const TEXT_MAX = 100_000;
/** dmart's search keywords: never looked for as words (search.ts cleanSearchText). */
const KEYWORDS = new Set(['or', 'and']);

const MARKS = /^[\p{Mn}\p{Mc}\p{Me}\p{Cf}]$/u;
const LETTER_OR_DIGIT = /^[\p{L}\p{Nd}]$/u;
const DIGIT = /^\p{Nd}$/u;
const HAMZA_ABOVE = 'ٔ';
const YEH = 'ي';
const WAW = 'و';
const TATWEEL = 'ـ';

/** A decimal digit's value: its distance from the zero its run of ten starts with. */
function digitValue(/** @type {string} */ c) {
	let start = c.charCodeAt(0);
	while (start > 0 && DIGIT.test(String.fromCharCode(start - 1))) start--;
	return (c.charCodeAt(0) - start) % 10;
}

/** dmart's Fold: the Arabic letter variants people use interchangeably, and any digit as ASCII. */
function fold(/** @type {string} */ c) {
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
 * dmart's TextSearch.Normalize: lowercase words separated by single spaces. Case, accents and
 * Arabic diacritics go (the text is decomposed and its marks dropped, which also turns أ إ آ
 * into ا), ٱ → ا, ى and ی → ي, ة → ه, ک → ك, tatweel goes, ئ and ؤ stay letters of their own,
 * any digit becomes its ASCII digit, and anything else that is not a letter or digit separates
 * words. Read one UTF-16 unit at a time, as .NET reads a string.
 */
export function normalize(/** @type {unknown} */ text) {
	if (typeof text !== 'string' || !text) return '';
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

/** The words of normalized text. */
export const wordsOf = (/** @type {string} */ normalized) =>
	normalized ? normalized.split(' ') : [];

// Letters only Kurdish (Sorani) uses: a word carrying one is left whole.
const KURDISH_ONLY = 'ەێۆڵڕھ';
const ARTICLES = ['وال', 'بال', 'كال', 'فال', 'لل', 'ال'];
const SUFFIXES = ['ها', 'ان', 'ات', 'ون', 'ين', 'يه', 'ه', 'ي'];

/** Whether a normalized word is Arabic to stem: three letters or more, all Arabic, no Kurdish. */
function arabicToStem(/** @type {string} */ w) {
	if (w.length < 3) return false;
	for (const c of w) {
		if (c < 'ء' || c > 'ۿ') return false;
		if (KURDISH_ONLY.includes(c)) return false;
	}
	return true;
}

/**
 * dmart's StemArabic (Light10, over normalized text): a leading و, then one definite article,
 * then each suffix in turn, each removed only if at least two letters remain (three for و).
 */
export function stemArabic(/** @type {string} */ word) {
	let w = word;
	if (w.length >= 4 && w[0] === 'و') w = w.slice(1);
	for (const a of ARTICLES)
		if (w.length - a.length >= 2 && w.startsWith(a)) {
			w = w.slice(a.length);
			break;
		}
	for (const s of SUFFIXES)
		if (w.length - s.length >= 2 && w.endsWith(s)) w = w.slice(0, -s.length);
	return w;
}

/** dmart's IndexForm: an Arabic word cut to its light stem, any other as it is. */
export const indexForm = (/** @type {string} */ word) =>
	arabicToStem(word) ? stemArabic(word) : word;

/**
 * The words a saved search looks for: its text normalized, without dmart's keywords (`or`,
 * `and`), each once.
 */
export function searchWords(/** @type {unknown} */ query) {
	return [...new Set(wordsOf(normalize(query)).filter((w) => !KEYWORDS.has(w)))];
}

/**
 * What of a thread a search looks in: its title, its text and its tags, normalized (TEXT_MAX
 * characters of it at most).
 * @param {{ title?: unknown, body?: unknown, tags?: unknown }} t
 */
export function threadText(t) {
	// the tags first, as dmart reads an entry's values: a long text can't push them out
	const values = [...(Array.isArray(t.tags) ? t.tags : []), t.title, t.body].filter(
		(v) => typeof v === 'string' && v
	);
	/** @type {Set<string>} */
	const words = new Set();
	let size = 0;
	for (const v of values) {
		for (const w of wordsOf(normalize(/** @type {string} */ (v).slice(0, TEXT_MAX)))) {
			if (size + w.length + 1 > TEXT_MAX) break;
			size += w.length + 1;
			words.add(w);
		}
	}
	const stems = new Set([...words].map(indexForm));
	return { words, stems, joined: ` ${[...words].join(' ')} ` };
}

/** @typedef {ReturnType<typeof threadText>} ThreadText */

/**
 * Whether a saved word (normalized) is found in the thread: part of one of its words, or the
 * same light stem as one of them, or (three letters or more) the start of one of their stems.
 * @param {string} word @param {ThreadText} t
 */
export function wordFound(word, t) {
	if (!word) return false;
	if (t.words.has(word) || t.joined.includes(word)) return true;
	const s = indexForm(word);
	if (t.stems.has(s)) return true;
	if (s.length < 3) return false;
	for (const x of t.stems) if (x.startsWith(s)) return true;
	return false;
}

/**
 * @typedef {object} SavedSearch
 * @property {string} member
 * @property {string} name the record's shortname
 * @property {string} query the words as typed
 * @property {string[]} words
 * @property {string | null} category
 * @property {string | null} tag
 */

/** A filter as stored: absent (null), or a value its rule allows; undefined when it breaks it. */
function filter(/** @type {unknown} */ v, /** @type {(v: unknown) => boolean} */ ok) {
	if (v === undefined || v === null || v === '') return null;
	return ok(v) ? /** @type {string} */ (v) : undefined;
}

/** When a saved search says it was saved, as a number to sort by (unreadable: never, first). */
function savedAt(/** @type {unknown} */ since) {
	const t = typeof since === 'string' ? Date.parse(since) : NaN;
	return Number.isFinite(t) ? t : 0;
}

/**
 * The saved searches query records give (`/follows/<member>/<name>`): those that follow the
 * rules, each member's first SEARCHES_PER_MEMBER saved (by `since`, then name), members in the
 * order read.
 * @param {any[]} records
 * @returns {SavedSearch[]}
 */
export function searchRows(records) {
	/** @type {Map<string, { at: number, row: SavedSearch }[]>} */
	const byMember = new Map();
	for (const r of records ?? []) {
		const p = String(r?.subpath ?? '')
			.split('/')
			.filter(Boolean);
		if (p.length !== 2 || p[0] !== 'follows' || !isShortname(p[1])) continue;
		if (!SEARCH_SLOTS.includes(r?.shortname)) continue;
		const b = r?.attributes?.payload?.body;
		if (b?.kind !== 'search' || b?.state !== 'following') continue;
		const query = b.query;
		if (typeof query !== 'string' || !query.trim() || query.length > QUERY_MAX) continue;
		const words = searchWords(query);
		const category = filter(b.category, isCategoryKey);
		const tag = filter(b.tag, isSafeTag);
		if (!words.length || category === undefined || tag === undefined) continue;
		const row = {
			member: p[1],
			name: String(r?.shortname ?? ''),
			query: query.replace(/\s+/g, ' ').trim(),
			words,
			category,
			tag
		};
		const list = byMember.get(p[1]) ?? [];
		list.push({ at: savedAt(b.since), row });
		byMember.set(p[1], list);
	}
	return [...byMember.values()].flatMap((list) =>
		list
			.sort(
				(a, b) => a.at - b.at || (a.row.name < b.row.name ? -1 : a.row.name > b.row.name ? 1 : 0)
			)
			.slice(0, SEARCHES_PER_MEMBER)
			.map((x) => x.row)
	);
}

/**
 * Whether a saved search matches a thread: its category and tag, when it has them, and every
 * one of its words.
 * @param {SavedSearch} s
 * @param {{ category: string, tags: string[] }} at
 * @param {ThreadText} text
 */
export function searchMatches(s, at, text) {
	if (s.category !== null && s.category !== at.category) return false;
	if (s.tag !== null && !at.tags.includes(s.tag)) return false;
	return s.words.every((w) => wordFound(w, text));
}

/**
 * Who a new thread matches a saved search of, before the mute and read checks: never its
 * author; with the words of the earliest saved of their searches it matches; sorted,
 * so a later delivery continues in the same order.
 * @param {{ searches: SavedSearch[], category: string, tags: unknown, title: unknown,
 *   body: unknown, author: string }} i
 * @returns {{ member: string, query: string }[]}
 */
export function planSearchRecipients(i) {
	const tags = Array.isArray(i.tags) ? i.tags.filter((t) => typeof t === 'string') : [];
	const text = threadText({ title: i.title, body: i.body, tags });
	const at = { category: i.category, tags };
	/** @type {Map<string, string>} */
	const found = new Map();
	// one word is often in many searches: each is looked up once
	/** @type {Map<string, boolean>} */
	const seen = new Map();
	const has = (/** @type {string} */ w) => {
		let v = seen.get(w);
		if (v === undefined) seen.set(w, (v = wordFound(w, text)));
		return v;
	};
	for (const s of i.searches) {
		if (s.member === i.author || found.has(s.member)) continue;
		if (s.category !== null && s.category !== at.category) continue;
		if (s.tag !== null && !tags.includes(s.tag)) continue;
		if (s.words.every(has)) found.set(s.member, s.query);
	}
	return [...found]
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([member, query]) => ({ member, query }));
}

/**
 * One list of who is told of a new thread: the category and tag followers (topics.mjs) and the
 * members a saved search of theirs matches, each once, sorted; a follow wins over a search (the
 * alert names what they follow).
 * @param {{ member: string, via: 'category' | 'tag' }[]} topics
 * @param {{ member: string, query: string }[]} searches
 * @returns {{ member: string, via?: 'category' | 'tag', query?: string }[]}
 */
export function mergeThreadRecipients(topics, searches) {
	/** @type {Map<string, { member: string, via?: 'category' | 'tag', query?: string }>} */
	const out = new Map();
	for (const t of topics) out.set(t.member, { member: t.member, via: t.via });
	for (const s of searches) if (!out.has(s.member)) out.set(s.member, s);
	return [...out.values()].sort((a, b) => (a.member < b.member ? -1 : a.member > b.member ? 1 : 0));
}

/** The query for every member's saved searches (their folders under /follows). */
export const SAVED_SEARCHES = '@payload.body.kind:search @payload.body.state:following';
