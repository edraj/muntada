import { describe, expect, it } from 'vitest';
import {
	STAFF_REPLY_BODY_MAX,
	STAFF_REPLY_TITLE_MAX,
	checkStaffReply,
	fillPlaceholders,
	foldForSearch,
	insertAt,
	matchStaffReplies,
	sortStaffReplies,
	staffReplySchema
} from './staffReplies';

describe('staffReplySchema', () => {
	it('a title and a text, both required and bounded, nothing else', () => {
		expect(staffReplySchema).toMatchObject({
			type: 'object',
			required: ['title', 'body'],
			additionalProperties: false,
			properties: {
				title: { type: 'string', minLength: 1, maxLength: 120 },
				body: { type: 'string', minLength: 1, maxLength: 5000 }
			}
		});
		expect([STAFF_REPLY_TITLE_MAX, STAFF_REPLY_BODY_MAX]).toEqual([120, 5000]);
	});
});

describe('fillPlaceholders', () => {
	it('fills every {author} and {thread}', () => {
		expect(
			fillPlaceholders('Hi {author}, about “{thread}”: thanks, {author}.', {
				author: 'Alice',
				thread: 'Router keeps dropping'
			})
		).toBe('Hi Alice, about “Router keeps dropping”: thanks, Alice.');
	});
	it('leaves a placeholder with no value as written, and other braces alone', () => {
		expect(fillPlaceholders('{author} in {thread} {x} {Author}', { author: 'سعيد' })).toBe(
			'سعيد in {thread} {x} {Author}'
		);
		expect(fillPlaceholders('{thread}', { thread: '  ' })).toBe('{thread}');
		expect(fillPlaceholders('{thread}', { thread: null })).toBe('{thread}');
	});
	it('takes a value literally ($ patterns are not replacement syntax)', () => {
		expect(fillPlaceholders('{author}', { author: "$& $1 $' x" })).toBe("$& $1 $' x");
	});
});

describe('search', () => {
	const entries = [
		{ title: 'Off topic', body: 'Please keep to the category, {author}.' },
		{ title: 'Duplicate', body: 'This was asked before: search first.' },
		{ title: 'Welcome', body: 'Thanks for the topic, welcome aboard.' },
		{ title: 'تكرار', body: 'سُئِلَ هذا من قبل.' }
	];
	it('every word in the title or the text; title matches first, order kept within', () => {
		expect(matchStaffReplies(entries, 'topic').map((e) => e.title)).toEqual([
			'Off topic',
			'Welcome'
		]);
		expect(matchStaffReplies(entries, 'SEARCH asked').map((e) => e.title)).toEqual(['Duplicate']);
		expect(matchStaffReplies(entries, 'topic search')).toEqual([]);
		expect(matchStaffReplies(entries, '  ')).toEqual(entries);
	});
	it('folds Arabic diacritics and letter forms', () => {
		expect(foldForSearch('أَحْمَدُ إلى مدرسةٍ')).toBe('احمد الي مدرسه');
		expect(matchStaffReplies(entries, 'سئل').map((e) => e.title)).toEqual(['تكرار']);
	});
	it('sorts by title in the reader’s language', () => {
		expect(
			sortStaffReplies([{ title: 'b2' }, { title: 'B10' }, { title: 'a' }], 'en').map(
				(e) => e.title
			)
		).toEqual(['a', 'b2', 'B10']);
	});
});

describe('insertAt', () => {
	it('replaces the selection and puts the caret after the text', () => {
		expect(insertAt('Hello world', 6, 11, 'there')).toEqual({ value: 'Hello there', caret: 11 });
		expect(insertAt('ab', 1, 1, 'X')).toEqual({ value: 'aXb', caret: 2 });
	});
	it('cuts the text to what the limit leaves room for', () => {
		expect(insertAt('abcd', 2, 2, 'XYZ', 6)).toEqual({ value: 'abXYcd', caret: 4 });
		// a selection's room counts: it is replaced
		expect(insertAt('abcd', 1, 3, 'XYZ', 5)).toEqual({ value: 'aXYZd', caret: 4 });
		expect(insertAt('abcd', 4, 4, 'XYZ', 4)).toEqual({ value: 'abcd', caret: 4 });
	});
	it('clamps a caret outside the value', () => {
		expect(insertAt('ab', 9, 12, 'X')).toEqual({ value: 'abX', caret: 3 });
	});
});

describe('checkStaffReply', () => {
	it('names the first problem, trimmed', () => {
		expect(checkStaffReply(' ', 'x')).toBe('title_empty');
		expect(checkStaffReply('t', ' \n')).toBe('body_empty');
		expect(checkStaffReply('t'.repeat(121), 'x')).toBe('title_long');
		expect(checkStaffReply('t', 'x'.repeat(5001))).toBe('body_long');
		expect(checkStaffReply(` ${'t'.repeat(120)} `, ` ${'x'.repeat(5000)}\n`)).toBeNull();
	});
});
