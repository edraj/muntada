<!--
  The rail's Categories button and the menu it opens (spec 2026-12-03 §4): the lists that aren't
  the list column's tabs (from `nav.ts`: Top this week, and Saved for members) and, on phones, the
  page links (Members, Events), at every width the forum's Rules and About pages once written
  (nav.ts forumPageLinks: the rail has no room for them), then the categories
  the reader may see, each sub-category indented under its parent (a parent the reader can't open
  is a plain label over its sub-categories, as in Saha), then All categories. The current page is
  marked; choosing an entry follows its link and closes the menu. The button is marked while on a
  category, one of these lists, or the categories index. The shared dropdown menu (already on
  every page for the account menu), so Halqa adds no menu code of its own.
  Props: side (where it opens: beside the rail, or above the bottom bar), pages? (the page links of
  nav.ts to list with the lists: the rail's own on phones, where its bar has no room for them).
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import BookmarkIcon from '@lucide/svelte/icons/bookmark';
	import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';
	import TrendingUpIcon from '@lucide/svelte/icons/trending-up';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { pickText } from '$lib/format';
	import { categoryTree, flattenTree } from '$lib/forum/categoryTree';
	import { i18n } from '$lib/i18n';
	import type { Category } from '$lib/model/types';
	import { PAGE_LINK_ICONS } from '$lib/components/shell/pageLinkIcons';
	import {
		href,
		listUrl,
		listsFor,
		navAt,
		PAGE_LINK_LABELS,
		PAGE_URLS,
		forumPageLinks,
		pageAt,
		type NavList,
		type PageLink
	} from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { RAIL_BUTTON } from './railButton';

	let { side, pages = [] }: { side: 'left' | 'right' | 'top'; pages?: readonly PageLink[] } =
		$props();

	const settings = $derived(forum.settings);
	const at = $derived(navAt(page.url.pathname, settings));
	/** The page links the menu lists: the rail's (on phones), then Rules and About. */
	const links = $derived<PageLink[]>([...pages, ...forumPageLinks(settings)]);
	/** The lists the column's tabs don't hold (All is Latest; Following is a tab). */
	const lists = $derived(
		listsFor(session.isMember).filter((k) => k !== 'latest' && k !== 'following')
	);
	const ICONS: Partial<Record<NavList, typeof TrendingUpIcon>> = {
		top: TrendingUpIcon,
		saved: BookmarkIcon
	};
	const rows = $derived(flattenTree(categoryTree(forum.visibleCategories(), forum.categories)));
	const inCategory = $derived(at && 'category' in at ? at.category : null);
	const onList = (k: string) => !!at && 'list' in at && at.list === k;
	const onPage = $derived(pageAt(page.url.pathname));
	const here = $derived(
		!!inCategory ||
			onList('categories') ||
			lists.some((k) => onList(k)) ||
			(!!onPage && links.includes(onPage))
	);
	/** A row's start padding by depth: a sub-category under its parent's name. */
	const INDENT = ['ps-2.5', 'ps-7', 'ps-11'];

	const item =
		'min-h-11 gap-2.5 px-2.5 text-sm md:min-h-9 aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent-foreground';
</script>

<DropdownMenu.Root dir={i18n.dir}>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				class={cn(RAIL_BUTTON, here && 'bg-accent text-accent-foreground')}
				aria-label={$_('halqa.shell.categories')}
				title={$_('halqa.shell.categories')}
				data-testid="halqa-rail-categories"
			>
				<LayoutGridIcon class="size-5.5" aria-hidden="true" />
			</button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content
		{side}
		align={side === 'top' ? 'center' : 'start'}
		class="max-h-[min(36rem,75dvh)] w-72 p-1.5"
		data-testid="halqa-categories"
	>
		{#if lists.length || links.length}
			<DropdownMenu.Group>
				<DropdownMenu.GroupHeading>{$_('halqa.shell.lists')}</DropdownMenu.GroupHeading>
				{#each lists as k (k)}
					{@const Icon = ICONS[k]}
					<DropdownMenu.Item class={item}>
						{#snippet child({ props })}
							<a
								{...props}
								href={href(listUrl(k, settings))}
								aria-current={onList(k) ? 'page' : undefined}
							>
								{#if Icon}<Icon class="text-muted-foreground" aria-hidden="true" />{/if}
								{$_(`shell.list_${k}`)}
							</a>
						{/snippet}
					</DropdownMenu.Item>
				{/each}
				{#each links as k (k)}
					{@const Icon = PAGE_LINK_ICONS[k]}
					<DropdownMenu.Item class={item}>
						{#snippet child({ props })}
							<a
								{...props}
								href={href(PAGE_URLS[k])}
								aria-current={onPage === k ? 'page' : undefined}
								data-testid="nav-{k}"
							>
								<Icon class="text-muted-foreground" aria-hidden="true" />
								{$_(PAGE_LINK_LABELS[k])}
							</a>
						{/snippet}
					</DropdownMenu.Item>
				{/each}
			</DropdownMenu.Group>
			<DropdownMenu.Separator />
		{/if}
		<DropdownMenu.Group>
			<DropdownMenu.GroupHeading>{$_('halqa.shell.categories')}</DropdownMenu.GroupHeading>
			{#each rows as { category: c, link, depth } (c.key)}
				{@const name = pickText(c.name, i18n.locale) || c.key}
				{@const indent = INDENT[Math.min(depth, 2)]}
				{#if link}
					<DropdownMenu.Item class={cn(item, indent)}>
						{#snippet child({ props })}
							<a
								{...props}
								href={href(`/c/${encodeURIComponent(c.key)}`)}
								aria-current={inCategory === c.key ? 'page' : undefined}
							>
								{@render dot(c)}
								<bdi class="truncate">{name}</bdi>
							</a>
						{/snippet}
					</DropdownMenu.Item>
				{:else}
					<div
						class={cn('flex min-h-9 items-center gap-2.5 text-sm text-muted-foreground', indent)}
						data-testid="halqa-category-label"
					>
						{@render dot(c)}
						<bdi class="truncate">{name}</bdi>
					</div>
				{/if}
			{/each}
			<DropdownMenu.Item class={cn(item, 'text-muted-foreground')}>
				{#snippet child({ props })}
					<a
						{...props}
						href={href(listUrl('categories', settings))}
						aria-current={onList('categories') ? 'page' : undefined}
					>
						{$_('halqa.shell.all_categories')}
					</a>
				{/snippet}
			</DropdownMenu.Item>
		</DropdownMenu.Group>
	</DropdownMenu.Content>
</DropdownMenu.Root>

{#snippet dot(c: Category)}
	<span
		class="size-2.5 shrink-0 rounded-full bg-muted-foreground"
		style:background-color={c.color || null}
		aria-hidden="true"
	></span>
{/snippet}
