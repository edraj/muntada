<!--
  Saha's header bar: the logo (or the forum's name), a search field (`form[role="search"]`, which
  the `/` shortcut looks for) from 768px up or a search button below it, New thread for members
  who can start one somewhere, the one bell, and you (or Sign in). The bell is mounted once at
  every width: it runs the inbox watcher. Props: onsearch.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SearchIcon from '@lucide/svelte/icons/search';
	import { MediaQuery } from 'svelte/reactivity';
	import NotificationBell from '$lib/components/forum/NotificationBell.svelte';
	import Prefs from '$lib/components/shell/Prefs.svelte';
	import AccountMenu from '$lib/components/shell/AccountMenu.svelte';
	import { Button } from '$lib/components/ui/button';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { href, loginUrl } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	let { onsearch }: { onsearch: () => void } = $props();

	// The field exists only on desktop, so on phones `/` and the button open the search page.
	const desktop = new MediaQuery('min-width: 768px');

	const settings = $derived(forum.settings);
	const name = $derived(settings ? pickText(settings.name, i18n.locale) : '');
	const bell = $derived(session.isMember && !!settings?.features.notifications);
	const canStart = $derived(
		session.isMember && forum.visibleCategories().some((c) => session.access.canStart(c))
	);
	let q = $state('');

	function submit(e: SubmitEvent) {
		e.preventDefault();
		const text = q.trim();
		void goto(href(text ? `/search?q=${encodeURIComponent(text)}` : '/search'));
	}
</script>

<header class="border-b border-border bg-card">
	<div class="mx-auto flex max-w-[1680px] items-center gap-2 px-4 py-2 md:gap-3">
		<a href={href('/')} class="flex min-h-11 min-w-0 items-center text-foreground">
			{#if forum.logo}
				<img src={forum.logo} alt={name} class="max-h-9 max-w-full object-contain" />
			{:else}
				<bdi class="truncate text-lg font-bold">{name}</bdi>
			{/if}
		</a>

		{#if desktop.current}
			<form role="search" onsubmit={submit} class="mx-auto w-full max-w-md">
				<div class="relative">
					<SearchIcon
						class="pointer-events-none absolute inset-s-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
						aria-hidden="true"
					/>
					<input
						type="search"
						name="q"
						bind:value={q}
						aria-label={$_('common.search')}
						aria-keyshortcuts="/"
						placeholder={$_('common.search')}
						class="h-10 w-full rounded-full border border-border bg-background ps-9 pe-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
					/>
				</div>
			</form>
		{:else}
			<Button
				variant="ghost"
				size="icon-lg"
				class="ms-auto size-11 rounded-lg"
				aria-label={$_('common.search')}
				onclick={onsearch}
			>
				<SearchIcon />
			</Button>
		{/if}

		<div class="flex shrink-0 items-center gap-1">
			{#if !desktop.current}
				<Prefs side="bottom" />
			{/if}
			{#if canStart}
				<Button
					href={href('/new')}
					aria-label={$_('common.new_thread')}
					class="size-11 rounded-full p-0 md:w-auto md:px-4"
				>
					<PlusIcon aria-hidden="true" />
					<span class="hidden md:inline">{$_('common.new_thread')}</span>
				</Button>
			{/if}
			{#if bell}
				<NotificationBell />
			{/if}
			{#if session.user}
				<AccountMenu side="bottom" align="end" />
			{:else}
				<Button href={href(loginUrl(page.url.pathname, page.url.search))} variant="outline">
					{$_('common.sign_in')}
				</Button>
			{/if}
		</div>
	</div>
</header>
