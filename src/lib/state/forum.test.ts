import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { defaultSettings, starterCategories } from '$lib/model/defaults';
import type { Category, ForumRole } from '$lib/model/types';

const h = vi.hoisted(() => ({
	session: { role: 'anonymous' as ForumRole, roles: [] as string[] } as {
		role: ForumRole;
		roles: string[];
		readonly access: Access;
	},
	fetchForumEntry: vi.fn(),
	fetchCategories: vi.fn()
}));

vi.mock('./session.svelte', () => ({ session: h.session }));
vi.mock('$lib/forum/settings', () => ({
	fetchForumEntry: h.fetchForumEntry,
	fetchCategories: h.fetchCategories
}));

import { accessFor, type Access } from '$lib/model/access';
import { setLiveCoverage } from './cache.svelte';
import { forum } from './forum.svelte';

// As the session works it out: the role, the account's custom roles, the forum's definitions,
// categories and sign-in rule.
Object.defineProperty(h.session, 'access', {
	get: () =>
		accessFor({
			space: 'montada',
			role: h.session.role,
			accountRoles: h.session.roles,
			customRoles: forum.settings?.custom_roles ?? [],
			categories: forum.categories,
			requireLogin: forum.settings?.access.require_login_to_read ?? true
		})
});

const settings = () => defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'ocean' });
const cat = (key: string, tier: Category['tier'], order: number, parent: string | null = null) => ({
	...starterCategories()[0],
	key,
	tier,
	order,
	parent
});

beforeEach(() => {
	vi.clearAllMocks();
	h.session.role = 'anonymous';
	h.session.roles = [];
});

describe('forum.load', () => {
	it('marks the forum not installed when the settings entry is missing', async () => {
		h.fetchForumEntry.mockResolvedValue(null);
		h.fetchCategories.mockRejectedValue(new Error('no such subpath'));
		await forum.load();
		expect(forum.installed).toBe(false);
		expect(forum.settings).toBeNull();
		expect(forum.categories).toEqual([]);
	});

	it('loads settings, brand URLs and categories', async () => {
		h.fetchForumEntry.mockResolvedValue({
			settings: settings(),
			logo: 'L',
			favicon: null,
			auth_background: 'B',
			app_icon: 'I'
		});
		h.fetchCategories.mockResolvedValue(starterCategories());
		await forum.load();
		expect(forum.installed).toBe(true);
		expect(forum.logo).toBe('L');
		expect(forum.authBackground).toBe('B');
		expect(forum.appIcon).toBe('I');
		expect(forum.category('qa')?.tier).toBe('pub');
	});

	it('a failed reload rejects and keeps what the last load found: installed never goes back to unknown', async () => {
		// the admin layout's gate (adminGate) waits only while `installed` is null, which the root
		// layout never shows a page in: boot fails (its Retry page) when the first load does
		h.fetchForumEntry.mockResolvedValue({
			settings: settings(),
			logo: null,
			favicon: null,
			auth_background: null,
			app_icon: null
		});
		h.fetchCategories.mockResolvedValue(starterCategories());
		await forum.load();
		expect(forum.installed).toBe(true);
		h.fetchForumEntry.mockRejectedValue(new Error('offline'));
		await expect(forum.load()).rejects.toThrow('offline');
		expect(forum.installed).toBe(true);
		expect(forum.categories.length).toBe(starterCategories().length);
		h.fetchForumEntry.mockResolvedValue({
			settings: settings(),
			logo: null,
			favicon: null,
			auth_background: null,
			app_icon: null
		});
		h.fetchCategories.mockRejectedValue(new Error('offline'));
		await expect(forum.load()).rejects.toThrow('offline');
		expect(forum.installed).toBe(true);
	});

	it('shares one load between concurrent callers and reruns once for late callers', async () => {
		let release!: () => void;
		h.fetchForumEntry.mockImplementation(
			() =>
				new Promise((r) => {
					release = () =>
						r({
							settings: settings(),
							logo: null,
							favicon: null,
							auth_background: null,
							app_icon: null
						});
				})
		);
		h.fetchCategories.mockResolvedValue([]);
		const a = forum.load();
		const b = forum.load();
		const c = forum.load();
		expect(b).toBe(a);
		expect(c).toBe(a);
		release();
		await vi.waitFor(() => expect(h.fetchForumEntry).toHaveBeenCalledTimes(2));
		release();
		await a;
		expect(h.fetchForumEntry).toHaveBeenCalledTimes(2);
	});
});

// B-I3 / LIVE-1: no live event announces settings or category changes (dmart keeps one
// subscription per user, spent on the inbox), so the store refreshes itself when it is older
// than 30 s and the window regains focus or becomes visible.
describe('forum.revalidate', () => {
	beforeEach(async () => {
		vi.useFakeTimers();
		h.fetchForumEntry.mockResolvedValue({
			settings: settings(),
			logo: null,
			favicon: null,
			auth_background: null,
			app_icon: null
		});
		h.fetchCategories.mockResolvedValue([]);
		await forum.load();
		h.fetchForumEntry.mockClear();
	});
	afterEach(() => {
		setLiveCoverage(() => false);
		vi.useRealTimers();
	});

	it('reloads on focus once the settings are older than 30 s, not before', async () => {
		await vi.advanceTimersByTimeAsync(29_000);
		window.dispatchEvent(new Event('focus'));
		await vi.advanceTimersByTimeAsync(0);
		expect(h.fetchForumEntry).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(2_000);
		window.dispatchEvent(new Event('focus'));
		window.dispatchEvent(new Event('focus')); // one reload, not two
		await vi.advanceTimersByTimeAsync(0);
		expect(h.fetchForumEntry).toHaveBeenCalledTimes(1);

		window.dispatchEvent(new Event('focus')); // fresh again
		await vi.advanceTimersByTimeAsync(0);
		expect(h.fetchForumEntry).toHaveBeenCalledTimes(1);
	});

	it('does not reload by age while live events cover settings and categories', async () => {
		setLiveCoverage((sp) => sp === '/settings' || sp === '/categories');
		await vi.advanceTimersByTimeAsync(60_000);
		forum.revalidate();
		await vi.advanceTimersByTimeAsync(0);
		expect(h.fetchForumEntry).not.toHaveBeenCalled();
	});

	it('a failed reload is logged, not thrown', async () => {
		const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
		h.fetchForumEntry.mockRejectedValueOnce(new Error('offline'));
		await vi.advanceTimersByTimeAsync(31_000);
		forum.revalidate();
		await vi.advanceTimersByTimeAsync(0);
		expect(h.fetchForumEntry).toHaveBeenCalledTimes(1);
		expect(forum.installed).toBe(true); // the last good settings stay
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});

describe('forum.visibleCategories', () => {
	beforeEach(async () => {
		h.fetchForumEntry.mockResolvedValue({
			settings: settings(),
			logo: null,
			favicon: null,
			auth_background: null,
			app_icon: null
		});
		h.fetchCategories.mockResolvedValue([
			cat('kids', 'pub', 1, 'general'),
			cat('staffroom', 'staff', 0),
			cat('general', 'pub', 5),
			cat('members', 'mem', 2),
			cat('news', 'pubstaff', 1)
		]);
		await forum.load();
	});

	it('shows anonymous visitors only public tiers, parents before children, by order', () => {
		expect(forum.visibleCategories().map((c) => c.key)).toEqual(['news', 'general', 'kids']);
	});

	it('adds member tiers for members and everything for staff', () => {
		h.session.role = 'member';
		expect(forum.visibleCategories().map((c) => c.key)).toEqual([
			'news',
			'members',
			'general',
			'kids'
		]);
		h.session.role = 'moderator';
		expect(forum.visibleCategories().map((c) => c.key)[0]).toBe('staffroom');
	});

	it('adds a private category its reader holds a role for, in tree order', async () => {
		const s = settings();
		s.custom_roles = [
			{
				key: 'ra0000000',
				name: { en: 'Founders' },
				description: {},
				powers: { vault: 'read' },
				applied: { vault: 'read' }
			}
		];
		h.fetchForumEntry.mockResolvedValue({
			settings: s,
			logo: null,
			favicon: null,
			auth_background: null,
			app_icon: null
		});
		h.fetchCategories.mockResolvedValue([
			cat('general', 'pub', 5),
			cat('vault', 'priv', 3),
			cat('vaultkid', 'priv', 1, 'vault')
		]);
		await forum.load();
		h.session.role = 'member';
		expect(forum.visibleCategories().map((c) => c.key)).toEqual(['general']);
		h.session.roles = ['montada_member', 'montada_cr_ra0000000'];
		expect(forum.visibleCategories().map((c) => c.key)).toEqual(['vault', 'general']);
		h.session.role = 'admin';
		h.session.roles = [];
		expect(forum.visibleCategories().map((c) => c.key)).toEqual(['vault', 'vaultkid', 'general']);
	});

	it('shows nothing to anonymous visitors under require-login', async () => {
		const s = settings();
		s.access.require_login_to_read = true;
		h.fetchForumEntry.mockResolvedValue({
			settings: s,
			logo: null,
			favicon: null,
			auth_background: null,
			app_icon: null
		});
		await forum.load();
		expect(forum.visibleCategories()).toEqual([]);
	});
});

describe('forum.postTypesFor', () => {
	it('limits post types to the category list, in settings order', async () => {
		h.fetchForumEntry.mockResolvedValue({
			settings: settings(),
			logo: null,
			favicon: null,
			auth_background: null,
			app_icon: null
		});
		h.fetchCategories.mockResolvedValue([]);
		await forum.load();
		const c = { ...cat('x', 'pub', 1), post_types: ['question', 'discussion'] };
		expect(forum.postTypesFor(c).map((p) => p.key)).toEqual(['discussion', 'question']);
		expect(forum.postTypesFor({ ...c, post_types: [] })).toHaveLength(3);
	});
});
