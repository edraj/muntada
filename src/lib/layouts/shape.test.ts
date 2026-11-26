import { describe, expect, it } from 'vitest';
import type { ForumSettings } from '$lib/model/types';
import { isQa, sideFor, topLevel } from './shape';

const s = (v: 'latest' | 'top' | 'categories') => ({ home: { default_view: v } }) as ForumSettings;

describe('sideFor', () => {
	it('is the forum card on list pages and search', () => {
		expect(sideFor('/latest', s('latest'))).toEqual({ kind: 'forum' });
		expect(sideFor('/categories', s('latest'))).toEqual({ kind: 'forum' });
		expect(sideFor('/search', s('latest'))).toEqual({ kind: 'forum' });
		expect(sideFor('/search/', null)).toEqual({ kind: 'forum' });
	});
	it('is the forum card on the home page whatever the home view', () => {
		for (const v of ['latest', 'top', 'categories'] as const)
			expect(sideFor('/', s(v))).toEqual({ kind: 'forum' });
		expect(sideFor('/', null)).toEqual({ kind: 'forum' });
	});
	it('is the category card on a category page', () => {
		expect(sideFor('/c/general', s('latest'))).toEqual({ kind: 'category', key: 'general' });
	});
	it('is none elsewhere', () => {
		for (const p of ['/t/general/x', '/u/bob', '/new', '/notifications'])
			expect(sideFor(p, s('latest'))).toBeNull();
	});
});

const cat = (key: string, parent: string | null = null) => ({ key, parent });

describe('topLevel', () => {
	it('keeps the categories without a parent, in their order', () => {
		const cats = [cat('b'), cat('a'), cat('a1', 'a'), cat('c')];
		expect(topLevel(cats).map((c) => c.key)).toEqual(['b', 'a', 'c']);
	});

	it('keeps a category that is its own parent, or whose parent is not listed', () => {
		const cats = [cat('self', 'self'), cat('lost', 'hidden'), cat('kid', 'self')];
		expect(topLevel(cats).map((c) => c.key)).toEqual(['self', 'lost']);
	});
});

describe('isQa', () => {
	const settings = {
		post_types: [
			{ key: 'question', qa: true },
			{ key: 'discussion', qa: false }
		]
	} as Parameters<typeof isQa>[1];

	it('is true only for a thread of a Q&A post type', () => {
		expect(isQa({ postType: 'question' }, settings)).toBe(true);
		expect(isQa({ postType: 'discussion' }, settings)).toBe(false);
		expect(isQa({ postType: 'gone' }, settings)).toBe(false);
	});

	it('is false while the settings are not loaded', () => {
		expect(isQa({ postType: 'question' }, null)).toBe(false);
		expect(isQa({ postType: 'question' }, undefined)).toBe(false);
	});
});
