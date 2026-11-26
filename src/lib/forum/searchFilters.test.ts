import { describe, expect, it } from 'vitest';
import {
	cleanAuthor,
	filterSearch,
	hasFilters,
	parseSearchFilters,
	type SearchFilters
} from './searchFilters';

const now = new Date('2026-12-01T00:00:00Z');
const qa = ['thread_question'];

describe('parseSearchFilters', () => {
	it('keeps what passes its check and drops the rest', () => {
		const p = new URLSearchParams({ author: 'a b', date: 'x', status: 'done', tag: 'Web Dev' });
		expect(parseSearchFilters(p)).toEqual({ tag: 'web-dev' });
	});
	it('keeps valid values', () => {
		const p = new URLSearchParams({
			author: 'sara',
			date: 'w',
			status: 'solved',
			tag: 'برمجة'
		});
		expect(parseSearchFilters(p)).toEqual({
			author: 'sara',
			date: 'w',
			status: 'solved',
			tag: 'برمجة'
		});
	});
	it('drops a tag that cleans to nothing or is reserved', () => {
		expect(parseSearchFilters(new URLSearchParams('tag=null'))).toEqual({});
		expect(parseSearchFilters(new URLSearchParams('tag=***'))).toEqual({});
	});
	it('does not read an inherited key as a date', () => {
		expect(parseSearchFilters(new URLSearchParams('date=toString'))).toEqual({});
	});
	it('reads an author typed as a mention', () => {
		expect(parseSearchFilters(new URLSearchParams('author=@sara'))).toEqual({ author: 'sara' });
		expect(parseSearchFilters(new URLSearchParams('author=@@sara'))).toEqual({});
	});
});

describe('cleanAuthor', () => {
	it('trims and drops one leading @', () => {
		expect(cleanAuthor(' @sara ')).toBe('sara');
		expect(cleanAuthor('sara')).toBe('sara');
		expect(cleanAuthor('@@sara')).toBe('@sara');
	});
});

describe('hasFilters', () => {
	it('is true when any filter is set', () => {
		expect(hasFilters({})).toBe(false);
		expect(hasFilters({ tag: 'x' })).toBe(true);
		expect(hasFilters({ status: 'unsolved' })).toBe(true);
	});
});

describe('filterSearch', () => {
	it('joins every clause', () => {
		expect(
			filterSearch(
				{ author: 'sara', tag: 'web-dev', date: 'w', status: 'solved' },
				{ now, qaSchemas: qa }
			)
		).toBe(
			'@payload.schema_shortname:thread_question @owner_shortname:sara @payload.body.tags:web-dev @created_at:[1795478400000 32503679999000] -@payload.body.accepted_reply:null'
		);
	});
	it('a tag narrows to threads', () => {
		expect(filterSearch({ tag: 'x' }, { now, qaSchemas: qa })).toMatch(
			/^@payload\.schema_shortname:thread_\* /
		);
	});
	it('keeps the case of a stored tag and leaves out one the rule refuses', () => {
		expect(filterSearch({ tag: 'SvelteKit' }, { now, qaSchemas: qa })).toContain(
			'@payload.body.tags:SvelteKit'
		);
		expect(filterSearch({ tag: 'c++' }, { now, qaSchemas: qa })).not.toContain('tags:');
	});
	it('no filters is the plain hits clause', () => {
		expect(filterSearch({}, { now, qaSchemas: [] })).toBe(
			'@payload.schema_shortname:reply|thread_*'
		);
	});
	it('unsolved asks for a missing accepted answer, over every Q&A type', () => {
		expect(
			filterSearch({ status: 'unsolved' }, { now, qaSchemas: ['thread_question', 'thread_ask'] })
		).toBe(
			'@payload.schema_shortname:thread_question|thread_ask @payload.body.accepted_reply:null'
		);
	});
	it('a status with no Q&A type matches nothing', () => {
		expect(filterSearch({ status: 'unsolved' }, { now, qaSchemas: [] })).toBeNull();
	});
	it('ignores an invalid status entirely', () => {
		const bad = { status: 'done', tag: 'web' } as unknown as SearchFilters;
		expect(filterSearch(bad, { now, qaSchemas: [] })).toBe(
			'@payload.schema_shortname:thread_* @payload.body.tags:web'
		);
	});
	it('never interpolates a value that fails its check', () => {
		const bad = { author: 'a b', tag: 'x y', date: 'zz' } as unknown as SearchFilters;
		expect(filterSearch(bad, { now, qaSchemas: qa })).toBe(
			'@payload.schema_shortname:reply|thread_*'
		);
	});
});
