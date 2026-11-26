<!--
  Classic's navigation band in the primary colour: Index, Latest, Following and Saved (members),
  Top this week, the page links (nav.ts pageLinks: Members…), and New thread at the end (members who can start one somewhere). Links follow
  `nav.ts`.
  On phones it scrolls sideways, links 44px tall.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import {
		href,
		listUrl,
		listsFor,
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
	import { pathCategory } from './crumbs';

	const settings = $derived(forum.settings);
	const at = $derived(navAt(page.url.pathname, settings));
	const items = $derived<ListTarget[]>(['categories', ...listsFor(session.isMember)]);
	const pages = $derived(pageLinks({ member: session.isMember, settings }));
	const onPage = $derived(pageAt(page.url.pathname));
	const canStart = $derived(
		session.isMember && forum.visibleCategories().some((c) => session.access.canStart(c))
	);
	const newHref = $derived.by(() => {
		const key = pathCategory(page.url.pathname);
		return (key ? `/new?category=${encodeURIComponent(key)}` : '/new') as `/${string}`;
	});

	const label = (k: ListTarget) =>
		k === 'categories' ? $_('classic.shell.index') : $_(`shell.list_${k}`);
	const link =
		'flex min-h-11 items-center gap-1.5 whitespace-nowrap px-3.5 text-sm font-medium outline-none hover:underline hover:decoration-2 hover:underline-offset-8 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-primary-foreground md:min-h-10';
</script>

<nav aria-label={$_('shell.nav')} class="bg-primary text-primary-foreground">
	<ul class="mx-auto flex max-w-[1200px] overflow-x-auto px-1 md:px-4" data-testid="classic-band">
		{#each items as k (k)}
			{@const here = at !== null && 'list' in at && at.list === k}
			<li class="shrink-0">
				<a
					href={href(listUrl(k, settings))}
					aria-current={here ? 'page' : undefined}
					class={cn(link, here && 'font-semibold underline decoration-2 underline-offset-8')}
				>
					{label(k)}
				</a>
			</li>
		{/each}
		{#each pages as k (k)}
			{@const here = onPage === k}
			<li class="shrink-0">
				<a
					href={href(PAGE_URLS[k])}
					aria-current={here ? 'page' : undefined}
					class={cn(link, here && 'font-semibold underline decoration-2 underline-offset-8')}
					data-testid="nav-{k}"
				>
					{$_(PAGE_LINK_LABELS[k])}
				</a>
			</li>
		{/each}
		{#if canStart}
			<li class="ms-auto shrink-0">
				<a href={href(newHref)} class={cn(link, 'font-semibold')}>
					<PlusIcon class="size-4" aria-hidden="true" />
					{$_('common.new_thread')}
				</a>
			</li>
		{/if}
	</ul>
</nav>
