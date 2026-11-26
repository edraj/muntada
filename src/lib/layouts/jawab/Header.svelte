<!--
  Jawab's header (spec §7.1): the logo (or the forum's name), the lists (Questions is the home
  list, then Following for members, Top this week), Categories and the page links (nav.ts
  pageLinks: Members…), a search field
  (`form[role="search"]`, which the `/` shortcut looks for) from 768px up or a search button below
  it, the one bell (Ask a question lives in the list heading), and you (or Sign in). Under 768px
  the lists are a row under the bar that scrolls sideways. The bell is mounted once at every
  width: it runs the inbox watcher. Props: onsearch.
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
	import {
		href,
		listUrl,
		listsFor,
		loginUrl,
		navAt,
		PAGE_LINK_LABELS,
		PAGE_URLS,
		pageAt,
		pageLinks,
		type ListTarget
	} from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	let { onsearch }: { onsearch: () => void } = $props();

	// The field exists only on desktop, so on phones `/` and the button open the search page.
	const desktop = new MediaQuery('min-width: 768px');

	const settings = $derived(forum.settings);
	const name = $derived(settings ? pickText(settings.name, i18n.locale) : '');
	const bell = $derived(session.isMember && !!settings?.features.notifications);
	const at = $derived(navAt(page.url.pathname, settings));
	const items = $derived<ListTarget[]>([...listsFor(session.isMember), 'categories']);
	const pages = $derived(pageLinks({ member: session.isMember, settings }));
	const onPage = $derived(pageAt(page.url.pathname));
	let q = $state('');

	const label = (k: ListTarget) =>
		k === 'latest'
			? $_('jawab.shell.questions')
			: k === 'categories'
				? $_('jawab.shell.categories')
				: $_(`shell.list_${k}`);
	const link =
		'flex min-h-11 items-center rounded-lg px-3 text-sm font-medium whitespace-nowrap text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50';

	function submit(e: SubmitEvent) {
		e.preventDefault();
		const text = q.trim();
		void goto(href(text ? `/search?q=${encodeURIComponent(text)}` : '/search'));
	}
</script>

<header class="border-b border-border bg-card">
	<div class="mx-auto flex max-w-[1440px] items-center gap-2 px-4 py-2 md:gap-3">
		<a href={href('/')} class="flex min-h-11 min-w-0 items-center text-foreground">
			{#if forum.logo}
				<img src={forum.logo} alt={name} class="max-h-9 max-w-full object-contain" />
			{:else}
				<bdi class="truncate text-lg font-bold">{name}</bdi>
			{/if}
		</a>

		{#if desktop.current}
			<nav aria-label={$_('shell.nav')} data-testid="jawab-nav">
				<ul class="m-0 flex list-none gap-1 p-0">
					{#each items as k (k)}
						{@const here = at !== null && 'list' in at && at.list === k}
						<li>
							<a
								href={href(listUrl(k, settings))}
								aria-current={here ? 'page' : undefined}
								class={cn(link, here && 'bg-muted font-semibold')}
							>
								{label(k)}
							</a>
						</li>
					{/each}
					{@render pageItems()}
				</ul>
			</nav>
			<form role="search" onsubmit={submit} class="ms-auto w-full max-w-sm">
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
						placeholder={$_('jawab.shell.search_placeholder')}
						class="h-10 w-full rounded-lg border border-border bg-background ps-9 pe-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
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

	{#if !desktop.current}
		<nav
			aria-label={$_('shell.nav')}
			class="overflow-x-auto border-t border-border px-2 py-1"
			data-testid="jawab-nav"
		>
			<ul class="m-0 flex list-none gap-1 p-0">
				{#each items as k (k)}
					{@const here = at !== null && 'list' in at && at.list === k}
					<li class="shrink-0">
						<a
							href={href(listUrl(k, settings))}
							aria-current={here ? 'page' : undefined}
							class={cn(link, here && 'bg-muted font-semibold')}
						>
							{label(k)}
						</a>
					</li>
				{/each}
				{@render pageItems()}
			</ul>
		</nav>
	{/if}
</header>

<!-- The page links (nav.ts pageLinks), after Categories in both navs. -->
{#snippet pageItems()}
	{#each pages as k (k)}
		<li class="shrink-0">
			<a
				href={href(PAGE_URLS[k])}
				aria-current={onPage === k ? 'page' : undefined}
				class={cn(link, onPage === k && 'bg-muted font-semibold')}
				data-testid="nav-{k}"
			>
				{$_(PAGE_LINK_LABELS[k])}
			</a>
		</li>
	{/each}
{/snippet}
