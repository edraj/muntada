<!--
  Halqa's conversation list: the threads as rows (ConversationRow). Props: items (TableItem[]),
  focus? (index of the keyboard-focused row), showCategory? (true), loading? (skeleton rows), ctx
  ({ now, joinedAt }; joinedAt null is a visitor), empty? (snippet shown when there are no items),
  below? (a snippet (item, index) each row draws under its link: search's hits), pick? (a snippet
  (item, index) each row draws before its link: bulk moderation's checkbox).
  Each row's preview line names who wrote last and what ("Name: …"), and its badge may say
  "N today": each row is its own cache entry, and the rows that ask at once are read together, one
  search and one aggregation per scope (rowActivity): a page in one go, "Load more" only its new
  rows, a thread that changed alone; never one query per row. Until they arrive (or if they fail)
  a row shows its reply count, and a row's newest reply stays shown while a newer one is read.
  The authors' profiles are primed in one query. The row of the thread open beside the list is
  marked. Keeps the list contract: one `data-testid="thread-row"` per item in order, a link to the
  thread, `aria-current="true"` on the focused row.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { primeProfiles } from '$lib/forum/profiles';
	import { cachedLastReply, cachedRepliesToday, type LastReply } from '$lib/forum/rowActivity';
	import { repliesSubpath, threadUrl } from '$lib/model/paths';
	import type { Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { onRefocus } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';
	import { isQa } from '../shape';
	import type { ThreadTableProps } from '../types';
	import ConversationRow from './ConversationRow.svelte';
	import { conversationView } from './conversationView';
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

	const scopes = $derived(forum.settings ? session.access.scopes : []);
	const ready = $derived(!loading && items.length > 0 && scopes.length > 0);

	// Each row's newest reply and today's count: one cache entry per row, the rows asking at once
	// read together (rowActivity), so "Load more" reads only the rows it adds.
	const pathOf = (t: Thread) => repliesSubpath(t.ref);
	const lastQs = $derived(
		ready
			? new Map(
					items
						.filter((i) => i.stats.replies > 0)
						.map((i) => [pathOf(i.thread), cachedLastReply(i, scopes)] as const)
				)
			: new Map()
	);
	const todayQs = $derived(
		ready
			? new Map(
					items.map(
						(i) => [pathOf(i.thread), cachedRepliesToday(i.thread, scopes, ctx.now)] as const
					)
				)
			: new Map()
	);
	// The newest reply last read for each thread, kept while a newer one (a new entry) is read.
	let lastKnown = $state<Record<string, LastReply | null>>({});
	$effect(() => {
		const read = [...lastQs].flatMap(([p, q]) => (q.data !== undefined ? [[p, q.data]] : []));
		if (read.length) untrack(() => (lastKnown = { ...lastKnown, ...Object.fromEntries(read) }));
	});
	/** A row's newest reply: undefined while unknown, null when it can't be found. */
	const lastOf = (t: Thread): LastReply | null | undefined => {
		const q = lastQs.get(pathOf(t));
		if (q?.data !== undefined) return q.data;
		if (pathOf(t) in lastKnown) return lastKnown[pathOf(t)];
		return q?.error ? null : undefined;
	};
	const todayOf = (t: Thread): number | undefined => todayQs.get(pathOf(t))?.data;

	// Every name the rows show (the starter of a thread without replies, else the newest reply's
	// author), in one profiles query before they mount (and again on refocus).
	const people = $derived([
		...new Set(
			items.map((i) =>
				i.stats.replies === 0 ? i.thread.owner : (lastOf(i.thread)?.owner ?? i.thread.owner)
			)
		)
	]);
	$effect.pre(() => {
		const users = people;
		untrack(() => void primeProfiles(users));
	});
	onMount(() => onRefocus(() => void primeProfiles(people)));

	const ignores = (u: string) => mutes.ignores(u);
	/** The thread open beside the list (its page's address). */
	const open = $derived(page.url.pathname);
</script>

<div class="w-full">
	{#if loading}
		<ol
			class="m-0 flex list-none flex-col gap-0.5 p-0"
			aria-busy="true"
			aria-label={$_('lists.loading')}
		>
			{#each [0, 1, 2, 3] as n (n)}
				<li class="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5">
					<span class="size-12 animate-pulse rounded-full bg-muted"></span>
					<span class="flex flex-col gap-2">
						<span class="h-4 w-3/4 animate-pulse rounded bg-muted"></span>
						<span class="h-3.5 w-full animate-pulse rounded bg-muted"></span>
					</span>
					<span class="h-3 w-8 animate-pulse rounded bg-muted"></span>
				</li>
			{/each}
		</ol>
	{:else if items.length === 0}
		{@render empty?.()}
	{:else}
		<ol class="m-0 flex list-none flex-col gap-0.5 p-0" data-testid="halqa-conversations">
			{#each items as item, i (item.thread.ref.subpath + '/' + item.thread.shortname)}
				{@const last = lastOf(item.thread)}
				<ConversationRow
					{item}
					view={conversationView(item, {
						...ctx,
						duplicates,
						qa: isQa(item.thread, forum.settings),
						last,
						today: todayOf(item.thread),
						ignores
					})}
					now={ctx.now}
					focused={focus === i}
					open={open === href(threadUrl(item.thread) as `/${string}`)}
					{showCategory}
					{below}
					{pick}
					index={i}
				/>
			{/each}
		</ol>
	{/if}
</div>
