// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	normalizeSearchText,
	searchWords as appSearchWords
} from '../../../src/lib/model/searchText';
import {
	QUERY_MAX,
	SEARCHES_PER_MEMBER,
	indexForm,
	mergeThreadRecipients,
	normalize,
	planSearchRecipients,
	searchMatches,
	searchRows,
	searchWords,
	stemArabic,
	threadText,
	wordFound
} from './searches.mjs';

/**
 * dmart 1.8.2's own cases for its search normalization (dmart.Tests TextSearchTests), and more:
 * the app (src/lib/model/searchText.ts) and the plugin must give each the same answer.
 */
const NORMALIZE: [string, string][] = [
	['Philips Air-Fryer XL', 'philips air fryer xl'],
	['Café crème', 'cafe creme'],
	['item_0001', 'item 0001'],
	['  many   spaces\there ', 'many spaces here'],
	['أحمد إبراهيم آمنة ٱلله', 'احمد ابراهيم امنه الله'], // alef forms, ة
	['مُلَخَّص', 'ملخص'], // diacritics
	['سـلام', 'سلام'], // tatweel
	['مستشفى', 'مستشفي'], // ى
	['کتاب کوردی', 'كتاب كوردي'], // Persian ک and ی
	['مسؤول رئيس', 'مسؤول رئيس'], // ؤ and ئ are kept
	['٢٠٢٦ ۱۲', '2026 12'], // Arabic-Indic and Persian digits
	['می‌خواهم', 'ميخواهم'], // a zero-width non-joiner joins
	['ناوەند', 'ناوەند'], // Kurdish letters stay distinct
	['', ''],
	['!!!', ''],
	// more of the same rules
	['إسطنبول', 'اسطنبول'],
	['القاهرةُ', 'القاهره'],
	['ﻻ', 'ﻻ'], // FormD, not FormKD: a presentation form stays as it is, as in dmart
	['ＡＢＣ１２３', 'ａｂｃ123'], // a full-width digit is a digit; a full-width letter stays one
	['ÉCOLE Straße', 'ecole straße'],
	['C++ و Java/Go', 'c و java go'],
	['@payload.body.title:x', 'payload body title x'],
	['😀 emoji', 'emoji'],
	['هوائيّة', 'هوائيه'],
	['شيء سوء', 'شيء سوء']
];

describe('normalizing like the app’s search (dmart’s rules)', () => {
	it.each(NORMALIZE)('%j → %j, in the plugin and in the app alike', (input, expected) => {
		expect(normalize(input)).toBe(expected);
		expect(normalizeSearchText(input)).toBe(expected);
	});

	it('takes the same words out of a typed search as the app does', () => {
		for (const typed of [
			'إسطنبول OR Ankara',
			'"rice cooker" -broken and',
			'@owner_shortname:bob (tea|coffee)',
			'Café  café CAFE',
			'كتاب و قلم'
		])
			expect(searchWords(typed), typed).toEqual(appSearchWords(typed));
		expect(searchWords('rice OR cooker and Rice')).toEqual(['rice', 'cooker']);
		expect(searchWords(42)).toEqual([]);
	});

	it('stems Arabic as dmart does (Light10), and only Arabic', () => {
		const stems: [string, string][] = [
			['المكتبات', 'مكتب'],
			['مكتبه', 'مكتب'],
			['والمكتبه', 'مكتب'],
			['معلمين', 'معلم'],
			['كتابها', 'كتاب'],
			['سلام', 'سلام'],
			['عليكم', 'عليكم'],
			['هوائيه', 'هوائ'],
			['هوائي', 'هوائ']
		];
		for (const [w, s] of stems) expect(stemArabic(w), w).toBe(s);
		expect(indexForm('المكتبات')).toBe('مكتب');
		expect(indexForm('libraries')).toBe('libraries');
		expect(indexForm('ناوەندەكان')).toBe('ناوەندەكان');
		expect(indexForm('له')).toBe('له');
	});
});

describe('finding a saved word in a thread', () => {
	const text = threadText({
		title: 'Best rice cooker for المكتبة العامة',
		body: 'I tried the **Zojirushi** model; see https://example.com/notebook',
		tags: ['kitchen', 'مطبخ']
	});

	it('finds whole words, word parts, word starts and Arabic word forms', () => {
		expect(wordFound('rice', text)).toBe(true);
		expect(wordFound('cook', text)).toBe(true); // a word start
		expect(wordFound('book', text)).toBe(true); // part of "notebook"
		expect(wordFound('zojirushi', text)).toBe(true); // in the text, Markdown aside
		expect(wordFound('kitchen', text)).toBe(true); // a tag
		expect(wordFound('مطبخ', text)).toBe(true);
		expect(wordFound(normalize('المكتبات'), text)).toBe(true); // same stem as المكتبة
		expect(wordFound(normalize('مكتبتنا'), text)).toBe(false);
		expect(wordFound(normalize('عام'), text)).toBe(true);
		expect(wordFound('kettle', text)).toBe(false);
		expect(wordFound('', text)).toBe(false);
	});

	it('reads the tags first and stops where dmart’s search text does', () => {
		const long = threadText({ title: 'x', body: 'word '.repeat(30_000), tags: ['early'] });
		expect(long.words.has('early')).toBe(true);
		expect(long.words.has('word')).toBe(true);
	});
});

const rec = (member: string, body: Record<string, unknown>, name = 'fs_0') => ({
	shortname: name,
	subpath: `/follows/${member}`,
	attributes: { payload: { body: { kind: 'search', state: 'following', ...body } } }
});

describe('saved searches as the plugin reads them', () => {
	it('keeps the ones that follow the rules, skipping a broken filter whole', () => {
		const rows = searchRows([
			rec('bob', { query: '  Rice   cooker ', category: 'kitchen' }),
			rec('eve', { query: 'rice', tag: 'cooking' }),
			rec('zed', { query: 'rice', category: 'Not A Key' }), // never widened to every category
			rec('zoe', { query: 'rice', tag: 'c++' }),
			rec('amy', { query: 'OR and' }), // no word left
			rec('ann', { query: 'x'.repeat(QUERY_MAX + 1) }),
			rec('abe', { query: 42 }),
			{ ...rec('ben', { query: 'rice' }), subpath: '/follows/ben/deeper' },
			rec('bea', { query: 'rice', kind: 'tag' }),
			rec('bo', { query: 'rice', state: 'muted' }),
			// a name that is no slot: never read (the plugin asks for the slots only)
			rec('cy', { query: 'rice' }, 'fs_10'),
			rec('cy', { query: 'rice' }, 'fs_0123456789abcdef')
		]);
		expect(rows).toEqual([
			{
				member: 'bob',
				name: 'fs_0',
				query: 'Rice cooker',
				words: ['rice', 'cooker'],
				category: 'kitchen',
				tag: null
			},
			{
				member: 'eve',
				name: 'fs_0',
				query: 'rice',
				words: ['rice'],
				category: null,
				tag: 'cooking'
			}
		]);
	});

	it(`counts the ${SEARCHES_PER_MEMBER} a member saved first, whatever order they are read in`, () => {
		const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString();
		// the slots, read twice (pages overlap where dmart's order ties): ten still
		const many = Array.from({ length: SEARCHES_PER_MEMBER * 2 }, (_, i) =>
			rec(
				'bob',
				{ query: `word${i % SEARCHES_PER_MEMBER}`, since: day(i) },
				`fs_${i % SEARCHES_PER_MEMBER}`
			)
		).reverse();
		const rows = searchRows([...many, rec('eve', { query: 'rice' })]);
		const bobs = rows.filter((r) => r.member === 'bob').map((r) => r.query);
		expect(bobs).toHaveLength(SEARCHES_PER_MEMBER);
		expect(rows.at(-1)?.member).toBe('eve');
		// no date (or a broken one): first, then by name
		const undated = searchRows([
			rec('amy', { query: 'b', since: day(0) }, 'fs_1'),
			rec('amy', { query: 'a', since: 'never' }, 'fs_9'),
			rec('amy', { query: 'c' }, 'fs_0')
		]);
		expect(undated.map((r) => r.query)).toEqual(['c', 'a', 'b']);
	});
});

describe('who a new thread matches a saved search of', () => {
	const thread = {
		category: 'kitchen',
		tags: ['cooking', 'c++'],
		title: 'Which rice cooker?',
		body: 'Looking at المكتبات too',
		author: 'alice'
	};
	const searches = searchRows([
		rec('bob', { query: 'rice cooker' }),
		rec('bob', { query: 'cooker' }, 'fs_1'),
		rec('eve', { query: 'rice', category: 'kitchen' }),
		rec('fay', { query: 'rice', category: 'garden' }),
		rec('gus', { query: 'rice', tag: 'cooking' }),
		rec('hal', { query: 'rice', tag: 'baking' }),
		rec('ida', { query: 'rice kettle' }),
		rec('jon', { query: 'مكتبة' }),
		rec('alice', { query: 'rice' })
	]);

	it('every word, the category and the tag; never the author; one entry per member', () => {
		expect(planSearchRecipients({ ...thread, searches })).toEqual([
			{ member: 'bob', query: 'rice cooker' },
			{ member: 'eve', query: 'rice' },
			{ member: 'gus', query: 'rice' },
			{ member: 'jon', query: 'مكتبة' }
		]);
		const at = { category: 'kitchen', tags: ['cooking'] };
		const t = threadText(thread);
		expect(
			searchMatches(
				searches.find((s) => s.member === 'fay')!,
				at,
				t
			)
		).toBe(false);
		expect(
			searchMatches(
				searches.find((s) => s.member === 'ida')!,
				at,
				t
			)
		).toBe(false);
	});

	it('merges with the category and tag followers: one each, a follow wins, sorted', () => {
		expect(
			mergeThreadRecipients(
				[
					{ member: 'eve', via: 'category' },
					{ member: 'zed', via: 'tag' }
				],
				[
					{ member: 'bob', query: 'rice cooker' },
					{ member: 'eve', query: 'rice' }
				]
			)
		).toEqual([
			{ member: 'bob', query: 'rice cooker' },
			{ member: 'eve', via: 'category' },
			{ member: 'zed', via: 'tag' }
		]);
	});
});
