import { describe, expect, it } from 'vitest';
import { defaultSettings } from '$lib/model/defaults';
import type { Category } from '$lib/model/types';
import { contentLayout, layoutsForPage, layoutsInUse } from './resolve';

const cat = (key: string, o: Partial<Category> = {}): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: '',
	color: '',
	order: 0,
	parent: null,
	post_types: ['discussion'],
	tier: 'pub',
	section: null,
	layout: null,
	...o
});

describe('contentLayout', () => {
	it('uses the forum layout when nothing overrides it', () => {
		expect(contentLayout('default', cat('q'), [cat('q')])).toBe('default');
	});
	it('ignores an unknown override', () => {
		const q = cat('q', { layout: 'bogus' as never });
		expect(contentLayout('default', q, [q])).toBe('default');
	});
	it('outside a category, uses the forum layout', () => {
		expect(contentLayout('default', null, [])).toBe('default');
	});
	it("a category's own layout wins", () => {
		const q = cat('q', { layout: 'classic' });
		expect(contentLayout('default', q, [q])).toBe('classic');
	});
	it("a sub-category without its own takes its parent's", () => {
		const p = cat('help', { layout: 'classic' });
		const s = cat('rtl', { parent: 'help' });
		expect(contentLayout('default', s, [p, s])).toBe('classic');
	});
	it("a sub-category's own layout beats its parent's", () => {
		const p = cat('help', { layout: 'classic' });
		const s = cat('rtl', { parent: 'help', layout: 'default' });
		expect(contentLayout('classic', s, [p, s])).toBe('default');
	});
	it("a sub-category whose parent is missing takes the forum's", () => {
		const s = cat('rtl', { parent: 'gone' });
		expect(contentLayout('classic', s, [s])).toBe('classic');
	});
});

describe('the layouts to preload', () => {
	const settings = (layout: string) =>
		({
			...defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'daftar' }),
			layout
		}) as never;

	it("at boot: the forum's layout for the shell and index, and every category's own for the content", () => {
		const cats = [
			cat('a', { layout: 'classic' }),
			cat('b'),
			cat('c', { layout: 'classic' }),
			cat('d', { layout: 'bogus' as never })
		];
		expect(layoutsInUse(settings('default'), cats)).toEqual({
			forum: 'default',
			content: ['default', 'classic']
		});
		expect(layoutsInUse(settings('classic'), [cat('b')])).toEqual({
			forum: 'classic',
			content: ['classic']
		});
	});
	it("at boot: only the categories this reader can read, each with its parent's layout when it has none", () => {
		const staff = cat('staff', { layout: 'classic', tier: 'staff' });
		const open = cat('open');
		const readable = (c: Category) => c.tier !== 'staff';
		// a visitor downloads no Classic for a staff-only Classic category
		expect(layoutsInUse(settings('default'), [staff, open], readable)).toEqual({
			forum: 'default',
			content: ['default']
		});
		// staff do
		expect(layoutsInUse(settings('default'), [staff, open], () => true)).toEqual({
			forum: 'default',
			content: ['default', 'classic']
		});
		// a readable sub-category of an unreadable Classic parent draws in Classic
		const sub = cat('sub', { parent: 'staff' });
		expect(layoutsInUse(settings('default'), [staff, sub], readable)).toEqual({
			forum: 'default',
			content: ['default', 'classic']
		});
	});
	it('at boot without settings (not installed, or a failed read): Default', () => {
		expect(layoutsInUse(null, [])).toEqual({ forum: 'default', content: ['default'] });
	});
	it("for a page: the forum's for the shell and index, and its category's for the content", () => {
		const p = cat('help', { layout: 'classic' });
		const s = cat('rtl', { parent: 'help' });
		const d = settings('default');
		expect(layoutsForPage(d, null, [p, s])).toEqual({ forum: 'default', content: ['default'] });
		expect(layoutsForPage(d, 'rtl', [p, s])).toEqual({
			forum: 'default',
			content: ['default', 'classic']
		});
		expect(layoutsForPage(settings('classic'), 'help', [p, s])).toEqual({
			forum: 'classic',
			content: ['classic']
		});
		expect(layoutsForPage(d, 'gone', [p, s])).toEqual({ forum: 'default', content: ['default'] });
		expect(layoutsForPage(settings('bogus'), null, [])).toEqual({
			forum: 'default',
			content: ['default']
		});
	});
});

describe('contentLayout (the navigation snapshot)', () => {
	// With 'default' the only built key, the forum's layout is a stand-in value here: a result of
	// FORUM shows the category's own layout was found absent, 'default' that it was found set.
	const FORUM = 'forum-wide' as never;

	it("reads the category's own layout from the snapshot, not the live object", () => {
		const live = cat('q', { layout: 'default' });
		expect(contentLayout(FORUM, live, [cat('q')])).toBe(FORUM);
		expect(contentLayout(FORUM, cat('q'), [cat('q', { layout: 'default' })])).toBe('default');
	});
	it("reads the category's parent from the snapshot, not the live object", () => {
		const p = cat('help', { layout: 'default' });
		const live = cat('rtl', { parent: 'help' });
		expect(contentLayout(FORUM, live, [p, cat('rtl')])).toBe(FORUM);
	});
	it('uses the live object only for its key when the snapshot holds the category', () => {
		const read: PropertyKey[] = [];
		const live = new Proxy(cat('q', { layout: 'default', parent: 'p' }), {
			get(t, k, r) {
				read.push(k);
				return Reflect.get(t, k, r);
			}
		});
		contentLayout(FORUM, live, [cat('q')]);
		expect(read).toEqual(['key']);
	});
	it('falls back to the live object when the snapshot lacks the category', () => {
		expect(contentLayout(FORUM, cat('q', { layout: 'default' }), [])).toBe('default');
	});
});
