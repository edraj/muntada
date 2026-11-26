import { describe, expect, it } from 'vitest';
import { defaultSettings } from '$lib/model/defaults';
import type { Category, ForumSettings } from '$lib/model/types';
import {
	arrangementFor,
	homeList,
	listBeside,
	listId,
	THREAD_ROUTE,
	type PageAt
} from './arrangement';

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

const qa = cat('qa');
const board = cat('board', { layout: 'classic' });
const sub = cat('sub', { parent: 'board' });
const cats = [qa, board, sub];
const settings = (view: ForumSettings['home']['default_view'] = 'latest'): ForumSettings => {
	const s = defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'daftar' });
	return { ...s, home: { ...s.home, default_view: view } };
};

const at = (o: Partial<PageAt>): PageAt => ({
	routeId: '/(front)',
	pathname: '/',
	catParam: null,
	settings: settings(),
	categories: cats,
	forum: 'halqa',
	...o
});

describe('arrangementFor', () => {
	it('puts the lists in the list column', () => {
		expect(arrangementFor(at({}))).toEqual({
			kind: 'list',
			current: { list: 'latest', url: '/' }
		});
		expect(arrangementFor(at({ routeId: '/(front)/following', pathname: '/following' }))).toEqual({
			kind: 'list',
			current: { list: 'following', url: '/following' }
		});
		expect(arrangementFor(at({ routeId: '/(front)/top', pathname: '/top' }))).toEqual({
			kind: 'list',
			current: { list: 'top', url: '/top' }
		});
	});

	it("puts a category drawn in Halqa in the list column, another layout's in one pane", () => {
		expect(arrangementFor(at({ routeId: '/(front)/c/[cat]', pathname: '/c/qa' }))).toEqual({
			kind: 'list',
			current: { category: qa, url: '/c/qa' }
		});
		expect(arrangementFor(at({ pathname: '/c/board' })).kind).toBe('wide');
		// a sub-category takes its parent's layout
		expect(arrangementFor(at({ pathname: '/c/sub' })).kind).toBe('wide');
		expect(arrangementFor(at({ pathname: '/c/nope' })).kind).toBe('wide');
	});

	it('draws a thread in Halqa beside a list, and a thread of another layout in one pane', () => {
		expect(
			arrangementFor(at({ routeId: THREAD_ROUTE, pathname: '/t/qa/x', catParam: 'qa' }))
		).toEqual({ kind: 'thread' });
		expect(
			arrangementFor(at({ routeId: THREAD_ROUTE, pathname: '/t/board/x', catParam: 'board' })).kind
		).toBe('wide');
		// unknown yet: the forum's layout, as the thread page draws it
		expect(
			arrangementFor(at({ routeId: THREAD_ROUTE, pathname: '/t/x/y', catParam: 'x' })).kind
		).toBe('thread');
	});

	it('gives every other page one pane', () => {
		for (const pathname of [
			'/categories',
			'/saved',
			'/search',
			'/new',
			'/u/omar',
			'/notifications'
		])
			expect(arrangementFor(at({ routeId: '/(front)/x', pathname })).kind, pathname).toBe('wide');
		// the home page showing the categories index
		expect(arrangementFor(at({ settings: settings('categories') })).kind).toBe('wide');
	});

	it('follows the home page: Top at / and Latest at /latest', () => {
		const s = settings('top');
		expect(arrangementFor(at({ settings: s }))).toEqual({
			kind: 'list',
			current: { list: 'top', url: '/' }
		});
		expect(arrangementFor(at({ settings: s, pathname: '/latest' }))).toEqual({
			kind: 'list',
			current: { list: 'latest', url: '/latest' }
		});
	});
});

describe('listBeside', () => {
	const place = { settings: settings(), categories: cats, forum: 'halqa' as const };

	it('keeps the list the thread was opened from', () => {
		expect(listBeside('/top', place, false)).toEqual({ list: 'top', url: '/top' });
		expect(listBeside('/c/qa', place, false)).toEqual({ category: qa, url: '/c/qa' });
		expect(listBeside('/following', place, true)).toEqual({
			list: 'following',
			url: '/following'
		});
	});

	it('falls back to the home list otherwise', () => {
		expect(listBeside(null, place, true)).toEqual({ list: 'latest', url: '/' });
		expect(listBeside('/saved', place, true)).toEqual({ list: 'latest', url: '/' });
		expect(listBeside('/c/board', place, true)).toEqual({ list: 'latest', url: '/' });
		// Following is a member's: a visitor never gets it (ListPage would send them to sign in)
		expect(listBeside('/following', place, false)).toEqual({ list: 'latest', url: '/' });
		expect(listBeside(null, { ...place, settings: settings('top') }, true)).toEqual({
			list: 'top',
			url: '/'
		});
		expect(homeList(settings('categories'))).toEqual({ list: 'latest', url: '/latest' });
	});

	it('names each list apart', () => {
		expect(listId({ list: 'top', url: '/top' })).toBe('top');
		expect(listId({ category: qa, url: '/c/qa' })).toBe('c:qa');
	});
});
