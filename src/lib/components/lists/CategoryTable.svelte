<!--
  The categories index (spec §6.2): the heading (for screen readers only on phones, where the
  list switcher names the page), then a ruled table of the categories the reader may see, each
  sub-forum under its parent: the name and description, the thread count and the threads active
  today. A parent the reader can't open is a plain row (its name and description, no link or
  numbers) over its sub-forums the reader can. It loads its own counts. Used by /categories, and by / when home.default_view is
  "categories". No props.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';
	import LockIcon from '@lucide/svelte/icons/lock';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import CategoryIndexSkeleton from '$lib/components/lists/CategoryIndexSkeleton.svelte';
	import { formatNumber, pickText } from '$lib/format';
	import { cachedThreadCounts } from '$lib/forum/categoryCounts';
	import { categoryTree, flattenTree } from '$lib/forum/categoryTree';
	import { activeToday, COUNTS_MAX_AGE_MS, COUNTS_MIN_INTERVAL_MS } from '$lib/forum/lists';
	import { i18n } from '$lib/i18n';
	import { categoryPath } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	const settings = $derived(forum.settings);
	const scopes = $derived(settings ? session.access.scopes : []);
	const scopeKey = $derived(scopes.join(','));
	const categories = $derived(forum.visibleCategories());
	const tagline = $derived(settings ? pickText(settings.tagline, i18n.locale) : '');

	// Writes and live events refetch the counts at most once a minute.
	const counts = $derived(scopes.length ? cachedThreadCounts(scopes) : null);
	// The same entry as the rail's "Active today" (same key and options), so the two agree and
	// load once.
	const active = $derived.by(() => {
		const sc = scopes;
		if (!sc.length) return null;
		const day = new Date().toDateString();
		return cached(`shell:active:${scopeKey}:${day}`, [...sc], () => activeToday(sc, new Date()), {
			maxAgeMs: COUNTS_MAX_AGE_MS,
			minIntervalMs: COUNTS_MIN_INTERVAL_MS
		});
	});

	const rows = $derived(flattenTree(categoryTree(categories, forum.categories)));
	/** A row's start padding by depth: a sub-forum sits under its parent's name. */
	const INDENT = ['', 'ps-6', 'ps-12'];
	const num = (n: number) => formatNumber(n, i18n.locale);
</script>

<div class="flex flex-col gap-4">
	<div class="flex flex-col gap-1">
		<h1 class="sr-only md:not-sr-only md:text-[22px] md:leading-tight md:font-semibold">
			{$_('shell.categories')}
		</h1>
		{#if tagline}
			<p class="text-sm text-muted-foreground" dir="auto" data-testid="forum-tagline">{tagline}</p>
		{/if}
	</div>

	{#if !settings}
		<!-- Categories load with the settings: none yet means not known yet, not none at all. -->
		<CategoryIndexSkeleton />
	{:else if !categories.length}
		<EmptyState title={$_('listpages.empty_categories')} icon={LayoutGridIcon} />
	{:else}
		<div class="w-full">
			<div
				class="hidden grid-cols-[minmax(0,1fr)_5.75rem_7.5rem] gap-x-4 border-y border-border px-8 py-2 text-[12.5px] font-semibold text-muted-foreground md:grid"
				aria-hidden="true"
			>
				<span>{$_('listpages.col_category')}</span>
				<span class="text-end">{$_('listpages.col_threads')}</span>
				<span class="text-end">{$_('listpages.col_active')}</span>
			</div>
			<ul class="m-0 list-none p-0">
				{#each rows as { category: c, link, depth } (c.key)}
					{@const threads = counts?.data?.get(categoryPath(c.tier, c.key)) ?? 0}
					{@const today = active?.data?.get(c.key) ?? 0}
					{@const description = pickText(c.description, i18n.locale)}
					{#if !link}
						<li
							class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-border px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_5.75rem_7.5rem] md:px-8"
							data-testid="category-label-row"
						>
							<div class={cn('flex min-w-0 items-start gap-3', INDENT[Math.min(depth, 2)])}>
								<span
									class="mt-1.5 size-2.5 shrink-0 rounded-[2px] bg-muted-foreground"
									style:background-color={c.color || null}
									aria-hidden="true"
								></span>
								<div class="min-w-0 text-muted-foreground">
									<bdi class="block text-[15.5px] leading-snug font-semibold break-words">
										{pickText(c.name, i18n.locale) || c.key}
									</bdi>
									{#if description}
										<p class="mt-0.5 text-[13px]" dir="auto">{description}</p>
									{/if}
								</div>
							</div>
						</li>
					{:else}
						<li
							class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-border px-4 py-3.5 hover:bg-muted/50 md:grid-cols-[minmax(0,1fr)_5.75rem_7.5rem] md:px-8"
							data-testid="category-row"
						>
							<div class={cn('flex min-w-0 items-start gap-3', INDENT[Math.min(depth, 2)])}>
								<span
									class="mt-1.5 size-2.5 shrink-0 rounded-[2px] bg-muted-foreground"
									style:background-color={c.color || null}
									aria-hidden="true"
								></span>
								<div class="min-w-0">
									<a
										href={href(`/c/${encodeURIComponent(c.key)}`)}
										class="block w-fit text-[15.5px] leading-snug font-semibold break-words hover:underline"
									>
										<bdi>{pickText(c.name, i18n.locale) || c.key}</bdi>
										{#if c.tier === 'priv'}
											<LockIcon
												class="ms-1.5 inline size-3.5 text-muted-foreground"
												aria-hidden="true"
											/>
											<span class="sr-only">{$_('front.private_category')}</span>
										{/if}
									</a>
									{#if description}
										<p class="mt-0.5 text-[13px] text-muted-foreground" dir="auto">{description}</p>
									{/if}
								</div>
							</div>

							<div class="flex flex-col items-end gap-0.5 tabular-nums">
								{#if counts?.data}
									<span class="text-[15px]">
										<span aria-hidden="true">{num(threads)}</span>
										<span class="sr-only">
											{$_('listpages.threads_count', {
												values: { count: threads, n: num(threads) }
											})}
										</span>
									</span>
								{:else}
									<span class="block h-4 w-8 animate-pulse rounded bg-muted" aria-hidden="true"
									></span>
								{/if}
								{#if active?.data}
									<span
										class={cn(
											'text-xs md:hidden',
											today ? 'font-semibold text-foreground' : 'text-muted-foreground'
										)}
									>
										<span aria-hidden="true"
											>{$_('listpages.active_short', { values: { n: num(today) } })}</span
										>
										<span class="sr-only">
											{$_('listpages.active_count', { values: { count: today, n: num(today) } })}
										</span>
									</span>
								{/if}
							</div>

							<div class="hidden text-end text-[13.5px] tabular-nums md:block">
								{#if active?.data}
									<span class={today ? 'font-semibold text-foreground' : 'text-muted-foreground'}>
										<span aria-hidden="true">{num(today)}</span>
										<span class="sr-only">
											{$_('listpages.active_count', { values: { count: today, n: num(today) } })}
										</span>
									</span>
								{:else}
									<span
										class="ms-auto block h-4 w-6 animate-pulse rounded bg-muted"
										aria-hidden="true"
									></span>
								{/if}
							</div>
						</li>
					{/if}
				{/each}
			</ul>
		</div>
	{/if}
</div>
