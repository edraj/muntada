import { describe, expect, it } from 'vitest';
import type { Category, CustomRole, MemberGroup, MemberTag, PostType } from '$lib/model/types';
import {
	beforeKeyFor,
	blankCategory,
	blankGroup,
	blankMemberTag,
	blankPostType,
	categoryFamilies,
	categoryPage,
	editPath,
	groupPage,
	groupTags,
	inTagOrder,
	listBase,
	listPath,
	localName,
	newPath,
	otherName,
	placeBefore,
	postTypePage,
	readFrom,
	rolePage,
	rowId,
	sameSet,
	sortGroups,
	stepItem,
	tagPage,
	toggleTag
} from './adminLists';

const cat = (key: string, order: number, parent: string | null = null): Category => ({
	key,
	name: { en: key.toUpperCase() },
	description: {},
	icon: 'folder',
	color: '#0369a1',
	order,
	parent,
	post_types: ['discussion'],
	tier: 'pub'
});
const pt = (key: string): PostType => ({
	key,
	label: { en: key },
	icon: '',
	qa: false,
	fields: []
});
const keys = (families: { cat: Category }[][]) => families.map((f) => f.map((r) => r.cat.key));

describe('addresses', () => {
	it('gives each list its base', () => {
		expect(listBase('categories')).toBe('/admin/categories');
		expect(listBase('post-types')).toBe('/admin/post-types');
		expect(listBase('tags')).toBe('/admin/tags');
		expect(listBase('groups')).toBe('/admin/groups');
		expect(listBase('roles')).toBe('/admin/roles');
	});

	it('leaves the page out of page 1, and adds the row to scroll to', () => {
		expect(listPath('categories')).toBe('/admin/categories');
		expect(listPath('categories', 1)).toBe('/admin/categories');
		expect(listPath('categories', 3)).toBe('/admin/categories?page=3');
		expect(listPath('categories', 2, 'jobs')).toBe('/admin/categories?page=2#category-jobs');
		expect(listPath('post-types', 1, 'question')).toBe('/admin/post-types#post-type-question');
		expect(listPath('tags', 2, 'tsponsor1')).toBe('/admin/tags?page=2#tag-tsponsor1');
		expect(listPath('groups', 2, 'gmods0001')).toBe('/admin/groups?page=2#group-gmods0001');
		expect(listPath('roles', 2, 'rk3j9x2ab')).toBe('/admin/roles?page=2#role-rk3j9x2ab');
	});

	it('names rows after their list', () => {
		expect(rowId('categories', 'jobs')).toBe('category-jobs');
		expect(rowId('post-types', 'question')).toBe('post-type-question');
		expect(rowId('tags', 'mod')).toBe('tag-mod');
		expect(rowId('groups', 'gmods0001')).toBe('group-gmods0001');
		expect(rowId('roles', 'rk3j9x2ab')).toBe('role-rk3j9x2ab');
	});

	it('opens the form pages with the list page they came from', () => {
		expect(newPath('categories')).toBe('/admin/categories/new');
		expect(newPath('post-types', 2)).toBe('/admin/post-types/new?from=2');
		expect(editPath('categories', 'jobs')).toBe('/admin/categories/jobs');
		expect(editPath('categories', 'jobs', 4)).toBe('/admin/categories/jobs?from=4');
		expect(editPath('post-types', 'a b')).toBe('/admin/post-types/a%20b');
		expect(newPath('tags', 3)).toBe('/admin/tags/new?from=3');
		expect(editPath('tags', 'mod', 2)).toBe('/admin/tags/mod?from=2');
		expect(newPath('groups', 2)).toBe('/admin/groups/new?from=2');
		expect(editPath('groups', 'gmods0001')).toBe('/admin/groups/gmods0001');
		expect(newPath('roles', 2)).toBe('/admin/roles/new?from=2');
		expect(editPath('roles', 'rk3j9x2ab', 3)).toBe('/admin/roles/rk3j9x2ab?from=3');
	});

	it('reads the page a form came from, 1 without a usable one', () => {
		expect(readFrom(new URLSearchParams('from=3'))).toBe(3);
		expect(readFrom(new URLSearchParams(''))).toBe(1);
		expect(readFrom(new URLSearchParams('from=0'))).toBe(1);
		expect(readFrom(new URLSearchParams('from=x'))).toBe(1);
		// not held to the list's length: the list shows its last page then
		expect(readFrom(new URLSearchParams('from=500'))).toBe(500);
	});
});

describe('names', () => {
	it('shows the UI language, then the other one, then the key', () => {
		expect(localName({ en: 'Jobs', ar: 'وظائف' }, 'jobs', 'ar')).toBe('وظائف');
		expect(localName({ en: 'Jobs' }, 'jobs', 'ar')).toBe('Jobs');
		expect(localName({}, 'jobs', 'en')).toBe('jobs');
	});

	it('adds the other language only when it differs', () => {
		expect(otherName({ en: 'Jobs', ar: 'وظائف' }, 'jobs', 'en')).toBe('وظائف');
		expect(otherName({ en: 'Jobs', ar: 'وظائف' }, 'jobs', 'ar')).toBe('Jobs');
		expect(otherName({ en: 'Jobs', ar: 'Jobs' }, 'jobs', 'en')).toBe('');
		expect(otherName({ en: 'Jobs' }, 'jobs', 'ar')).toBe('');
	});
});

describe('categoryFamilies', () => {
	it('puts each top-level category before its sub-forums, each level by order', () => {
		const cats = [
			cat('b', 20),
			cat('a', 10),
			cat('b2', 20, 'b'),
			cat('b1', 10, 'b'),
			cat('a1', 10, 'a')
		];
		expect(keys(categoryFamilies(cats))).toEqual([
			['a', 'a1'],
			['b', 'b1', 'b2']
		]);
	});

	it('ties on order by key', () => {
		expect(keys(categoryFamilies([cat('z', 10), cat('m', 10)]))).toEqual([['m'], ['z']]);
	});

	it('shows an orphan, or its own parent, as top level', () => {
		const families = categoryFamilies([cat('a', 10), cat('lost', 5, 'gone'), cat('me', 30, 'me')]);
		expect(keys(families)).toEqual([['lost'], ['a'], ['me']]);
		expect(families.flat().every((r) => r.depth === 0)).toBe(true);
	});

	it('gives each row the categories it is reordered among', () => {
		const families = categoryFamilies([cat('a', 10), cat('b', 20), cat('b1', 10, 'b')]);
		const [a, b, b1] = families.flat();
		expect(a.siblings.map((c) => c.key)).toEqual(['a', 'b']);
		expect(b.siblings).toBe(a.siblings);
		expect(b1.depth).toBe(1);
		expect(b1.siblings.map((c) => c.key)).toEqual(['b1']);
	});

	it('finds the page of a category through its family', () => {
		const cats = Array.from({ length: 25 }, (_, i) => cat(`c${String(i).padStart(2, '0')}`, i));
		cats.push(cat('kid', 1, 'c21'));
		const families = categoryFamilies(cats);
		expect(categoryPage(families, 'c00')).toBe(1);
		expect(categoryPage(families, 'c19')).toBe(1);
		expect(categoryPage(families, 'c20')).toBe(2);
		expect(categoryPage(families, 'kid')).toBe(2);
		expect(categoryPage(families, 'unknown')).toBe(1);
	});
});

describe('blankCategory', () => {
	it('starts top level, after the others, with the first post type', () => {
		const c = blankCategory([cat('a', 10), cat('b', 40), cat('b1', 90, 'b')], [pt('qa'), pt('d')]);
		expect(c).toMatchObject({ key: '', parent: null, order: 50, post_types: ['qa'], tier: 'pub' });
	});

	it('works on an empty forum', () => {
		expect(blankCategory([], [])).toMatchObject({ order: 10, post_types: [] });
	});
});

describe('post types', () => {
	it('finds the page of a post type', () => {
		const types = Array.from({ length: 21 }, (_, i) => pt(`t${i}`));
		expect(postTypePage(types, 't0')).toBe(1);
		expect(postTypePage(types, 't19')).toBe(1);
		expect(postTypePage(types, 't20')).toBe(2);
		expect(postTypePage(types, 'nope')).toBe(1);
	});

	it('starts a new one empty', () => {
		expect(blankPostType()).toEqual({
			key: '',
			label: {},
			icon: 'message-square',
			qa: false,
			fields: []
		});
	});
});

describe('member tags', () => {
	const tag = (key: string): MemberTag => ({
		key,
		builtin: false,
		name: { en: key },
		color: '#7c3aed'
	});

	it('finds the page of a tag', () => {
		const tags = Array.from({ length: 23 }, (_, i) => tag(`t${i}`));
		expect(tagPage(tags, 't0')).toBe(1);
		expect(tagPage(tags, 't19')).toBe(1);
		expect(tagPage(tags, 't22')).toBe(2);
		expect(tagPage(tags, 'nope')).toBe(1);
	});

	it('starts a new one as a custom tag with no name and a colour', () => {
		expect(blankMemberTag('tabcd1234')).toEqual({
			key: 'tabcd1234',
			builtin: false,
			name: {},
			color: expect.stringMatching(/^#[0-9a-f]{6}$/)
		});
	});
});

describe('groups', () => {
	const grp = (key: string, name: MemberGroup['name']): MemberGroup => ({
		key,
		name,
		description: {},
		members: [],
		tags: [],
		role: null,
		custom_roles: []
	});
	const tag = (key: string, builtin = false): MemberTag => ({
		key,
		builtin,
		name: { en: key },
		color: '#7c3aed'
	});
	const order = [tag('admin', true), tag('mod', true), tag('t1'), tag('t2'), tag('t3')];

	it('sorts groups by their name in the UI language, then by key', () => {
		const groups = [
			grp('g3', { en: 'beta', ar: 'ب' }),
			grp('g1', { en: 'Alpha', ar: 'ج' }),
			grp('g2', { ar: 'أ' }), // no English name: sorted by its Arabic one in English
			grp('g0', { en: 'beta', ar: 'ب' })
		];
		const original = groups.map((g) => g.key);
		expect(sortGroups(groups, 'en').map((g) => g.key)).toEqual(['g1', 'g0', 'g3', 'g2']);
		expect(sortGroups(groups, 'ar').map((g) => g.key)).toEqual(['g2', 'g0', 'g3', 'g1']);
		expect(groups.map((g) => g.key)).toEqual(original); // a copy
	});

	it('finds the page of a group', () => {
		const groups = Array.from({ length: 21 }, (_, i) => grp(`g${i}`, {}));
		expect(groupPage(groups, 'g0')).toBe(1);
		expect(groupPage(groups, 'g19')).toBe(1);
		expect(groupPage(groups, 'g20')).toBe(2);
		expect(groupPage(groups, 'nope')).toBe(1);
	});

	it('starts a new one empty, with no role', () => {
		expect(blankGroup('gabcd1234')).toEqual({
			key: 'gabcd1234',
			name: {},
			description: {},
			members: [],
			tags: [],
			role: null,
			custom_roles: []
		});
	});

	it("lists a group's custom tags in settings order, without unknown keys or built-ins", () => {
		expect(groupTags(['t3', 'gone', 't1', 'mod'], order).map((t) => t.key)).toEqual(['t1', 't3']);
		expect(groupTags([], order)).toEqual([]);
	});

	it('puts tag keys in settings order, unknown keys last in the order they had', () => {
		expect(inTagOrder(['t3', 'x', 't1', 'y'], order)).toEqual(['t1', 't3', 'x', 'y']);
		const keys = ['t2', 't1'];
		expect(inTagOrder(keys, order)).toEqual(['t1', 't2']);
		expect(keys).toEqual(['t2', 't1']); // a copy
	});

	it('turns a tag on or off, keeping settings order and unknown keys (last)', () => {
		expect(toggleTag(['t3'], 't1', true, order)).toEqual(['t1', 't3']);
		expect(toggleTag(['t1', 't3'], 't1', true, order)).toEqual(['t1', 't3']);
		expect(toggleTag(['t1', 't3'], 't3', false, order)).toEqual(['t1']);
		expect(toggleTag(['gone', 't3'], 't2', true, order)).toEqual(['t2', 't3', 'gone']);
		// on and off again: the list it started from (in settings order)
		expect(toggleTag(toggleTag(['t1', 't3'], 't2', true, order), 't2', false, order)).toEqual([
			't1',
			't3'
		]);
	});
});

describe('roles', () => {
	it('finds the list page of a role, in settings order', () => {
		const roles = Array.from({ length: 25 }, (_, i): CustomRole => ({
			key: `r${String(i).padStart(8, '0')}`,
			name: {},
			description: {},
			powers: {},
			applied: {}
		}));
		expect(rolePage(roles, 'r00000000')).toBe(1);
		expect(rolePage(roles, 'r00000019')).toBe(1);
		expect(rolePage(roles, 'r00000020')).toBe(2);
		expect(rolePage(roles, 'nope')).toBe(1);
	});
});

describe('stepItem', () => {
	const items = ['a', 'b', 'c'].map((key) => ({ key }));
	const keys = (list: { key: string }[]) => list.map((i) => i.key);

	it('swaps an item with its neighbour, leaving the original alone', () => {
		expect(keys(stepItem(items, 'b', -1))).toEqual(['b', 'a', 'c']);
		expect(keys(stepItem(items, 'b', 1))).toEqual(['a', 'c', 'b']);
		expect(keys(items)).toEqual(['a', 'b', 'c']);
	});

	it('moves nothing at either end or for an unknown key', () => {
		expect(stepItem(items, 'a', -1)).toBe(items);
		expect(stepItem(items, 'c', 1)).toBe(items);
		expect(stepItem(items, 'zz', 1)).toBe(items);
	});
});

describe('beforeKeyFor', () => {
	const abc = ['a', 'b', 'c'];

	it('after the last one means the end', () => {
		expect(beforeKeyFor(abc, 'a', { key: 'c', after: true })).toBeNull();
	});
	it('before another one names it', () => {
		expect(beforeKeyFor(abc, 'c', { key: 'a', after: false })).toBe('a');
	});
	it('dropped on itself changes nothing', () => {
		expect(beforeKeyFor(abc, 'b', { key: 'b', after: false })).toBeUndefined();
		expect(beforeKeyFor(abc, 'b', { key: 'b', after: true })).toBeUndefined();
	});
	it('dropped at its own place changes nothing', () => {
		expect(beforeKeyFor(abc, 'a', { key: 'b', after: false })).toBeUndefined();
		expect(beforeKeyFor(abc, 'b', { key: 'a', after: true })).toBeUndefined();
		expect(beforeKeyFor(abc, 'c', { key: 'b', after: true })).toBeUndefined();
	});
	it('after a row skips the moved one when finding the next', () => {
		expect(beforeKeyFor(abc, 'c', { key: 'a', after: true })).toBe('b');
		expect(beforeKeyFor(abc, 'a', { key: 'b', after: true })).toBe('c');
	});
	it('after the last row of a page means before the next page’s first', () => {
		// page 1 shows a, b, c; page 2 shows d, e
		const all = ['a', 'b', 'c', 'd', 'e'];
		expect(beforeKeyFor(all, 'a', { key: 'c', after: true })).toBe('d');
		expect(placeBefore(all, (k) => k, 'a', 'd')).toEqual(['b', 'c', 'a', 'd', 'e']);
	});
});

describe('placeBefore', () => {
	const abc = ['a', 'b', 'c'];
	const id = (s: string) => s;

	it('moves before another', () => {
		expect(placeBefore(abc, id, 'c', 'a')).toEqual(['c', 'a', 'b']);
	});
	it('null moves to the end', () => {
		expect(placeBefore(abc, id, 'a', null)).toEqual(['b', 'c', 'a']);
	});
	it('an unknown key moves nothing', () => {
		expect(placeBefore(abc, id, 'zz', 'a')).toEqual(abc);
	});
});

describe('sameSet', () => {
	it('compares as sets (order and repeats ignored)', () => {
		expect(sameSet(['t1', 't2'], ['t2', 't1'])).toBe(true);
		expect(sameSet([], [])).toBe(true);
		expect(sameSet(['t1', 't1'], ['t1'])).toBe(true);
		expect(sameSet(['t1'], ['t1', 't2'])).toBe(false);
		expect(sameSet(['t1', 't3'], ['t1', 't2'])).toBe(false);
	});
});
