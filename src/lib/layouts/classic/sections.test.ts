import { describe, expect, it } from 'vitest';
import type { Category } from '$lib/model/types';
import { groupIntoSections } from './sections';

const cat = (key: string, over: Partial<Category> = {}): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: '',
	color: '',
	order: 0,
	parent: null,
	post_types: [],
	tier: 'pub',
	...over
});

const S = [
	{ key: 'help', name: { en: 'Help' } },
	{ key: 'community', name: { en: 'Community' } }
];

describe('groupIntoSections', () => {
	it('groups top categories by section in the sections order, subs under their parent', () => {
		const g = groupIntoSections(
			[
				cat('qa', { section: 'help', order: 2 }),
				cat('rtl', { parent: 'qa' }),
				cat('show', { section: 'community' }),
				cat('type', { section: 'help', order: 1 })
			],
			S
		);
		expect(g.map((x) => x.section?.key)).toEqual(['help', 'community']);
		expect(g[0].forums.map((f) => f.category.key)).toEqual(['type', 'qa']);
		expect(g[0].forums[1].subs.map((c) => c.key)).toEqual(['rtl']);
	});

	it('puts unsectioned and unknown-section categories last, under no section', () => {
		const g = groupIntoSections([cat('a'), cat('b', { section: 'gone' })], S);
		expect(g).toEqual([
			{
				section: null,
				forums: [
					{ category: cat('a'), subs: [] },
					{ category: cat('b', { section: 'gone' }), subs: [] }
				]
			}
		]);
	});

	it('shows a sub-category whose parent is not visible as its own row, last', () => {
		const g = groupIntoSections([cat('rtl', { parent: 'staffonly' })], S);
		expect(g.at(-1)?.forums.map((f) => f.category.key)).toEqual(['rtl']);
	});

	it('draws a parent the reader cannot see as a label row, in its section, over its readable subs', () => {
		const staff = cat('staffonly', { section: 'help', order: 5 });
		const kid = cat('rtl', { parent: 'staffonly' });
		const g = groupIntoSections([cat('type', { section: 'help' }), kid], S, [
			cat('type', { section: 'help' }),
			staff,
			kid
		]);
		expect(g).toHaveLength(1);
		expect(g[0].section?.key).toBe('help');
		expect(g[0].forums.map((f) => [f.category.key, f.label ?? false])).toEqual([
			['type', false],
			['staffonly', true]
		]);
		expect(g[0].forums[1].subs.map((c) => c.key)).toEqual(['rtl']);
	});

	it('omits empty sections', () => {
		const g = groupIntoSections([cat('show', { section: 'community' })], S);
		expect(g.map((x) => x.section?.key)).toEqual(['community']);
	});
});
