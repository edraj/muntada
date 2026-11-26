<!--
  The Daftar rail (spec §6.1), the public navigation from 768px up. From 1024px it is 236px wide:
  the forum's logo or name (its tagline under it, muted, two lines at most), Search (`/`), the
  lists, the categories (each sub-category under its parent; names only, no counts), and at the
  bottom the bell, the language and light/dark
  switches, and you (or Sign in). The lists and categories scroll between a fixed top and bottom,
  so every control stays reachable on short screens. From 768 to 1023px it collapses to icons and
  expands over the page on demand; Escape, focus or a click leaving it, or a navigation folds it
  again. Under 768px it is hidden (the tab bar takes over) but stays mounted: its bell is the one
  inbox watcher, which the tab bar's badge also reads. The frame, the folding and the bottom are
  shared with the admin rail (RailFrame, railFold, RailFooter).
  Props: onsearch (focuses or opens search).
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import BellRingIcon from '@lucide/svelte/icons/bell-ring';
	import BookmarkIcon from '@lucide/svelte/icons/bookmark';
	import LockIcon from '@lucide/svelte/icons/lock';
	import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';
	import Rows3Icon from '@lucide/svelte/icons/rows-3';
	import SearchIcon from '@lucide/svelte/icons/search';
	import TrendingUpIcon from '@lucide/svelte/icons/trending-up';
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
		forumPageLinks,
		pageLinks,
		type ListTarget,
		type NavList
	} from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import RailFooter from './RailFooter.svelte';
	import { PAGE_LINK_ICONS } from './pageLinkIcons';
	import RailFrame from './RailFrame.svelte';
	import { RAIL_ITEM, useRailFold } from './railFold.svelte';

	interface Props {
		onsearch: () => void;
	}

	let { onsearch }: Props = $props();

	// Following rings like the thread's Following button; the bookmark is Saved's, as on a post.
	const ICONS: Record<NavList, typeof Rows3Icon> = {
		latest: Rows3Icon,
		following: BellRingIcon,
		saved: BookmarkIcon,
		top: TrendingUpIcon
	};

	const fold = useRailFold();
	const wide = $derived(fold.wide);

	const settings = $derived(forum.settings);
	const tagline = $derived(settings ? pickText(settings.tagline, i18n.locale) : '');
	const at = $derived(navAt(page.url.pathname, settings));
	const lists = $derived(listsFor(session.isMember));
	const pages = $derived([
		...pageLinks({ member: session.isMember, settings }),
		...forumPageLinks(settings)
	]);
	const onPage = $derived(pageAt(page.url.pathname));
	const tree = $derived(categoryTree(forum.visibleCategories(), forum.categories));

	const onList = (k: ListTarget) => at !== null && 'list' in at && at.list === k;
	const onCategory = (key: string) => at !== null && 'category' in at && at.category === key;
	const current = (yes: boolean) => (yes ? ('page' as const) : undefined);

	function search(e: MouseEvent) {
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		onsearch();
	}

	const row = $derived(cn(RAIL_ITEM, wide ? 'h-9.5 pe-2.5' : 'relative size-10 justify-center'));
	/** A category row's start padding by depth: its square sits under its parent's name. */
	const INDENT = ['ps-2.5', 'ps-6', 'ps-9.5'];
</script>

<RailFrame {fold} label={$_('shell.nav')} testid="rail">
	{#snippet sub()}
		{#if tagline}
			<p
				class="line-clamp-2 px-2 text-xs leading-snug text-muted-foreground"
				dir="auto"
				data-testid="rail-tagline"
			>
				{tagline}
			</p>
		{/if}
	{/snippet}

	<a
		href={href('/search')}
		onclick={search}
		aria-keyshortcuts="/"
		aria-label={wide ? undefined : $_('common.search')}
		title={wide ? undefined : $_('common.search')}
		class={cn(
			'flex shrink-0 items-center gap-2 rounded-lg text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50',
			wide
				? 'h-10 w-full border border-border bg-card px-2.5'
				: 'size-10 justify-center hover:bg-card'
		)}
	>
		<SearchIcon class="size-4" aria-hidden="true" />
		{#if wide}
			<span>{$_('common.search')}</span>
			<kbd
				class="ms-auto inline-grid h-5.5 min-w-5.5 place-items-center rounded-[5px] border border-b-2 border-border bg-card px-1.5 font-sans text-xs font-semibold text-foreground"
				aria-hidden="true">/</kbd
			>
		{/if}
	</a>

	<div
		class={cn(
			'-mx-2 flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-1',
			wide ? 'gap-5' : 'items-center self-stretch'
		)}
		data-testid="rail-scroll"
	>
		<ul class={cn('flex shrink-0 flex-col gap-0.5', !wide && 'items-center')}>
			{#each lists as key (key)}
				{@const Icon = ICONS[key]}
				{@const label = $_(`shell.list_${key}`)}
				<li>
					<a
						href={href(listUrl(key, settings))}
						aria-current={current(onList(key))}
						class={cn(row, wide && 'ps-2.5')}
						title={wide ? undefined : label}
					>
						{#if !wide}
							<Icon class="size-5" aria-hidden="true" />
						{/if}
						<span class={wide ? 'truncate' : 'sr-only'}>{label}</span>
					</a>
				</li>
			{/each}
			{#if !wide}
				<li>
					<a
						href={href(listUrl('categories', settings))}
						aria-current={current(onList('categories'))}
						class={row}
						title={$_('shell.categories')}
					>
						<LayoutGridIcon class="size-5" aria-hidden="true" />
						<span class="sr-only">{$_('shell.categories')}</span>
					</a>
				</li>
			{/if}
			{#each pages as key (key)}
				{@const Icon = PAGE_LINK_ICONS[key]}
				{@const label = $_(PAGE_LINK_LABELS[key])}
				<li>
					<a
						href={href(PAGE_URLS[key])}
						aria-current={current(onPage === key)}
						class={cn(row, wide && 'ps-2.5')}
						title={wide ? undefined : label}
						data-testid="nav-{key}"
					>
						{#if !wide}
							<Icon class="size-5" aria-hidden="true" />
						{/if}
						<span class={wide ? 'truncate' : 'sr-only'}>{label}</span>
					</a>
				</li>
			{/each}
		</ul>

		{#if wide}
			<section aria-labelledby="rail-categories">
				<h2
					id="rail-categories"
					class="mb-1.5 px-2.5 text-[12.5px] font-semibold text-muted-foreground"
				>
					<a
						href={href(listUrl('categories', settings))}
						aria-current={current(onList('categories'))}
						class="rounded-sm outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
						title={$_('shell.all_categories')}
					>
						{$_('shell.categories')}
					</a>
				</h2>
				<ul class="flex flex-col gap-0.5">
					{@render branch(tree, 0)}
				</ul>
			</section>
		{/if}
	</div>

	<RailFooter {wide} beside={fold.beside} />
</RailFrame>

<!-- The categories: each sub-category under its parent; a parent the reader can't open is a label. -->
{#snippet branch(nodes: CategoryNode<Category>[], depth: number)}
	{#each nodes as { category: c, link, children } (c.key)}
		<li>
			{#if link}
				<a
					href={href(`/c/${encodeURIComponent(c.key)}`)}
					aria-current={current(onCategory(c.key))}
					class={cn(row, INDENT[Math.min(depth, 2)])}
				>
					<span
						class="size-2.5 shrink-0 rounded-[2px] bg-muted-foreground"
						style:background-color={c.color || null}
						aria-hidden="true"
					></span>
					<bdi class="truncate">{pickText(c.name, i18n.locale) || c.key}</bdi>
					{#if c.tier === 'priv'}
						<LockIcon class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
						<span class="sr-only">{$_('front.private_category')}</span>
					{/if}
				</a>
			{:else}
				<span
					class={cn(
						RAIL_ITEM,
						'h-9.5 pe-2.5 text-muted-foreground hover:bg-transparent',
						INDENT[Math.min(depth, 2)]
					)}
					data-testid="rail-category-label"
				>
					<span
						class="size-2.5 shrink-0 rounded-[2px] bg-muted-foreground"
						style:background-color={c.color || null}
						aria-hidden="true"
					></span>
					<bdi class="truncate">{pickText(c.name, i18n.locale) || c.key}</bdi>
				</span>
			{/if}
			{#if children.length}
				<ul class="mt-0.5 flex flex-col gap-0.5">
					{@render branch(children, depth + 1)}
				</ul>
			{/if}
		</li>
	{/each}
{/snippet}
