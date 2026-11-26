<!--
  Saha's feed: the threads as a list of cards (SahaCard). Props: items (TableItem[]), focus?
  (index of the keyboard-focused card), showCategory? (true), loading? (three skeleton cards),
  ctx ({ now, joinedAt }; joinedAt null is a visitor), empty? (snippet shown when there are no
  items), below? (a snippet (item, index) each card draws under its excerpt: search's hits),
  pick? (a snippet (item, index) each card draws at the start of its header line: bulk
  moderation's checkbox).
  Keeps the list contract: one `data-testid="thread-row"` per item in order, the title link to the
  thread, `aria-current="true"` on the focused card.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { forum } from '$lib/state/forum.svelte';
	import { isQa } from '../shape';
	import type { ThreadTableProps } from '../types';
	import SahaCard from './SahaCard.svelte';
	import { cardView } from './cardView';
	import { duplicatesStateFor } from '$lib/forum/duplicates';

	let {
		items,
		focus = null,
		showCategory = true,
		loading = false,
		ctx,
		empty,
		below,
		pick
	}: ThreadTableProps = $props();
	/** Duplicate marks show only once the forum has them (one marker read, when a row has one). */
	const dupState = $derived(duplicatesStateFor(items.map((i) => i.thread)));
	const duplicates = $derived(dupState?.data === 'ready');
</script>

<div class="w-full">
	{#if loading}
		<ol
			class="m-0 flex list-none flex-col gap-3 p-0"
			aria-busy="true"
			aria-label={$_('lists.loading')}
		>
			{#each [0, 1, 2] as n (n)}
				<li class="space-y-3 rounded-xl border border-border bg-card p-4">
					<span class="flex items-center gap-2">
						<span class="size-6 animate-pulse rounded-full bg-muted"></span>
						<span class="h-3 w-1/4 animate-pulse rounded bg-muted"></span>
					</span>
					<span class="block h-5 w-2/3 animate-pulse rounded bg-muted"></span>
					<span class="block h-4 w-full animate-pulse rounded bg-muted"></span>
					<span class="block h-4 w-3/4 animate-pulse rounded bg-muted"></span>
				</li>
			{/each}
		</ol>
	{:else if items.length === 0}
		{@render empty?.()}
	{:else}
		<ol class="m-0 flex list-none flex-col gap-3 p-0">
			{#each items as item, i (item.thread.ref.subpath + '/' + item.thread.shortname)}
				<SahaCard
					{item}
					view={cardView(item, { ...ctx, qa: isQa(item.thread, forum.settings), duplicates })}
					focused={focus === i}
					{showCategory}
					{below}
					{pick}
					index={i}
				/>
			{/each}
		</ol>
	{/if}
</div>
