import { describe, expect, it } from 'vitest';
import { followRecordSchema } from './schemas';
import {
	SEARCH_QUERY_MAX,
	alertQuery,
	alertRefusal,
	SEARCH_ALERT_SLOTS,
	searchAlertBody,
	searchAlertKey,
	searchAlertMatch,
	searchAlertPath,
	toSearchAlert
} from './searchAlerts';
import { cleanSearchText, searchWords } from './searchText';

const rec = (body: Record<string, unknown>, shortname = 'fs_1') => ({
	shortname,
	attributes: { payload: { body: { kind: 'search', state: 'following', ...body } } }
});

describe('a saved search', () => {
	it('keeps the typed words without search syntax, on one line', () => {
		expect(alertQuery('  @owner:bob  "rice"\n cooker OR -x ')).toBe('owner bob rice cooker x');
		expect(cleanSearchText('a|b')).toBe('a b');
		expect(searchWords('Café CAFE café or AND')).toEqual(['cafe']);
	});

	it('is refused with no word to look for, or words too long', () => {
		expect(alertRefusal({ query: 'rice' })).toBeNull();
		expect(alertRefusal({ query: ' OR - "" ' })).toBe('empty');
		expect(alertRefusal({ query: '!!!' })).toBe('empty');
		expect(alertRefusal({ query: 'x'.repeat(SEARCH_QUERY_MAX) })).toBeNull();
		expect(alertRefusal({ query: 'x'.repeat(SEARCH_QUERY_MAX + 1) })).toBe('long');
	});

	it('is one search for what it finds: same words in any order, case or diacritics', () => {
		const k = searchAlertMatch({ query: 'Rice cooker', category: 'kitchen' });
		expect(searchAlertMatch({ query: 'COOKER  rice rice', category: 'kitchen' })).toBe(k);
		expect(searchAlertMatch({ query: 'rice cooker' })).not.toBe(k);
		expect(searchAlertMatch({ query: 'rice cooker', category: 'kitchen', tag: 'asia' })).not.toBe(
			k
		);
		expect(searchAlertMatch({ query: 'إسطنبول' })).toBe(searchAlertMatch({ query: 'اسطنبول' }));
		expect(searchAlertMatch({ query: 'مُلَخَّص' })).toBe(searchAlertMatch({ query: 'ملخص' }));
		// a filter its rule refuses is no filter
		expect(searchAlertMatch({ query: 'rice', category: 'Bad Key' })).toBe(
			searchAlertMatch({ query: 'rice' })
		);
	});

	it('takes the first of the member’s ten slots that is free, none when all are taken', () => {
		expect(SEARCH_ALERT_SLOTS).toEqual(Array.from({ length: 10 }, (_, i) => `fs_${i}`));
		expect(searchAlertKey([])).toBe('fs_0');
		expect(searchAlertKey(['fs_0', 'fs_2', 'fs_x'])).toBe('fs_1');
		expect(searchAlertKey(SEARCH_ALERT_SLOTS)).toBeNull();
	});

	it('is stored with its words as typed, its filters when it has them, and since when', () => {
		const now = new Date('2026-12-10T08:00:00Z');
		expect(searchAlertBody({ query: ' rice  cooker ', category: 'kitchen' }, now)).toEqual({
			kind: 'search',
			query: 'rice cooker',
			category: 'kitchen',
			state: 'following',
			since: '2026-12-10T08:00:00.000Z'
		});
		expect(searchAlertBody({ query: 'rice', category: '', tag: 'آسيا' }, now)).toEqual({
			kind: 'search',
			query: 'rice',
			tag: 'آسيا',
			state: 'following',
			since: '2026-12-10T08:00:00.000Z'
		});
		// what the schema takes
		const props = followRecordSchema.properties;
		expect(props.kind.enum).toContain('search');
		expect(props.query.maxLength).toBe(SEARCH_QUERY_MAX);
		expect(new RegExp(props.category.pattern).test('kitchen')).toBe(true);
	});

	it('reads back from its record; any other follow, or one breaking the rules, is none', () => {
		expect(
			toSearchAlert(
				rec({ query: 'rice', category: 'kitchen', tag: 'asia', since: '2026-12-01T00:00:00Z' })
			)
		).toEqual({
			key: 'fs_1',
			query: 'rice',
			category: 'kitchen',
			tag: 'asia',
			since: new Date('2026-12-01T00:00:00Z')
		});
		expect(toSearchAlert(rec({ query: 'rice' }))).toMatchObject({ category: null, tag: null });
		expect(toSearchAlert(rec({ query: 'rice', kind: 'tag', target: 'x' }))).toBeNull();
		expect(toSearchAlert(rec({ query: 'rice', state: 'muted' }))).toBeNull();
		expect(toSearchAlert(rec({ query: 'or' }))).toBeNull();
		expect(toSearchAlert(rec({ query: 'rice', category: 'Bad Key' }))).toBeNull();
		expect(toSearchAlert(rec({ query: 'rice', tag: 'c++' }))).toBeNull();
		expect(toSearchAlert(rec({ query: 42 }))).toBeNull();
		expect(toSearchAlert(null)).toBeNull();
		expect(toSearchAlert(rec({ query: 'rice', since: 'never' }))?.since.getTime()).toBe(0);
	});

	it('runs again on the search page', () => {
		expect(searchAlertPath({ query: 'rice cooker', category: 'kitchen', tag: null })).toBe(
			'/search?q=rice%20cooker&category=kitchen'
		);
		expect(searchAlertPath({ query: 'رز', category: null, tag: 'آسيا' })).toBe(
			`/search?q=${encodeURIComponent('رز')}&tag=${encodeURIComponent('آسيا')}`
		);
	});
});
