import { describe, expect, it } from 'vitest';
import type { Category, ForumSettings } from '$lib/model/types';
import { crumbsArePage, crumbsFor } from './crumbs';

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

const settings = {
	name: { en: 'Makers', ar: 'صنّاع' },
	home: { default_view: 'latest' },
	sections: []
} as unknown as ForumSettings;

describe('crumbsFor', () => {
	it('names the section, parent and category on a sub-category thread', () => {
		const cats = [cat('qa', { section: 'help' }), cat('rtl', { parent: 'qa' })];
		const s = { ...settings, sections: [{ key: 'help', name: { en: 'Help' } }] };
		expect(crumbsFor('/t/rtl/abc', s, cats, 'en').map((c) => c.label)).toEqual([
			'Makers',
			'Help',
			'qa',
			'rtl'
		]);
		expect(crumbsFor('/t/rtl/abc', s, cats, 'en')[1].href).toBeNull();
	});
	it('is just the forum on the home page', () => {
		expect(crumbsFor('/', settings, [], 'en')).toEqual([{ label: 'Makers', href: '/' }]);
	});
	it('adds the list name on a list page, localised', () => {
		expect(crumbsFor('/top', settings, [], 'ar').map((c) => c.label)).toEqual([
			'صنّاع',
			'الأبرز هذا الأسبوع'
		]);
		expect(crumbsFor('/categories', settings, [], 'en')[1]).toEqual({
			label: 'Index',
			href: '/categories'
		});
		expect(crumbsFor('/saved', settings, [], 'en')[1]).toEqual({ label: 'Saved', href: '/saved' });
	});
	it('links parents and encodes keys', () => {
		const cats = [cat('a b'), cat('sub', { parent: 'a b' })];
		const c = crumbsFor('/c/sub', settings, cats, 'en');
		expect(c.map((x) => x.href)).toEqual(['/', '/c/a%20b', '/c/sub']);
	});
	it('falls back to the key for an unnamed category and skips an unknown section', () => {
		const cats = [cat('x', { name: {}, section: 'gone' })];
		expect(crumbsFor('/c/x', settings, cats, 'en').map((c) => c.label)).toEqual(['Makers', 'x']);
	});
});

describe('crumbsArePage', () => {
	const at = (path: string, cats: Category[] = []) =>
		crumbsArePage(path, settings, crumbsFor(path, settings, cats, 'en'));

	it('is true on the home page, a list and a known category', () => {
		expect(at('/')).toBe(true);
		expect(at('/top')).toBe(true);
		expect(at('/categories')).toBe(true);
		expect(at('/c/a%20b', [cat('a b')])).toBe(true);
	});
	it('is false on a thread, and on pages the crumbs do not reach (only the forum)', () => {
		expect(at('/t/qa/abc', [cat('qa')])).toBe(false);
		expect(at('/search')).toBe(false);
		expect(at('/new')).toBe(false);
		expect(at('/u/alice')).toBe(false);
		expect(at('/c/unknown')).toBe(false);
	});
});
