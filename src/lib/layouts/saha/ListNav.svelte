<!--
  Saha's navigation: from 768px up a left column (the lists and the page links of nav.ts
  pageLinks, then the categories the reader may
  see with their colour squares, each sub-category indented under its parent, then "All
  categories"); under 768px the same links as a sideways-scrolling tab row, ending with "All
  categories". A parent the reader can't open is drawn as a plain label over its sub-categories
  (from 768px up; the tab row leaves it out). The current list is `aria-current="page"`. Links
  follow `nav.ts`. No props.
-->
<script lang="ts">
	import Prefs from '$lib/components/shell/Prefs.svelte';
	import { page } from '$app/state';
	import { MediaQuery } from 'svelte/reactivity';
	import { _ } from 'svelte-i18n';
	import { pickText } from '$lib/format';
	import { categoryTree, type CategoryNode } from '$lib/forum/categoryTree';
	import { i18n } from '$lib/i18n';
	import type { Category } from '$lib/model/types';
	import {
		href,
		listUrl,
		listsFor,
		navAt,
		PAGE_LINK_LABELS,
		PAGE_URLS,
		pageAt,
		pageLinks,
		forumPageLinks
	} from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	// Prefs is rendered (not just hidden) at one width only: the header has it below 768px.
	const desktop = new MediaQuery('min-width: 768px');
	const settings = $derived(forum.settings);
	const at = $derived(navAt(page.url.pathname, settings));
	const lists = $derived(listsFor(session.isMember));
	const pages = $derived([
		...pageLinks({ member: session.isMember, settings }),
		...forumPageLinks(settings)
	]);
	const onPage = $derived(pageAt(page.url.pathname));
	const tree = $derived(categoryTree(forum.visibleCategories(), forum.categories));
	const inCategory = $derived(at && 'category' in at ? at.category : null);
	const allHere = $derived(!!at && 'list' in at && at.list === 'categories');

	const link =
		'flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm whitespace-nowrap text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9';
	const current = 'bg-muted font-semibold';
</script>

<nav
	aria-label={$_('shell.nav')}
	class="flex gap-1 overflow-x-auto border-b border-border bg-card px-2 py-1 md:flex-col md:gap-0 md:overflow-visible md:border-b-0 md:bg-transparent md:p-0"
	data-testid="saha-nav"
>
	<ul class="m-0 flex list-none gap-1 p-0 md:flex-col md:gap-0.5">
		{#each lists as k (k)}
			{@const here = at !== null && 'list' in at && at.list === k}
			<li class="shrink-0">
				<a
					href={href(listUrl(k, settings))}
					aria-current={here ? 'page' : undefined}
					class={cn(link, here && current)}
				>
					{$_(`shell.list_${k}`)}
				</a>
			</li>
		{/each}
		{#each pages as k (k)}
			<li class="shrink-0">
				<a
					href={href(PAGE_URLS[k])}
					aria-current={onPage === k ? 'page' : undefined}
					class={cn(link, onPage === k && current)}
					data-testid="nav-{k}"
				>
					{$_(PAGE_LINK_LABELS[k])}
				</a>
			</li>
		{/each}
	</ul>

	<p
		class="mt-4 mb-1 hidden px-3 text-xs font-semibold text-muted-foreground md:block"
		data-testid="saha-nav-categories"
	>
		{$_('saha.shell.categories')}
	</p>
	<ul class="m-0 flex list-none gap-1 p-0 md:flex-col md:gap-0.5">
		{@render branch(tree)}
		<li class="shrink-0">
			<a
				href={href(listUrl('categories', settings))}
				aria-current={allHere ? 'page' : undefined}
				class={cn(link, 'text-muted-foreground', allHere && current)}
			>
				{$_('saha.shell.all_categories')}
			</a>
		</li>
	</ul>
	{#if desktop.current}
		<div class="mt-6 px-1"><Prefs side="top" /></div>
	{/if}
</nav>

<!-- On phones a node's links sit in the tab row; from 768px up its children stack, indented. -->
{#snippet branch(nodes: CategoryNode<Category>[])}
	{#each nodes as { category: c, link: open, children } (c.key)}
		{@const name = pickText(c.name, i18n.locale) || c.key}
		<li class="flex shrink-0 gap-1 md:flex-col md:gap-0.5">
			{#if open}
				<a
					href={href(`/c/${encodeURIComponent(c.key)}`)}
					aria-current={inCategory === c.key ? 'page' : undefined}
					class={cn(link, inCategory === c.key && current)}
				>
					{@render square(c)}
					<bdi>{name}</bdi>
				</a>
			{:else}
				<span
					class="hidden min-h-9 items-center gap-2 px-3 text-sm whitespace-nowrap text-muted-foreground md:flex"
					data-testid="saha-nav-label"
				>
					{@render square(c)}
					<bdi>{name}</bdi>
				</span>
			{/if}
			{#if children.length}
				<ul class="m-0 flex list-none gap-1 p-0 md:flex-col md:gap-0.5 md:ps-4.5">
					{@render branch(children)}
				</ul>
			{/if}
		</li>
	{/each}
{/snippet}

{#snippet square(c: Category)}
	<span
		class="hidden size-2.5 shrink-0 rounded-[2px] bg-muted-foreground md:block"
		style:background-color={c.color || null}
		aria-hidden="true"
	></span>
{/snippet}
