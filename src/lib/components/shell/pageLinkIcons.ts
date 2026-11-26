// The icon of each page link (nav.ts PAGE_URLS) where a nav draws icons (Default's folded rail).
import CalendarIcon from '@lucide/svelte/icons/calendar';
import InfoIcon from '@lucide/svelte/icons/info';
import ScrollTextIcon from '@lucide/svelte/icons/scroll-text';
import UsersIcon from '@lucide/svelte/icons/users';
import type { PageLink } from '$lib/nav';

export const PAGE_LINK_ICONS: Record<PageLink, typeof UsersIcon> = {
	members: UsersIcon,
	events: CalendarIcon,
	rules: ScrollTextIcon,
	about: InfoIcon
};
