<!--
  Classic's header: the logo (or the forum's name with its tagline), a search field
  (`form[role="search"]`, which the `/` shortcut looks for) from 768px up, the one bell, and you
  (or Sign in). On phones the field is a search button that calls `onsearch`. The bell is mounted
  once at every width: it runs the inbox watcher. Props: onsearch.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import SearchIcon from '@lucide/svelte/icons/search';
	import { MediaQuery } from 'svelte/reactivity';
	import NotificationBell from '$lib/components/forum/NotificationBell.svelte';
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
	const tagline = $derived(settings ? pickText(settings.tagline, i18n.locale) : '');
	const bell = $derived(session.isMember && !!settings?.features.notifications);
	let q = $state('');

	function submit(e: SubmitEvent) {
		e.preventDefault();
		const text = q.trim();
		void goto(href(text ? `/search?q=${encodeURIComponent(text)}` : '/search'));
	}
</script>

<header class="border-b border-border bg-background">
	<div class="mx-auto flex max-w-[1440px] items-center gap-3 px-4 py-2">
		<a href={href('/')} class="flex min-h-11 min-w-0 flex-col justify-center text-foreground">
			{#if forum.logo}
				<img src={forum.logo} alt={name} class="max-h-9 max-w-full object-contain" />
			{:else}
				<bdi class="truncate text-lg font-bold">{name}</bdi>
				{#if tagline}
					<bdi class="hidden truncate text-xs text-muted-foreground md:block">{tagline}</bdi>
				{/if}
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
						class="h-10 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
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
