import { describe, expect, it } from 'vitest';
import {
	LIST_URLS,
	MEMBER_MENU_LABELS,
	MEMBER_MENU_URLS,
	PAGE_LINK_LABELS,
	PAGE_URLS,
	forumPageLinks,
	homeListUrl,
	listUrl,
	listsFor,
	loginUrl,
	memberMenuLinks,
	navAt,
	pageAt,
	pageLinks
} from './nav';

const latestHome = { home: { default_view: 'latest' as const } };
const categoriesHome = { home: { default_view: 'categories' as const } };
const topHome = { home: { default_view: 'top' as const } };

describe('LIST_URLS', () => {
	it('maps every list and the categories index to its route', () => {
		expect(LIST_URLS).toEqual({
			latest: '/',
			following: '/following',
			saved: '/saved',
			top: '/top',
			categories: '/categories'
		});
	});

	it('holds internal paths only', () => {
		for (const url of Object.values(LIST_URLS)) expect(url.startsWith('/')).toBe(true);
	});
});

describe('homeListUrl', () => {
	it('is / when the home page shows Latest', () => {
		expect(homeListUrl(latestHome)).toBe('/');
	});

	it('is /latest when the home page shows the categories index', () => {
		expect(homeListUrl(categoriesHome)).toBe('/latest');
	});

	it('is /latest when the home page shows Top this week', () => {
		expect(homeListUrl(topHome)).toBe('/latest');
	});

	it('is / before the settings load', () => {
		expect(homeListUrl(null)).toBe('/');
		expect(homeListUrl(undefined)).toBe('/');
	});
});

describe('listUrl', () => {
	it('sends Latest home and the categories index to /categories by default', () => {
		expect(listUrl('latest', latestHome)).toBe('/');
		expect(listUrl('categories', latestHome)).toBe('/categories');
	});

	it('swaps them when the home page shows the categories index', () => {
		expect(listUrl('latest', categoriesHome)).toBe('/latest');
		expect(listUrl('categories', categoriesHome)).toBe('/');
	});

	it('keeps the other lists on their own routes', () => {
		for (const key of ['following', 'saved', 'top'] as const) {
			expect(listUrl(key, categoriesHome)).toBe(LIST_URLS[key]);
		}
	});
});

describe('listUrl with a Top home page', () => {
	it('puts Top at / and moves Latest and the categories index to their own routes', () => {
		expect(listUrl('top', topHome)).toBe('/');
		expect(listUrl('latest', topHome)).toBe('/latest');
		expect(listUrl('categories', topHome)).toBe('/categories');
		expect(listUrl('following', topHome)).toBe('/following');
		expect(listUrl('saved', topHome)).toBe('/saved');
	});

	it('keeps Top on /top when it is not home', () => {
		expect(listUrl('top', latestHome)).toBe('/top');
		expect(listUrl('top', categoriesHome)).toBe('/top');
	});
});

describe('navAt', () => {
	it('reads / as Top and keeps /latest as Latest under a Top home page', () => {
		expect(navAt('/', topHome)).toEqual({ list: 'top' });
		expect(navAt('/top', topHome)).toEqual({ list: 'top' });
		expect(navAt('/latest', topHome)).toEqual({ list: 'latest' });
	});

	it('reads the home page as the list it shows', () => {
		expect(navAt('/', latestHome)).toEqual({ list: 'latest' });
		expect(navAt('/', categoriesHome)).toEqual({ list: 'categories' });
		expect(navAt('/', null)).toEqual({ list: 'latest' });
	});

	it('knows every list route, whatever the home page shows', () => {
		expect(navAt('/latest', latestHome)).toEqual({ list: 'latest' });
		expect(navAt('/categories', categoriesHome)).toEqual({ list: 'categories' });
		expect(navAt('/following', latestHome)).toEqual({ list: 'following' });
		expect(navAt('/saved', latestHome)).toEqual({ list: 'saved' });
		expect(navAt('/top', latestHome)).toEqual({ list: 'top' });
		expect(navAt('/categories', latestHome)).toEqual({ list: 'categories' });
		expect(navAt('/top/', latestHome)).toEqual({ list: 'top' });
	});

	it('reads a category page as that category, decoded', () => {
		expect(navAt('/c/general', latestHome)).toEqual({ category: 'general' });
		expect(navAt(`/c/${encodeURIComponent('أسئلة')}`, latestHome)).toEqual({
			category: 'أسئلة'
		});
	});

	it('is null on pages that are not lists', () => {
		for (const p of [
			'/unread',
			'/t/general/abc',
			'/search',
			'/new',
			'/u/sara',
			'/notifications',
			'/login'
		]) {
			expect(navAt(p, latestHome)).toBeNull();
		}
		expect(navAt('/c/%E0%A4%A', latestHome)).toBeNull(); // malformed escape
	});
});

describe('listsFor', () => {
	it('gives members all four lists in rail order, Saved next to Following', () => {
		expect(listsFor(true)).toEqual(['latest', 'following', 'saved', 'top']);
	});

	it('gives visitors Latest and Top (no Following, no Saved)', () => {
		expect(listsFor(false)).toEqual(['latest', 'top']);
	});
});

describe('no Unanswered list', () => {
	it('has no route, so /unanswered is not a list page', () => {
		expect(Object.keys(LIST_URLS)).not.toContain('unanswered');
		expect(navAt('/unanswered', latestHome)).toBeNull();
	});
});

describe('loginUrl', () => {
	it('returns to the page you were on', () => {
		expect(loginUrl('/t/general/abc', '?page=2')).toBe(
			`/login?next=${encodeURIComponent('/t/general/abc?page=2')}`
		);
	});

	it('does not loop from the sign-in pages', () => {
		expect(loginUrl('/login', '?next=%2Ftop')).toBe('/login');
		expect(loginUrl('/register', '')).toBe('/login');
		expect(loginUrl('/reset', '')).toBe('/login');
	});
});

describe('page links', () => {
	it('routes each page link to its own page, with a label in its feature’s area', () => {
		expect(PAGE_URLS).toEqual({
			members: '/members',
			events: '/events',
			rules: '/rules',
			about: '/about'
		});
		expect(PAGE_LINK_LABELS).toEqual({
			members: 'members.nav',
			events: 'events.nav',
			rules: 'sitepages.rules',
			about: 'sitepages.about'
		});
	});

	it('lists Rules and About only once written, never in pageLinks', () => {
		const both = { pages: { rules: true, about: true }, features: { events: true } } as never;
		expect(forumPageLinks(both)).toEqual(['rules', 'about']);
		expect(forumPageLinks({ pages: { rules: false, about: true } } as never)).toEqual(['about']);
		// a forum from before the pages has no flags; settings still loading
		expect(forumPageLinks({} as never)).toEqual([]);
		expect(forumPageLinks(null)).toEqual([]);
		expect(pageLinks({ member: true, settings: both })).toEqual(['members', 'events']);
	});

	it('shows Members to signed-in members only', () => {
		expect(pageLinks({ member: true, settings: null })).toEqual(['members']);
		expect(pageLinks({ member: false, settings: null })).toEqual([]);
	});

	it('shows Events to everyone while the forum has them on', () => {
		const on = { features: { events: true } } as never;
		const off = { features: { events: false } } as never;
		expect(pageLinks({ member: true, settings: on })).toEqual(['members', 'events']);
		expect(pageLinks({ member: false, settings: on })).toEqual(['events']);
		expect(pageLinks({ member: true, settings: off })).toEqual(['members']);
		expect(pageLinks({ member: false, settings: undefined })).toEqual([]);
	});

	it('knows which page link a path is on', () => {
		expect(pageAt('/members')).toBe('members');
		expect(pageAt('/events')).toBe('events');
		expect(pageAt('/rules')).toBe('rules');
		expect(pageAt('/about/')).toBe('about');
		expect(pageAt('/members/')).toBe('members');
		expect(pageAt('/')).toBeNull();
		expect(pageAt('/members/x')).toBeNull();
	});

	it('leaves the list pages to navAt', () => {
		expect(navAt('/members', latestHome)).toBeNull();
	});
});

describe('member menu links', () => {
	it('routes What you missed to its page, with a label in its feature’s area', () => {
		expect(MEMBER_MENU_URLS).toEqual({ missed: '/missed' });
		expect(MEMBER_MENU_LABELS).toEqual({ missed: 'missed.menu' });
	});

	it('shows What you missed to signed-in members only', () => {
		expect(memberMenuLinks({ member: true })).toEqual(['missed']);
		expect(memberMenuLinks({ member: false })).toEqual([]);
	});

	it('is not a list page, and no Unread list', () => {
		expect(navAt('/missed', latestHome)).toBeNull();
		expect(Object.keys(LIST_URLS)).not.toContain('unread');
	});
});
