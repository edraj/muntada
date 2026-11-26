<!--
  Halqa's icon rail (spec 2026-12-03 §4): from 768px up a 72px column at the start, held in view
  under the announcement bar while it shows (the forum's logo, or Halqa's ring, linking home;
  Conversations; Categories, which opens the category tree with the other lists; the page links of
  nav.ts (Members for members, Events while the forum has them); the bell with its count; then at
  the bottom the language and light/dark switches and you, or Sign in); below 768px the same
  controls as a bar along the bottom, without the logo, the page links moving into the Categories
  menu. Every control is mounted once at every width: the bell is the one inbox watcher. `hidden`
  hides the bar on phones (a thread stands alone there; the bar stays mounted). Props: hidden?
  (false).
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import LogInIcon from '@lucide/svelte/icons/log-in';
	import MessageCircleIcon from '@lucide/svelte/icons/message-circle';
	import { MediaQuery } from 'svelte/reactivity';
	import NotificationBell from '$lib/components/forum/NotificationBell.svelte';
	import AccountMenu from '$lib/components/shell/AccountMenu.svelte';
	import Prefs from '$lib/components/shell/Prefs.svelte';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { PAGE_LINK_ICONS } from '$lib/components/shell/pageLinkIcons';
	import {
		href,
		listUrl,
		loginUrl,
		navAt,
		PAGE_LINK_LABELS,
		PAGE_URLS,
		pageAt,
		pageLinks
	} from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { THREAD_ROUTE } from './arrangement';
	import CategoriesMenu from './CategoriesMenu.svelte';
	import { RAIL_BUTTON } from './railButton';
	import Ring from './Ring.svelte';

	let { hidden = false }: { hidden?: boolean } = $props();

	const desktop = new MediaQuery('min-width: 768px');
	/** Where menus open: towards the page beside the rail, above the bar on phones. */
	const side = $derived(desktop.current ? (i18n.dir === 'rtl' ? 'left' : 'right') : 'top');

	const settings = $derived(forum.settings);
	const name = $derived(settings ? pickText(settings.name, i18n.locale) : '');
	const at = $derived(navAt(page.url.pathname, settings));
	const bell = $derived(session.isMember && !!settings?.features.notifications);
	/** Members and Events: in the rail from 768px up, in the Categories menu below it. */
	const pages = $derived(pageLinks({ member: session.isMember, settings }));
	const onPage = $derived(pageAt(page.url.pathname));
	/** Conversations is current on its lists and threads (the categories have their own button). */
	const onConversations = $derived(
		page.route.id === THREAD_ROUTE ||
			(!!at && 'list' in at && (at.list === 'latest' || at.list === 'following'))
	);
</script>

<nav
	aria-label={$_('shell.nav')}
	data-testid="halqa-rail"
	class={cn(
		'fixed inset-x-0 bottom-0 z-40 flex h-[calc(3.5rem+env(safe-area-inset-bottom))] items-center justify-around border-t border-border bg-card px-1 pb-[env(safe-area-inset-bottom)]',
		'md:sticky md:inset-x-auto md:top-[var(--announce-top,0px)] md:h-[calc(100dvh-var(--announce-top,0px))] md:w-18 md:shrink-0 md:flex-col md:justify-start md:gap-1.5 md:border-e md:border-t-0 md:px-0 md:py-4',
		hidden && 'max-md:hidden'
	)}
>
	<a
		href={href('/')}
		class="mb-3.5 hidden size-12 place-items-center rounded-[14px] text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:grid"
		aria-label={name}
		title={name}
	>
		{#if forum.logo}
			<img src={forum.logo} alt="" class="max-h-10 max-w-10 object-contain" />
		{:else}
			<Ring class="size-10" />
		{/if}
	</a>

	<a
		href={href(listUrl('latest', settings))}
		aria-current={onConversations ? 'page' : undefined}
		class={RAIL_BUTTON}
		aria-label={$_('halqa.shell.conversations')}
		title={$_('halqa.shell.conversations')}
		data-testid="halqa-rail-conversations"
	>
		<MessageCircleIcon class="size-5.5" aria-hidden="true" />
	</a>

	<CategoriesMenu {side} pages={desktop.current ? [] : pages} />

	{#if desktop.current}
		{#each pages as key (key)}
			{@const Icon = PAGE_LINK_ICONS[key]}
			{@const label = $_(PAGE_LINK_LABELS[key])}
			<a
				href={href(PAGE_URLS[key])}
				aria-current={onPage === key ? 'page' : undefined}
				class={RAIL_BUTTON}
				aria-label={label}
				title={label}
				data-testid="nav-{key}"
			>
				<Icon class="size-5.5" aria-hidden="true" />
			</a>
		{/each}
	{/if}

	{#if bell}
		<span class="grid size-12 place-items-center">
			<NotificationBell />
		</span>
	{/if}

	<span class="hidden flex-1 md:block" aria-hidden="true"></span>

	<Prefs stack={desktop.current} side={desktop.current ? side : 'top'} />

	{#if session.user}
		<span class="grid size-12 place-items-center">
			<AccountMenu side={desktop.current ? side : 'top'} align="end" />
		</span>
	{:else}
		<a
			href={href(loginUrl(page.url.pathname, page.url.search))}
			class={RAIL_BUTTON}
			aria-label={$_('common.sign_in')}
			title={$_('common.sign_in')}
		>
			<LogInIcon class="size-5.5 rtl:-scale-x-100" aria-hidden="true" />
		</a>
	{/if}
</nav>
