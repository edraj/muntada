<!--
  Classic's category index (spec §6.5): the forums in the admin's sections, each a panel with a
  primary header (the name, how many forums, a collapse button remembered in this browser), the
  columns Forum, Threads, Replies and Last post, a BoardRow per forum, and a foot with the forum
  numbers and a legend. Forums with no section follow under "More forums". No props.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import CategoryIndexSkeleton from '$lib/components/lists/CategoryIndexSkeleton.svelte';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber, pickText } from '$lib/format';
	import { activeToday, COUNTS_MAX_AGE_MS, COUNTS_MIN_INTERVAL_MS } from '$lib/forum/lists';
	import { i18n } from '$lib/i18n';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { accessChip } from './accessChip';
	import BoardRow from './BoardRow.svelte';
	import { useBoards } from './boards.svelte';
	import { loadCollapsed, saveCollapsed } from './collapsed';
	import { groupIntoSections } from './sections';

	const settings = $derived(forum.settings);
	const scopes = $derived(settings ? session.access.scopes : []);
	const scopeKey = $derived(scopes.join(','));
	const groups = $derived(
		settings
			? groupIntoSections(forum.visibleCategories(), settings.sections, forum.categories)
			: []
	);
	const rows = $derived(groups.flatMap((g) => g.forums));
	const boards = useBoards(() => rows);
	const numbersQ = $derived(boards.numbersQ);
	const per = $derived(boards.per);
	const rolled = $derived(boards.rolled);
	const litSubs = $derived(boards.litSubs);
	const fresh = boards.fresh;
	const noSubs: ReadonlySet<string> = new Set();

	// The same entry as the shell's "Active today" (same key and options).
	const activeQ = $derived.by(() => {
		const sc = scopes;
		if (!sc.length) return null;
		const day = new Date().toDateString();
		return cached(`shell:active:${scopeKey}:${day}`, [...sc], () => activeToday(sc, new Date()), {
			maxAgeMs: COUNTS_MAX_AGE_MS,
			minIntervalMs: COUNTS_MIN_INTERVAL_MS
		});
	});

	// Read once as the page opens (an SPA: the browser is always there; storage may not be).
	let collapsed = $state<string[]>([...loadCollapsed()]);
	function toggle(key: string) {
		collapsed = collapsed.includes(key) ? collapsed.filter((k) => k !== key) : [...collapsed, key];
		saveCollapsed(collapsed);
	}

	const num = (n: number) => formatNumber(n, i18n.locale);
	const totals = $derived.by(() => {
		let threads = 0;
		let replies = 0;
		for (const n of per.values()) {
			threads += n.threads;
			replies += n.replies;
		}
		let today = 0;
		for (const n of activeQ?.data?.values() ?? []) today += n;
		return { threads, replies, today };
	});
	const grid = 'min-[760px]:grid-cols-[2.5rem_minmax(0,1fr)_5rem_5rem_15rem]';
</script>

<div class="flex flex-col gap-4">
	<h1 class="sr-only">{$_('shell.categories')}</h1>

	{#if !settings || (numbersQ && !numbersQ.data && !numbersQ.error)}
		<CategoryIndexSkeleton />
	{:else if numbersQ?.error && !numbersQ.data}
		<EmptyState title={$_('listpages.load_failed')} description={numbersQ.error.message}>
			<Button variant="outline" onclick={() => numbersQ?.refresh()}>{$_('common.retry')}</Button>
		</EmptyState>
	{:else if !groups.length}
		<EmptyState title={$_('listpages.empty_categories')} icon={LayoutGridIcon} />
	{:else}
		{#each groups as group (group.section?.key ?? '')}
			{@const key = group.section?.key ?? ''}
			{@const title = group.section
				? pickText(group.section.name, i18n.locale) || group.section.key
				: $_('classic.shell.more_forums')}
			{@const open = !collapsed.includes(key)}
			<section class="overflow-hidden rounded-md border border-border bg-card">
				<header class="flex items-center gap-3 bg-primary px-4 py-2 text-primary-foreground">
					<h2 class="min-w-0 flex-1 truncate text-[15px] font-semibold"><bdi>{title}</bdi></h2>
					<span class="text-[12.5px]">
						{$_('classic.lists.forums_count', {
							values: { count: group.forums.length, n: num(group.forums.length) }
						})}
					</span>
					<button
						type="button"
						class="inline-flex size-11 items-center justify-center rounded-md hover:bg-primary-foreground/15 focus-visible:ring-2 focus-visible:ring-primary-foreground focus-visible:outline-none md:size-8"
						aria-expanded={open}
						aria-controls={open ? `classic-section-${key || 'more'}` : undefined}
						aria-label={$_(
							open ? 'classic.lists.section_collapse' : 'classic.lists.section_expand',
							{
								values: { name: title }
							}
						)}
						onclick={() => toggle(key)}
					>
						<ChevronDownIcon
							class={cn('size-4 transition-transform', !open && '-rotate-90 rtl:rotate-90')}
							aria-hidden="true"
						/>
					</button>
				</header>
				{#if open}
					<div
						class={cn(
							'hidden gap-x-3 border-b border-border bg-muted/50 px-4 py-1.5 text-[12px] font-semibold text-muted-foreground min-[760px]:grid',
							grid
						)}
						aria-hidden="true"
					>
						<span></span>
						<span>{$_('classic.lists.col_forum')}</span>
						<span class="text-end">{$_('classic.lists.col_threads')}</span>
						<span class="text-end">{$_('lists.col_replies')}</span>
						<span>{$_('classic.lists.col_last_post')}</span>
					</div>
					<ul id={`classic-section-${key || 'more'}`} class="m-0 list-none p-0">
						{#each group.forums as r (r.category.key)}
							{@const n = rolled.get(r.category.key) ?? { threads: 0, replies: 0, last: null }}
							<BoardRow
								row={r}
								numbers={n}
								lit={fresh(n)}
								litSubs={litSubs.get(r.category.key) ?? noSubs}
								chip={session.isMember && !r.label
									? accessChip({
											canStart: session.access.canStart(r.category),
											canReply: session.access.canReply(r.category)
										})
									: null}
							/>
						{/each}
					</ul>
				{/if}
			</section>
		{/each}

		<footer
			class="flex flex-col gap-2 rounded-md border border-border bg-card px-4 py-3 text-[13px] text-muted-foreground"
		>
			<p class="m-0 flex flex-wrap items-center gap-x-4 gap-y-1">
				<span class="font-semibold text-foreground">{$_('classic.lists.forum_numbers')}</span>
				<span class="tabular-nums">
					{$_('classic.lists.threads_total', {
						values: { count: totals.threads, n: num(totals.threads) }
					})}
				</span>
				<span class="tabular-nums">
					{$_('classic.lists.replies_total', {
						values: { count: totals.replies, n: num(totals.replies) }
					})}
				</span>
				<span class="tabular-nums">
					{$_('classic.lists.active_total', { values: { n: num(totals.today) } })}
				</span>
			</p>
			<ul class="m-0 flex list-none flex-wrap items-center gap-x-5 gap-y-1 p-0 text-[12.5px]">
				<li class="flex items-center gap-1.5">
					<span class="size-3.5 rounded-sm bg-primary" aria-hidden="true"></span>
					{$_('classic.lists.legend_new')}
				</li>
				<li class="flex items-center gap-1.5">
					<span class="size-3.5 rounded-sm bg-muted ring-1 ring-border" aria-hidden="true"></span>
					{$_('classic.lists.legend_none')}
				</li>
				<li class="flex items-center gap-1.5">
					<span class="rounded-sm border border-border px-1.5 py-px text-[11px]" aria-hidden="true"
						>{$_('classic.lists.read_only')}</span
					>
					{$_('classic.lists.legend_read_only')}
				</li>
				<li class="flex items-center gap-1.5">
					<span class="rounded-sm border border-border px-1.5 py-px text-[11px]" aria-hidden="true"
						>{$_('classic.lists.replies_only')}</span
					>
					{$_('classic.lists.legend_replies_only')}
				</li>
			</ul>
		</footer>
	{/if}
</div>
