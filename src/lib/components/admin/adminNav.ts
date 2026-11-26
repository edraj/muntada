import type { ResolvedPathname } from '$app/types';
import FlagIcon from '@lucide/svelte/icons/flag';
import FolderTreeIcon from '@lucide/svelte/icons/folder-tree';
import LayoutDashboardIcon from '@lucide/svelte/icons/layout-dashboard';
import PaletteIcon from '@lucide/svelte/icons/palette';
import SettingsIcon from '@lucide/svelte/icons/settings';
import ShapesIcon from '@lucide/svelte/icons/shapes';
import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
import TagsIcon from '@lucide/svelte/icons/tags';
import UsersIcon from '@lucide/svelte/icons/users';
import UsersRoundIcon from '@lucide/svelte/icons/users-round';
import { href } from '$lib/nav';

/** A back-office link: its address, its label's i18n key, its icon, and whether moderators see it. */
export interface AdminLink {
	href: ResolvedPathname;
	key: string;
	icon: typeof LayoutDashboardIcon;
	/** Open to moderators; every other admin route is admin-only. */
	staff: boolean;
}

/** The back office's links, in rail order. */
export const ADMIN_LINKS: readonly AdminLink[] = [
	{ href: href('/admin'), key: 'common.nav_dashboard', icon: LayoutDashboardIcon, staff: false },
	{ href: href('/admin/users'), key: 'common.nav_users', icon: UsersIcon, staff: false },
	{ href: href('/admin/moderation'), key: 'common.nav_moderation', icon: FlagIcon, staff: true },
	{
		href: href('/admin/categories'),
		key: 'common.nav_categories',
		icon: FolderTreeIcon,
		staff: false
	},
	{ href: href('/admin/post-types'), key: 'common.nav_post_types', icon: ShapesIcon, staff: false },
	{ href: href('/admin/tags'), key: 'common.nav_member_tags', icon: TagsIcon, staff: false },
	{ href: href('/admin/groups'), key: 'common.nav_groups', icon: UsersRoundIcon, staff: false },
	{ href: href('/admin/roles'), key: 'common.nav_roles', icon: ShieldCheckIcon, staff: false },
	{ href: href('/admin/settings'), key: 'common.nav_settings', icon: SettingsIcon, staff: false },
	{ href: href('/admin/theme'), key: 'common.nav_theme', icon: PaletteIcon, staff: false }
];

/**
 * The links a user may open: all of them for admins, the staff ones (the Moderation queue) for
 * anyone who moderates somewhere (`access.moderatesAny`: built-in moderators and custom roles).
 */
export function adminLinksFor(role: { isAdmin: boolean; moderatesAny: boolean }): AdminLink[] {
	return ADMIN_LINKS.filter((l) => role.isAdmin || (l.staff && role.moderatesAny));
}

/**
 * What the admin layout does with a visitor. A role-only moderator's `moderatesAny` is false
 * until the forum's categories have loaded, so a person who doesn't (yet) moderate waits for
 * the forum before being turned away. That wait can't hang on a failed load: the root layout
 * shows no page until boot's forum load succeeded (a failed one shows its Retry page instead),
 * and a later failed reload keeps `forum.installed` as it was (forum.svelte.ts), so the admin
 * layout always passes `forumLoaded` true; `wait` only guards a page shown before that.
 */
export function adminGate(i: {
	signedIn: boolean;
	isAdmin: boolean;
	moderatesAny: boolean;
	forumLoaded: boolean;
	path: string;
}): 'allow' | 'wait' | 'login' | 'home' | 'moderation' {
	if (!i.signedIn) return 'login';
	if (i.isAdmin) return 'allow';
	if (!i.moderatesAny) return i.forumLoaded ? 'home' : 'wait';
	return /^\/admin\/moderation(\/|$)/.test(i.path) ? 'allow' : 'moderation';
}

/**
 * Whether `target` is the current page at `pathname` (a trailing slash ignored): the dashboard
 * only on itself, every other link also on the pages under it.
 */
export function isAdminActive(pathname: string, target: string): boolean {
	const path = pathname.replace(/\/+$/, '') || '/';
	return target === href('/admin')
		? path === target
		: path === target || path.startsWith(target + '/');
}

/**
 * Scrolls the sideways-scrolling `row` so `item` is in sight, centred, when it is not already
 * (in either direction: the delta is physical, as `scrollBy` takes it in LTR and RTL alike).
 * Does nothing while the row is hidden.
 */
export function revealInRow(row: HTMLElement, item: HTMLElement): void {
	const r = item.getBoundingClientRect();
	const c = row.getBoundingClientRect();
	if (!c.width || (r.left >= c.left && r.right <= c.right)) return;
	row.scrollBy({ left: r.left - c.left - (c.width - r.width) / 2 });
}
