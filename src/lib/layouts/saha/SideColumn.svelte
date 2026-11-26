<!--
  Saha's side column: on the home page a new member's welcome checklist first (from 1100px; it
  goes above the list below that); the forum card (name, tagline, total threads, total active
  today, New thread) on list pages, or the category card on a category page; "Active today" per category;
  Prefs live in the nav column and the header. Beside the content from 1100px, below it otherwise.
  Props: side (what `sideFor` returned), active (the threads active today per category key;
  undefined while loading).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { Button } from '$lib/components/ui/button';
	import WelcomeChecklist from '$lib/components/forum/welcome/WelcomeChecklist.svelte';
	import { formatNumber, pickText } from '$lib/format';
	import { cachedThreadCounts } from '$lib/forum/categoryCounts';
	import { i18n } from '$lib/i18n';
	import { categoryPath } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import type { Side } from '../shape';

	let { side, active }: { side: Side | null; active: ReadonlyMap<string, number> | undefined } =
		$props();

	const settings = $derived(forum.settings);
	const categories = $derived(forum.visibleCategories());
	const num = (n: number) => formatNumber(n, i18n.locale);

	const scopes = $derived(settings ? session.access.scopes : []);
	// The categories table's entry for the thread counts.
	const counts = $derived(scopes.length && side ? cachedThreadCounts(scopes) : null);

	const name = $derived(settings ? pickText(settings.name, i18n.locale) : '');
	const tagline = $derived(settings ? pickText(settings.tagline, i18n.locale) : '');
	const category = $derived(
		side?.kind === 'category' ? (categories.find((c) => c.key === side.key) ?? null) : null
	);
	const categoryName = $derived(
		category ? pickText(category.name, i18n.locale) || category.key : ''
	);
	const categoryText = $derived(category ? pickText(category.description, i18n.locale) : '');

	const totalThreads = $derived.by(() => {
		const data = counts?.data;
		if (!data) return null;
		return categories.reduce((n, c) => n + (data.get(categoryPath(c.tier, c.key)) ?? 0), 0);
	});
	const categoryThreads = $derived(
		category && counts?.data
			? (counts.data.get(categoryPath(category.tier, category.key)) ?? 0)
			: null
	);
	const totalActive = $derived(
		active ? categories.reduce((n, c) => n + (active.get(c.key) ?? 0), 0) : null
	);

	const activeRows = $derived(
		active
			? categories
					.map((c) => ({ c, n: active.get(c.key) ?? 0 }))
					.filter((r) => r.n > 0)
					.sort((a, b) => b.n - a.n)
			: []
	);

	const canStartHere = $derived(
		session.isMember &&
			(category
				? session.access.canStart(category)
				: categories.some((c) => session.access.canStart(c)))
	);
	const newHref = $derived(
		(category ? `/new?category=${encodeURIComponent(category.key)}` : '/new') as `/${string}`
	);
	const stat = 'flex flex-col gap-0.5 tabular-nums';
</script>

<aside class="flex flex-col gap-4" aria-label={$_('saha.shell.about')} data-testid="saha-side">
	<WelcomeChecklist spot="side" />
	{#if side}
		<section class="rounded-xl border border-border bg-card p-4" data-testid="saha-side-card">
			<h2 class="text-base font-semibold" dir="auto">
				<bdi>{side.kind === 'category' ? categoryName || side.key : name}</bdi>
			</h2>
			{#if side.kind === 'category' ? categoryText : tagline}
				<p class="mt-1 text-sm text-muted-foreground" dir="auto">
					{side.kind === 'category' ? categoryText : tagline}
				</p>
			{/if}
			<dl class="mt-3 grid grid-cols-2 gap-3 text-sm">
				<div class={stat}>
					<dt class="text-xs text-muted-foreground">{$_('saha.shell.threads')}</dt>
					<dd class="m-0 text-lg font-semibold">
						{#if (side.kind === 'category' ? categoryThreads : totalThreads) !== null}
							{num((side.kind === 'category' ? categoryThreads : totalThreads) ?? 0)}
						{:else}
							<span class="block h-5 w-8 animate-pulse rounded bg-muted" aria-hidden="true"></span>
						{/if}
					</dd>
				</div>
				<div class={stat}>
					<dt class="text-xs text-muted-foreground">{$_('saha.shell.active_today')}</dt>
					<dd class="m-0 text-lg font-semibold">
						{#if active}
							{num(side.kind === 'category' ? (active.get(side.key) ?? 0) : (totalActive ?? 0))}
						{:else}
							<span class="block h-5 w-8 animate-pulse rounded bg-muted" aria-hidden="true"></span>
						{/if}
					</dd>
				</div>
			</dl>
			{#if canStartHere}
				<Button href={href(newHref)} class="mt-4 min-h-11 w-full rounded-full">
					<PlusIcon aria-hidden="true" />
					{$_('common.new_thread')}
				</Button>
			{/if}
		</section>
	{/if}

	<section class="rounded-xl border border-border bg-card p-4">
		<h2 class="mb-2 text-sm font-semibold">{$_('saha.shell.active_today')}</h2>
		{#if !active}
			<span class="block h-4 w-24 animate-pulse rounded bg-muted" aria-hidden="true"></span>
		{:else if !activeRows.length}
			<p class="text-sm text-muted-foreground">{$_('saha.shell.none_active')}</p>
		{:else}
			<ul class="m-0 flex list-none flex-col gap-1 p-0">
				{#each activeRows as { c, n } (c.key)}
					<li>
						<a
							href={href(`/c/${encodeURIComponent(c.key)}`)}
							class="flex min-h-9 items-center gap-2 rounded-md px-1 text-sm hover:bg-muted"
						>
							<span
								class="size-2.5 shrink-0 rounded-[2px] bg-muted-foreground"
								style:background-color={c.color || null}
								aria-hidden="true"
							></span>
							<bdi class="min-w-0 flex-1 truncate">{pickText(c.name, i18n.locale) || c.key}</bdi>
							<span class="font-semibold tabular-nums">{num(n)}</span>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</aside>
