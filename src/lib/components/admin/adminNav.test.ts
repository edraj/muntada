import { describe, expect, it, vi } from 'vitest';
import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
import TagsIcon from '@lucide/svelte/icons/tags';
import UsersRoundIcon from '@lucide/svelte/icons/users-round';
import { ADMIN_LINKS, adminGate, adminLinksFor, isAdminActive, revealInRow } from './adminNav';

const keys = (links: { key: string }[]) => links.map((l) => l.key.replace('common.nav_', ''));

describe('ADMIN_LINKS', () => {
	it('lists the back office in rail order', () => {
		expect(keys([...ADMIN_LINKS])).toEqual([
			'dashboard',
			'users',
			'moderation',
			'categories',
			'post_types',
			'member_tags',
			'groups',
			'roles',
			'settings',
			'theme'
		]);
		expect(ADMIN_LINKS.map((l) => l.href)).toEqual([
			'/admin',
			'/admin/users',
			'/admin/moderation',
			'/admin/categories',
			'/admin/post-types',
			'/admin/tags',
			'/admin/groups',
			'/admin/roles',
			'/admin/settings',
			'/admin/theme'
		]);
	});

	it('gives Member tags and Groups their icons, for admins only', () => {
		const tags = ADMIN_LINKS.find((l) => l.href === '/admin/tags');
		const groups = ADMIN_LINKS.find((l) => l.href === '/admin/groups');
		expect(tags).toMatchObject({ key: 'common.nav_member_tags', icon: TagsIcon, staff: false });
		expect(groups).toMatchObject({ key: 'common.nav_groups', icon: UsersRoundIcon, staff: false });
	});

	it('Roles is admin-only, right after Groups', () => {
		const at = ADMIN_LINKS.findIndex((l) => l.href === '/admin/roles');
		expect(ADMIN_LINKS[at - 1]?.href).toBe('/admin/groups');
		expect(ADMIN_LINKS[at]).toEqual({
			href: '/admin/roles',
			key: 'common.nav_roles',
			icon: ShieldCheckIcon,
			staff: false
		});
		expect(adminLinksFor({ isAdmin: false, moderatesAny: true }).map((l) => l.href)).not.toContain(
			'/admin/roles'
		);
		expect(adminLinksFor({ isAdmin: true, moderatesAny: false }).map((l) => l.href)).toContain(
			'/admin/roles'
		);
	});

	it('gives every link an icon', () => {
		for (const l of ADMIN_LINKS) expect(l.icon, l.key).toBeTruthy();
	});
});

describe('adminLinksFor', () => {
	it('gives admins every link', () => {
		expect(adminLinksFor({ isAdmin: true, moderatesAny: true })).toEqual([...ADMIN_LINKS]);
	});

	it('a scoped moderator (moderatesAny, not admin) gets the Moderation link only', () => {
		expect(keys(adminLinksFor({ isAdmin: false, moderatesAny: true }))).toEqual(['moderation']);
	});

	it('gives members and visitors nothing', () => {
		expect(adminLinksFor({ isAdmin: false, moderatesAny: false })).toEqual([]);
	});
});

describe('isAdminActive', () => {
	it('marks the dashboard on itself only', () => {
		expect(isAdminActive('/admin', '/admin')).toBe(true);
		expect(isAdminActive('/admin/', '/admin')).toBe(true);
		expect(isAdminActive('/admin/users', '/admin')).toBe(false);
	});

	it('marks a section on itself and on the pages under it', () => {
		expect(isAdminActive('/admin/users', '/admin/users')).toBe(true);
		expect(isAdminActive('/admin/users/', '/admin/users')).toBe(true);
		expect(isAdminActive('/admin/moderation/queue', '/admin/moderation')).toBe(true);
	});

	it('does not mark a section on a sibling sharing its prefix', () => {
		expect(isAdminActive('/admin/settings-old', '/admin/settings')).toBe(false);
		expect(isAdminActive('/admin/theme', '/admin/settings')).toBe(false);
	});
});

describe('revealInRow', () => {
	const rect = (left: number, width: number) =>
		({ left, right: left + width, width, top: 0, bottom: 0, height: 0 }) as DOMRect;

	function setup(rowLeft: number, rowWidth: number, itemLeft: number, itemWidth: number) {
		const row = document.createElement('ul');
		const item = document.createElement('a');
		row.getBoundingClientRect = () => rect(rowLeft, rowWidth);
		item.getBoundingClientRect = () => rect(itemLeft, itemWidth);
		const scrollBy = vi.fn();
		row.scrollBy = scrollBy as unknown as typeof row.scrollBy;
		return { row, item, scrollBy };
	}

	it('leaves an item already in sight alone', () => {
		const { row, item, scrollBy } = setup(0, 375, 100, 80);
		revealInRow(row, item);
		expect(scrollBy).not.toHaveBeenCalled();
	});

	it('centres an item cut off at the end (scrolling right)', () => {
		const { row, item, scrollBy } = setup(0, 375, 340, 100);
		revealInRow(row, item);
		expect(scrollBy).toHaveBeenCalledWith({ left: 340 - (375 - 100) / 2 });
	});

	it('centres an item cut off at the start (scrolling left, as in RTL)', () => {
		const { row, item, scrollBy } = setup(0, 375, -200, 100);
		revealInRow(row, item);
		expect(scrollBy).toHaveBeenCalledWith({ left: -200 - (375 - 100) / 2 });
	});

	it('does nothing while the row is hidden', () => {
		const { row, item, scrollBy } = setup(0, 0, 0, 0);
		revealInRow(row, item);
		expect(scrollBy).not.toHaveBeenCalled();
	});
});

describe('adminGate', () => {
	const base = {
		signedIn: true,
		isAdmin: false,
		moderatesAny: false,
		forumLoaded: true,
		path: '/admin/moderation'
	};
	it('waits for the forum before turning away a person who may moderate through roles', () => {
		expect(adminGate({ ...base, forumLoaded: false })).toBe('wait');
		expect(adminGate({ ...base, moderatesAny: true, forumLoaded: true })).toBe('allow');
		expect(adminGate({ ...base, moderatesAny: false, forumLoaded: true })).toBe('home');
	});
	it('lets admins and built-in staff in without waiting', () => {
		expect(adminGate({ ...base, isAdmin: true, forumLoaded: false, path: '/admin/users' })).toBe(
			'allow'
		);
		expect(adminGate({ ...base, moderatesAny: true, forumLoaded: false })).toBe('allow');
	});
	it('keeps a moderator on the queue and sends visitors to sign in', () => {
		expect(adminGate({ ...base, moderatesAny: true, path: '/admin/users' })).toBe('moderation');
		expect(adminGate({ ...base, signedIn: false })).toBe('login');
	});
});
