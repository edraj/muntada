<!--
  Jawab's question list: the threads as rows (JawabRow). Props: items (TableItem[]), focus?
  (index of the keyboard-focused row), showCategory? (true), loading? (three skeleton rows),
  ctx ({ now, joinedAt }; joinedAt null is a visitor), empty? (snippet shown when there are no
  items), below? (a snippet (item, index) each row draws under its text: search's hits), pick? (a
  snippet (item, index) each row draws before its title: bulk moderation's checkbox).
  The answers of every question come from ONE cached aggregation for all the table's questions;
  until it arrives (or if it fails) a question's box stays neutral, and the counts already read
  are kept across "Load more". Who replied last comes from one search per scope for the page, as
  Classic's "Last post" (lastPosters: dmart's `posters` list has no set order), their profiles
  primed in one query; until a row's is known it shows its time alone. Keeps the list contract:
  one `data-testid="thread-row"` per item in order, the title link to the thread,
  `aria-current="true"` on the focused row.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { onMount, untrack } from 'svelte';
	import { knownPosters, loadPosters } from '$lib/forum/lastPosters';
	import { primeProfiles } from '$lib/forum/profiles';
	import { cachedMainReplyCounts } from '$lib/forum/qaCounts';
	import { repliesSubpath } from '$lib/model/paths';
	import type { Thread } from '$lib/model/types';
	import { onRefocus } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { isQa } from '../shape';
	import type { ThreadTableProps } from '../types';
	import JawabRow from './JawabRow.svelte';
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

	// One entry for the page's questions (the Q&A threads; the rest show their replies).
	const questions = $derived(
		items.filter((i) => isQa(i.thread, forum.settings)).map((i) => i.thread)
	);
	const answersQ = $derived(
		!loading && questions.length && forum.settings
			? cachedMainReplyCounts(questions, session.access.scopes)
			: null
	);
	// The counts already read, kept across "Load more" (the entry's key changes with the rows), so
	// rows on screen never go back to unknown. A failed read leaves a row without one: neutral.
	let known = $state<Record<string, number>>({});
	$effect(() => {
		const data = answersQ?.data;
		if (data) untrack(() => (known = { ...known, ...Object.fromEntries(data) }));
	});
	const answersOf = (t: Thread): number | null => {
		if (!isQa(t, forum.settings)) return null;
		const at = repliesSubpath(t.ref);
		return answersQ?.data?.get(at) ?? known[at] ?? null;
	};

	// The newest replies' authors known so far (never blanked by a longer or changed page: an
	// answer is kept by thread and newest-reply time), and one search per scope for the rest.
	const scopes = $derived(forum.settings ? session.access.scopes : []);
	let loadedAt = $state(0);
	const posters = $derived.by(() => {
		void loadedAt;
		return knownPosters(items);
	});
	$effect(() => {
		const sc = scopes;
		const page = items;
		if (loading || !sc.length || !page.length) return;
		let live = true;
		loadPosters(sc, page)
			.then(() => {
				if (live) loadedAt++;
			})
			.catch(() => {}); // the times show alone
		return () => (live = false);
	});
	const posterOf = (t: Thread): string | null => posters.get(repliesSubpath(t.ref)) ?? null;

	// Every name the rows show (a starter for a thread without replies, else the newest reply's
	// author), in one profiles query before they mount (and again on refocus).
	const people = $derived([...new Set(posters.values())]);
	$effect.pre(() => {
		const users = people;
		untrack(() => void primeProfiles(users));
	});
	onMount(() => onRefocus(() => void primeProfiles(people)));
</script>

<div class="w-full">
	{#if loading}
		<ol
			class="m-0 list-none border-t border-border p-0"
			aria-busy="true"
			aria-label={$_('jawab.lists.loading')}
		>
			{#each [0, 1, 2] as n (n)}
				<li class="flex gap-4 border-b border-border px-3 py-4">
					<span class="h-11 w-24 animate-pulse rounded-lg bg-muted"></span>
					<span class="flex flex-1 flex-col gap-2">
						<span class="h-5 w-2/3 animate-pulse rounded bg-muted"></span>
						<span class="h-4 w-full animate-pulse rounded bg-muted"></span>
					</span>
				</li>
			{/each}
		</ol>
	{:else if items.length === 0}
		{@render empty?.()}
	{:else}
		<ol class="m-0 list-none border-t border-border p-0">
			{#each items as item, i (item.thread.ref.subpath + '/' + item.thread.shortname)}
				<JawabRow
					{item}
					ctx={{ ...ctx, duplicates }}
					qa={isQa(item.thread, forum.settings)}
					answers={answersOf(item.thread)}
					poster={posterOf(item.thread)}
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
