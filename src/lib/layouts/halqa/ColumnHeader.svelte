<!--
  The top of Halqa's list column (spec 2026-12-03 §4): the forum's name (to the home page), New
  thread for members who may start one (in the category the column shows, if they may start one
  there), the search field (`form[role="search"]`, which the `/` shortcut looks for), and the
  tabs: All (Latest) and, for members, Following. Only those two: no Unread, no Unanswered. The
  tab of the list the column shows is marked. Stays in view while the column scrolls (from 64rem).
  Props: current (the conversation list the column shows; null: none).
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import PenLineIcon from '@lucide/svelte/icons/pen-line';
	import SearchIcon from '@lucide/svelte/icons/search';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { href, listUrl } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import type { ConversationList } from './arrangement';

	let { current }: { current: ConversationList | null } = $props();

	const settings = $derived(forum.settings);
	const name = $derived(settings ? pickText(settings.name, i18n.locale) : '');
	const inCategory = $derived(current && 'category' in current ? current.category : null);
	const newHref = $derived.by(() => {
		if (!session.isMember) return null;
		const access = session.access;
		if (inCategory && access.canStart(inCategory))
			return href(`/new?category=${encodeURIComponent(inCategory.key)}`);
		return forum.visibleCategories().some((c) => access.canStart(c)) ? href('/new') : null;
	});
	const tabs = $derived(
		(['latest', 'following'] as const).filter((k) => k === 'latest' || session.isMember)
	);

	let q = $state(
		page.url.pathname === href('/search') ? (page.url.searchParams.get('q') ?? '') : ''
	);

	function submit(e: SubmitEvent) {
		e.preventDefault();
		const text = q.trim();
		void goto(href(text ? `/search?q=${encodeURIComponent(text)}` : '/search'));
	}
</script>

<div
	class="z-10 flex flex-col gap-3.5 bg-card px-4 pt-4 pb-3 lg:sticky lg:top-0 lg:px-5 lg:pt-5"
	data-testid="halqa-column-header"
>
	<div class="flex items-center justify-between gap-3">
		<a
			href={href('/')}
			class="min-w-0 truncate rounded-md text-[21px] leading-tight font-bold text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
		>
			<bdi>{name}</bdi>
		</a>
		{#if newHref}
			<a
				href={newHref}
				class="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50"
				aria-label={$_('common.new_thread')}
				title={$_('common.new_thread')}
				aria-keyshortcuts="n"
				data-testid="halqa-compose"
			>
				<PenLineIcon class="size-5" aria-hidden="true" />
			</a>
		{/if}
	</div>

	<form role="search" onsubmit={submit}>
		<label
			class="flex h-10.5 items-center gap-2 rounded-xl border border-input bg-background px-3.5 text-muted-foreground focus-within:ring-3 focus-within:ring-ring/50"
		>
			<SearchIcon class="size-4 shrink-0" aria-hidden="true" />
			<input
				type="search"
				name="q"
				bind:value={q}
				aria-label={$_('halqa.shell.search')}
				aria-keyshortcuts="/"
				placeholder={$_('halqa.shell.search')}
				class="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
			/>
		</label>
	</form>

	{#if tabs.length > 1}
		<nav aria-label={$_('halqa.shell.tabs')}>
			<ul class="m-0 flex list-none flex-wrap gap-1.5 p-0">
				{#each tabs as k (k)}
					{@const here = !!current && 'list' in current && current.list === k}
					<li>
						<a
							href={href(listUrl(k, settings))}
							aria-current={here ? 'page' : undefined}
							class={cn(
								'inline-flex h-11 items-center rounded-full border px-3.5 text-[13px] font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:h-8.5',
								here
									? 'border-foreground bg-foreground text-background'
									: 'border-border bg-card text-foreground hover:bg-muted'
							)}
						>
							{$_(k === 'latest' ? 'halqa.shell.all' : 'shell.list_following')}
						</a>
					</li>
				{/each}
			</ul>
		</nav>
	{/if}
</div>
