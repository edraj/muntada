<!-- A category page (spec §6.2): the Latest table filtered to the category, its description and
     sub-forums on top, then its RSS feed's link where the site serves feeds. -->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import FolderXIcon from '@lucide/svelte/icons/folder-x';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import ListPage from '$lib/components/lists/ListPage.svelte';
	import WaitingPosts from '$lib/components/moderation/WaitingPosts.svelte';
	import ThreadTable from '$lib/components/lists/ThreadTable.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { listParts } from '$lib/layouts/listParts';
	import { contentLayout } from '$lib/layouts/resolve';
	import type { Category } from '$lib/model/types';
	import FeedLink from '$lib/seo/FeedLink.svelte';
	import SlowModeChip from '$lib/components/post/SlowModeChip.svelte';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	const key = $derived(page.params.cat ?? '');
	/** The category, when the person can read it (its tier, or a custom role). */
	const cat = $derived.by((): Category | null => {
		const c = forum.category(key);
		return c && forum.settings && session.access.canRead(c) ? c : null;
	});
	const parent = $derived(
		cat?.parent && cat.parent !== cat.key ? (forum.category(cat.parent) ?? null) : null
	);
	const subforums = $derived(
		cat ? forum.visibleCategories().filter((c) => c.parent === cat.key && c.key !== cat.key) : []
	);
	/** The category's own layout, so its intro and its list heading come from the same one. */
	const parts = $derived(
		listParts(cat ? contentLayout(pageLayout.forum, cat, pageLayout.categories) : pageLayout.forum)
	);
</script>

{#if !forum.settings}
	<!-- Categories load with the settings: until then a missing category is unknown, not absent. -->
	<div class="flex flex-col gap-4" aria-busy="true">
		<Skeleton class="hidden h-7 w-48 md:block" />
		{#if parts}
			<parts.ThreadTable items={[]} loading ctx={{ now: new Date(), joinedAt: null }} />
		{:else}
			<ThreadTable items={[]} loading ctx={{ now: new Date(), joinedAt: null }} />
		{/if}
	</div>
{:else if !cat}
	<h1 class="sr-only">{$_('listpages.category_not_found')}</h1>
	<EmptyState
		title={$_('listpages.category_not_found')}
		description={$_('listpages.category_not_found_hint')}
		icon={FolderXIcon}
	>
		<Button href={href('/')} variant="outline">{$_('listpages.back_home')}</Button>
	</EmptyState>
{:else}
	{#key cat.key}
		<ListPage list={{ category: cat }}>
			{#if parts}
				<parts.CategoryIntro category={cat} {parent} subs={subforums} />
			{/if}
			<FeedLink category={cat} />
			<!-- slow mode in force here (round 3), for signed-in members -->
			<SlowModeChip category={cat} />
			<!-- a new member's own threads waiting for review (feature 8) -->
			<WaitingPosts category={cat.key} />
		</ListPage>
	{/key}
{/if}
