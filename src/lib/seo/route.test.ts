import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultSettings, starterCategories } from '$lib/model/defaults';
import { threadUrl, userUrl } from '$lib/model/paths';
import { TIER_KEYS, TIERS } from '$lib/model/tiers';
import type { Category, ForumSettings, Thread } from '$lib/model/types';
import { SPOILER_MASK as APP_SPOILER_MASK } from '$lib/spoilers';
import {
	PUBLIC_TIERS,
	SPOILER_MASK,
	robotsTxt,
	threadPath,
	userPagePath,
	type HeadModel
} from './head';
import type { SeoPage } from './page.svelte';
import { routeFeed, routeHead, type RouteHeadInput } from './route';

const settings = (over: Partial<ForumSettings> = {}): ForumSettings => ({
	...defaultSettings({ name: { en: 'Montada', ar: 'منتدى' }, locale: 'en', preset: 'ocean' }),
	tagline: { en: 'Talk about things', ar: 'تحدث' },
	...over
});

const cats: Category[] = [
	...starterCategories(),
	{ ...starterCategories()[0], key: 'lounge', name: { en: 'Lounge' }, tier: 'mem', order: 9 },
	{
		...starterCategories()[0],
		key: 'baking',
		name: { en: 'Baking', ar: 'خبز' },
		description: {},
		parent: 'general',
		order: 10
	}
];

const T: Record<string, string> = {
	'pages.not_found_title': 'Page not found',
	'pages.tag_title': '#{tag}',
	'shell.list_latest': 'Latest',
	'shell.list_top': 'Top this week',
	'shell.categories': 'Categories',
	'common.search': 'Search',
	'common.new_thread': 'New thread',
	'common.admin_title': 'Administration',
	'common.sign_in': 'Sign in',
	'seo.setup': 'Set up the forum',
	'members.title': 'Members',
	'missed.title': 'What you missed',
	'events.title': 'Events',
	'sitepages.rules_title': 'Forum rules',
	'sitepages.about_title': 'About this forum'
};
const t = (key: string, values?: Record<string, string>) =>
	(T[key] ?? key).replace(/\{(\w+)\}/g, (_m, k: string) => values?.[k] ?? '');

function input(over: Partial<RouteHeadInput>): RouteHeadInput {
	return {
		origin: 'https://forum.example',
		path: '/',
		routeId: '/(front)',
		params: {},
		error: false,
		locale: 'en',
		settings: settings(),
		categories: cats,
		image: null,
		page: null,
		t,
		...over
	};
}

const thread: Thread = {
	uuid: 'u-1',
	ref: { subpath: '/c/pub/general', shortname: 'abc' },
	shortname: 'abc',
	tier: 'pub',
	category: 'general',
	postType: 'discussion',
	owner: 'alice',
	createdAt: new Date('2026-12-01T10:00:00.000Z'),
	updatedAt: new Date('2026-12-01T10:00:00.000Z'),
	body: {
		title: 'Hello',
		body: 'The **opening** post.',
		tags: ['x'],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: null,
		poll: null,
		fields: {}
	}
};

const threadPage = (over: Partial<Extract<SeoPage, { kind: 'thread' }>> = {}): SeoPage => ({
	kind: 'thread',
	path: '/t/general/abc',
	thread,
	missing: false,
	comments: 2,
	author: 'Alice',
	...over
});

const at = (path: string, routeId: string, params: Record<string, string> = {}) => ({
	path,
	routeId,
	params
});

const robots = (h: HeadModel | null) => h?.meta.find((m) => m.name === 'robots')?.content ?? null;
const types = (h: HeadModel | null) => h?.jsonLd.map((x) => x['@type']) ?? [];

describe('routeHead', () => {
	it('waits for the settings, then shows only the name until the strings load', () => {
		expect(routeHead(input({ settings: null }))).toBeNull();
		const h = routeHead(input({ t: null, ...at('/admin', '/admin') }));
		expect(h?.title).toBe('Montada');
		expect(h?.meta).toEqual([]);
		expect(h?.jsonLd).toEqual([]);
	});

	it('home: indexed, WebSite, in the reader language', () => {
		const h = routeHead(input({}));
		expect(h?.title).toBe('Montada');
		expect(h?.description).toBe('Talk about things');
		expect(h?.canonical).toBe('https://forum.example/');
		expect(robots(h)).toBeNull();
		expect(types(h)).toEqual(['WebSite']);
		expect(routeHead(input({ locale: 'ar' }))?.title).toBe('منتدى');
	});

	it('a list the home page shows points its canonical at the home page', () => {
		const latest = routeHead(input(at('/latest', '/(front)/latest')));
		expect(latest?.title).toBe('Latest · Montada');
		expect(latest?.canonical).toBe('https://forum.example/');
		const top = routeHead(input(at('/top', '/(front)/top')));
		expect(top?.canonical).toBe('https://forum.example/top');
	});

	it('a category: its name, description, trail; noindex when visitors cannot read it', () => {
		const h = routeHead(input(at('/c/baking', '/(front)/c/[cat]', { cat: 'baking' })));
		expect(h?.title).toBe('Baking · Montada');
		expect(h?.description).toBe('Talk about things');
		expect(h?.canonical).toBe('https://forum.example/c/baking');
		const trail = h?.jsonLd[0] as { itemListElement: { name: string }[] };
		expect(trail.itemListElement.map((x) => x.name)).toEqual(['Montada', 'General', 'Baking']);

		const lounge = routeHead(input(at('/c/lounge', '/(front)/c/[cat]', { cat: 'lounge' })));
		expect(robots(lounge)).toBe('noindex');
		expect(lounge?.canonical).toBeNull();
		expect(lounge?.jsonLd).toEqual([]);

		const none = routeHead(input(at('/c/nope', '/(front)/c/[cat]', { cat: 'nope' })));
		expect(none?.title).toBe('Page not found · Montada');
		expect(robots(none)).toBe('noindex');
	});

	it('a thread: "Thread · Category · Forum", excerpt, canonical, posting and trail', () => {
		const h = routeHead(
			input({
				...at('/t/general/abc', '/(front)/t/[cat]/[thread]', { cat: 'general', thread: 'abc' }),
				page: threadPage()
			})
		);
		expect(h?.title).toBe('Hello · General · Montada');
		expect(h?.description).toBe('The opening post.');
		expect(h?.canonical).toBe('https://forum.example/t/general/abc');
		expect(types(h)).toEqual(['DiscussionForumPosting', 'BreadcrumbList']);
		expect(h?.jsonLd[0]).toMatchObject({
			headline: 'Hello',
			author: { name: 'Alice', url: 'https://forum.example/u/alice' },
			datePublished: '2026-12-01T10:00:00.000Z',
			dateModified: '2026-12-01T10:00:00.000Z',
			commentCount: 2,
			keywords: 'x'
		});
	});

	it('a thread while it loads: the category, at the thread address; what another page published is ignored', () => {
		const route = at('/t/general/abc', '/(front)/t/[cat]/[thread]', {
			cat: 'general',
			thread: 'abc'
		});
		const loading = routeHead(input({ ...route, page: threadPage({ thread: null }) }));
		expect(loading?.title).toBe('General · Montada');
		expect(loading?.canonical).toBe('https://forum.example/t/general/abc');
		expect(loading?.jsonLd).toEqual([]);
		const stale = routeHead(input({ ...route, page: threadPage({ path: '/t/general/other' }) }));
		expect(stale?.title).toBe('General · Montada');
	});

	it('a missing or deleted thread, or one visitors cannot read: noindex', () => {
		const route = at('/t/general/abc', '/(front)/t/[cat]/[thread]', {
			cat: 'general',
			thread: 'abc'
		});
		const missing = routeHead(
			input({ ...route, page: threadPage({ thread: null, missing: true }) })
		);
		expect(missing?.title).toBe('Page not found · Montada');
		expect(robots(missing)).toBe('noindex');

		const members = routeHead(
			input({
				...at('/t/lounge/abc', '/(front)/t/[cat]/[thread]', { cat: 'lounge', thread: 'abc' }),
				page: threadPage({ path: '/t/lounge/abc', thread: { ...thread, category: 'lounge' } })
			})
		);
		expect(members?.title).toBe('Hello · Lounge · Montada');
		expect(robots(members)).toBe('noindex');
		expect(members?.jsonLd).toEqual([]);
	});

	it('the home page and a public category name their feed once the site serves feeds', () => {
		const alternates = (h: HeadModel | null) => h?.links.filter((l) => l.rel === 'alternate');
		const home = input({});
		const baking = input(at('/c/baking', '/(front)/c/[cat]', { cat: 'baking' }));
		const lounge = input(at('/c/lounge', '/(front)/c/[cat]', { cat: 'lounge' }));
		const latest = input(at('/latest', '/(front)/latest'));
		const thread = input({
			...at('/t/general/abc', '/(front)/t/[cat]/[thread]', { cat: 'general', thread: 'abc' }),
			page: threadPage()
		});
		// not known to be served: none
		for (const i of [home, baking]) expect(alternates(routeHead(i)), i.path).toEqual([]);
		expect(alternates(routeHead({ ...home, feeds: true }))).toEqual([
			{
				rel: 'alternate',
				type: 'application/rss+xml',
				title: 'Montada',
				href: 'https://forum.example/feed.xml'
			}
		]);
		expect(alternates(routeHead({ ...baking, feeds: true }))).toEqual([
			{
				rel: 'alternate',
				type: 'application/rss+xml',
				title: 'Baking · Montada',
				href: 'https://forum.example/c/baking/feed.xml'
			}
		]);
		// members-only categories have no feed; other pages name none
		for (const i of [lounge, latest, thread]) {
			expect(alternates(routeHead({ ...i, feeds: true })), i.path).toEqual([]);
		}

		// which pages ask whether feeds are served
		expect(routeFeed(home)).toBe('/feed.xml');
		expect(routeFeed(baking)).toBe('/c/baking/feed.xml');
		for (const i of [lounge, latest, thread, { ...home, error: true }]) {
			expect(routeFeed(i), i.path).toBeNull();
		}
		expect(routeFeed(input(at('/c/nope', '/(front)/c/[cat]', { cat: 'nope' })))).toBeNull();
		expect(routeFeed({ ...home, settings: null })).toBeNull();
		const closed = settings({ access: { require_login_to_read: true, signup: 'open' } });
		for (const i of [home, baking]) {
			expect(routeFeed({ ...i, settings: closed }), i.path).toBeNull();
			expect(alternates(routeHead({ ...i, settings: closed, feeds: true })), i.path).toEqual([]);
		}
	});

	it('everything is noindex while the forum requires sign-in', () => {
		const closed = settings({ access: { require_login_to_read: true, signup: 'open' } });
		for (const r of [
			at('/', '/(front)'),
			at('/c/general', '/(front)/c/[cat]', { cat: 'general' }),
			at('/tag/x', '/(front)/tag/[tag]', { tag: 'x' })
		]) {
			expect(robots(routeHead(input({ ...r, settings: closed }))), r.path).toBe('noindex');
		}
		const h = routeHead(
			input({
				...at('/t/general/abc', '/(front)/t/[cat]/[thread]', { cat: 'general', thread: 'abc' }),
				settings: closed,
				page: threadPage()
			})
		);
		expect(robots(h)).toBe('noindex');
	});

	it('private pages, profiles and errors: noindex with their own title', () => {
		const cases: [ReturnType<typeof at>, string][] = [
			[at('/admin/users', '/admin/users'), 'Administration · Montada'],
			[at('/setup', '/setup'), 'Set up the forum · Montada'],
			[at('/login', '/(auth)/login'), 'Sign in · Montada'],
			[at('/search', '/(front)/search'), 'Search · Montada'],
			[at('/new', '/(front)/new'), 'New thread · Montada'],
			[at('/members', '/(front)/members'), 'Members · Montada'],
			[at('/missed', '/(front)/missed'), 'What you missed · Montada'],
			[at('/u/alice', '/(front)/u/[user]', { user: 'alice' }), 'alice · Montada']
		];
		for (const [r, title] of cases) {
			const h = routeHead(input(r));
			expect(h?.title, r.path).toBe(title);
			expect(robots(h), r.path).toBe('noindex');
		}
		const named = routeHead(
			input({
				...at('/u/alice', '/(front)/u/[user]', { user: 'alice' }),
				page: { kind: 'profile', path: '/u/alice', name: 'Alice A.' }
			})
		);
		expect(named?.title).toBe('Alice A. · Montada');
		expect(robots(routeHead(input({ error: true })))).toBe('noindex');
		expect(robots(routeHead(input({ routeId: null, path: '/nowhere' })))).toBe('noindex');
	});

	it('the events page has its own title and is indexable while the forum is open', () => {
		const h = routeHead(input(at('/events', '/(front)/events')));
		expect(h?.title).toBe('Events · Montada');
		expect(robots(h)).not.toBe('noindex');
	});

	it('the Rules and About pages: their title and text, indexable once written and the forum open', () => {
		const written = settings({ pages: { rules: true, about: true } });
		const page = (path: string, text: string | null, missing = false): SeoPage => ({
			kind: 'forumpage',
			path,
			text,
			missing
		});
		const rules = routeHead(
			input({
				...at('/rules', '/(front)/rules'),
				settings: written,
				page: page('/rules', '## Be kind\n\nNo **spam**.')
			})
		);
		expect(rules?.title).toBe('Forum rules · Montada');
		expect(rules?.description).toBe('Be kind No spam.');
		expect(rules?.canonical).toBe('https://forum.example/rules');
		expect(robots(rules)).toBeNull();
		const about = routeHead(
			input({ ...at('/about', '/(front)/about'), settings: written, page: page('/about', 'Hi') })
		);
		expect(about?.title).toBe('About this forum · Montada');
		expect(about?.canonical).toBe('https://forum.example/about');

		// while it loads: the title, indexable as far as the settings know; another page's is ignored
		const loading = routeHead(
			input({ ...at('/rules', '/(front)/rules'), settings: written, page: page('/about', 'Hi') })
		);
		expect(loading?.title).toBe('Forum rules · Montada');
		expect(robots(loading)).toBeNull();
		expect(robots(routeHead(input(at('/rules', '/(front)/rules'))))).toBe('noindex');

		// not written, or the forum requires sign-in: noindex
		const missing = routeHead(
			input({ ...at('/rules', '/(front)/rules'), page: page('/rules', null, true) })
		);
		expect(missing?.title).toBe('Page not found · Montada');
		expect(robots(missing)).toBe('noindex');
		const closed = settings({
			pages: { rules: true, about: true },
			access: { require_login_to_read: true, signup: 'open' }
		});
		expect(
			robots(
				routeHead(
					input({
						...at('/rules', '/(front)/rules'),
						settings: closed,
						page: page('/rules', 'Be kind')
					})
				)
			)
		).toBe('noindex');
	});

	it('a tag page shows the tag; one the tag rule refuses is noindex', () => {
		const h = routeHead(input(at('/tag/%D8%AA', '/(front)/tag/[tag]', { tag: 'ت' })));
		expect(h?.title).toBe('#ت · Montada');
		expect(h?.canonical).toBe('https://forum.example/tag/%D8%AA');
		expect(robots(h)).toBeNull();
		for (const tag of ['', 'c++', '-x', 'a'.repeat(200)]) {
			const bad = routeHead(
				input(at(`/tag/${encodeURIComponent(tag)}`, '/(front)/tag/[tag]', { tag }))
			);
			expect(robots(bad), tag).toBe('noindex');
			expect(bad?.canonical, tag).toBeNull();
		}
	});
});

describe('the generator and the app agree', () => {
	it('on which tiers visitors read', () => {
		expect([...PUBLIC_TIERS].sort()).toEqual(
			TIER_KEYS.filter((k) => TIERS[k].read === 'public').sort()
		);
	});

	it('on addresses and the spoiler mask', () => {
		for (const [c, s] of [
			['general', 'abc'],
			['عام', 'موضوع_1']
		]) {
			expect(threadPath(c, s)).toBe(threadUrl({ category: c, shortname: s }));
		}
		expect(userPagePath('سعيد_1')).toBe(userUrl('سعيد_1'));
		expect(SPOILER_MASK).toBe(APP_SPOILER_MASK);
	});

	it('on the fallback robots.txt', () => {
		const file = readFileSync(resolve(import.meta.dirname, '../../../static/robots.txt'), 'utf8');
		expect(file.replace(/^#.*\n/gm, '')).toBe(robotsTxt());
	});
});
