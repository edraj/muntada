<!--
  The Daftar thread table: Topic, Replies, Activity as ruled rows (no cards, no views column).
  Props: items (TableItem[]), focus? (index of the keyboard-focused row, tinted), showCategory?
  (true), loading? (skeleton rows), ctx ({ now, joinedAt }; joinedAt null is a visitor),
  empty? (snippet shown when there are no items),
  below? (snippet (item, index) shown inside each row under its topic). On phones the columns stack.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import type { Snippet } from 'svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { rowView, type TableItem } from './rowView';
	import ThreadTableRow from './ThreadTableRow.svelte';

	interface Props {
		items: TableItem[];
		focus?: number | null;
		showCategory?: boolean;
		loading?: boolean;
		ctx: { now: Date; joinedAt: Date | null };
		empty?: Snippet;
		/** Rendered inside each row under its topic (the item and its index). */
		below?: Snippet<[TableItem, number]>;
	}

	let {
		items,
		focus = null,
		showCategory = true,
		loading = false,
		ctx,
		empty,
		below
	}: Props = $props();

	const isQa = (postType: string) =>
		forum.settings?.post_types.find((p) => p.key === postType)?.qa === true;
</script>

<div class="w-full">
	<div
		class="hidden grid-cols-[minmax(0,1fr)_5.75rem_7.5rem] gap-x-4 border-y border-border px-8 py-2 text-[12.5px] font-semibold text-muted-foreground md:grid"
		aria-hidden="true"
	>
		<span>{$_('lists.col_topic')}</span>
		<span class="text-end">{$_('lists.col_replies')}</span>
		<span class="text-end">{$_('lists.col_activity')}</span>
	</div>

	{#if loading}
		<ul class="m-0 list-none p-0" aria-busy="true" aria-label={$_('lists.loading')}>
			{#each [0, 1, 2, 3, 4, 5] as n (n)}
				<li class="flex items-center gap-3.5 border-b border-border px-4 py-3.5 md:px-8">
					<span class="size-11 shrink-0 animate-pulse rounded-full bg-muted"></span>
					<span class="flex-1 space-y-2">
						<span class="block h-4 w-2/3 animate-pulse rounded bg-muted"></span>
						<span class="block h-3 w-1/3 animate-pulse rounded bg-muted"></span>
					</span>
				</li>
			{/each}
		</ul>
	{:else if items.length === 0}
		{@render empty?.()}
	{:else}
		<ul class="m-0 list-none p-0">
			{#each items as item, i (item.thread.ref.subpath + '/' + item.thread.shortname)}
				<ThreadTableRow
					{item}
					view={rowView(item, { ...ctx, qa: isQa(item.thread.postType) })}
					focused={focus === i}
					{showCategory}
					{below}
					index={i}
				/>
			{/each}
		</ul>
	{/if}
</div>
