<!--
  Classic's category intro: the description, then the sub-forums as a board panel of BoardRows
  (the numbers from the cached forumNumbers, a lit icon where a sub-forum's last post is new to
  you). The parent is in the breadcrumb. Props: category, parent, subs.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { session } from '$lib/state/session.svelte';
	import type { CategoryIntroProps } from '../types';
	import { accessChip } from './accessChip';
	import BoardRow from './BoardRow.svelte';
	import { useBoards } from './boards.svelte';
	import type { ForumNumbers } from './rollup';
	import type { ForumRow } from './sections';

	let { category, subs }: CategoryIntroProps = $props();

	const description = $derived(pickText(category.description, i18n.locale));
	const rows = $derived<ForumRow[]>(subs.map((c) => ({ category: c, subs: [] })));
	const boards = useBoards(() => rows);
	const ready = $derived(!boards.numbersQ || !!boards.numbersQ.data || !!boards.numbersQ.error);
	const none: ForumNumbers = { threads: 0, replies: 0, last: null };
	const noSubs: ReadonlySet<string> = new Set();
</script>

{#if description}
	<p class="max-w-prose text-sm text-muted-foreground" dir="auto">{description}</p>
{/if}
{#if subs.length}
	<section class="overflow-hidden rounded-md border border-border bg-card">
		<h2 class="m-0 bg-primary px-4 py-2 text-[15px] font-semibold text-primary-foreground">
			{$_('classic.lists.subforums')}
		</h2>
		{#if ready}
			<div
				class="hidden grid-cols-[2.5rem_minmax(0,1fr)_5rem_5rem_15rem] gap-x-3 border-b border-border bg-muted/50 px-4 py-1.5 text-[12px] font-semibold text-muted-foreground min-[760px]:grid"
				aria-hidden="true"
			>
				<span></span>
				<span>{$_('classic.lists.col_forum')}</span>
				<span class="text-end">{$_('classic.lists.col_threads')}</span>
				<span class="text-end">{$_('lists.col_replies')}</span>
				<span>{$_('classic.lists.col_last_post')}</span>
			</div>
			<ul class="m-0 list-none p-0">
				{#each rows as r (r.category.key)}
					{@const n = boards.rolled.get(r.category.key) ?? none}
					<BoardRow
						row={r}
						numbers={n}
						lit={boards.fresh(n)}
						litSubs={boards.litSubs.get(r.category.key) ?? noSubs}
						chip={session.isMember
							? accessChip({
									canStart: session.access.canStart(r.category),
									canReply: session.access.canReply(r.category)
								})
							: null}
					/>
				{/each}
			</ul>
		{:else}
			<div class="h-20 animate-pulse bg-muted/50" aria-busy="true"></div>
		{/if}
	</section>
{/if}
