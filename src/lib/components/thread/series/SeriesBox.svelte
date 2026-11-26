<!--
  A thread's series (round 3, model/series.ts), in every layout under the opening post: the series'
  title, "Part 2 of 5", its parts as links (this thread marked), and Previous / Next. It finds the
  series with one query (cachedThreadSeries: the thread's key, in its author's folder) and reads the
  parts the reader can read (cachedSeriesParts: one query per reading scope); only those show,
  numbered among themselves. Nothing shows while it loads, when the thread is in no series, on a
  forum not updated since series came (the query is empty), or when it fails.
  The author edits the series here (rename, reorder, take threads out, delete), and a forum admin
  may delete it: SeriesEditDialog, loaded when first opened (visitors never download it). More than
  SHOWN_MAX parts fold behind "Show all N parts".
  Props: thread, class? (the layout's card look).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import LibraryBigIcon from '@lucide/svelte/icons/library-big';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import TrashIcon from '@lucide/svelte/icons/trash-2';
	import type SeriesEditDialog from './SeriesEditDialog.svelte';
	import { formatNumber } from '$lib/format';
	import { cachedSeriesParts, cachedThreadSeries } from '$lib/forum/series';
	import { i18n } from '$lib/i18n';
	import { scopeOf } from '$lib/model/access';
	import { threadKey, threadUrl } from '$lib/model/paths';
	import { seriesView, type Series } from '$lib/model/series';
	import type { Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		thread: Thread;
		class?: string;
	}

	let { thread, class: className }: Props = $props();

	/** Up to this many parts show as a list; more fold behind "Show all". */
	const SHOWN_MAX = 7;

	const uid = $props.id();
	const num = (n: number) => formatNumber(n, i18n.locale);

	const seriesQ = $derived(
		forum.settings && !thread.body.deleted && thread.uuid ? cachedThreadSeries(thread) : null
	);
	const series = $derived(seriesQ?.data ?? null);
	/** Where the reader reads, and this thread's own category should no scope hold it. */
	const scopes = $derived.by(() => {
		const sc = forum.settings ? session.access.scopes : [];
		return scopeOf(thread.ref.subpath, sc) ? sc : [...sc, thread.ref.subpath];
	});
	const partsQ = $derived(series ? cachedSeriesParts(series, scopes) : null);
	const view = $derived.by(() => {
		const found = partsQ?.data;
		if (!series || !found) return null;
		// the reader is reading this thread: it counts whatever the queries found
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a lookup, never rendered
		const all = new Map(found);
		all.set(threadKey(thread), thread);
		const v = seriesView(series, all, thread);
		return v.at >= 0 ? v : null;
	});

	const me = $derived(session.user?.shortname ?? null);
	const owns = $derived(!!series && session.isMember && !session.suspended && me === series.author);
	const adminDeletes = $derived(!!series && !owns && session.role === 'admin');

	let expanded = $state(false);
	const folded = $derived(!!view && view.parts.length > SHOWN_MAX && !expanded);

	// ── The editor (the author's, or a forum admin's delete), loaded when first opened.
	// It edits the series and parts as they were when it opened (a save refreshes both under it).
	let Editor = $state.raw<typeof SeriesEditDialog | null>(null);
	let editorOpen = $state(false);
	let editing = $state.raw<{
		mode: 'edit' | 'delete';
		series: Series;
		found: ReadonlyMap<string, Thread>;
	} | null>(null);
	async function openEditor(mode: 'edit' | 'delete'): Promise<void> {
		const s = series;
		const found = partsQ?.data;
		if (!s || !found) return;
		Editor ??= (await import('./SeriesEditDialog.svelte')).default;
		editing = { mode, series: s, found };
		editorOpen = true;
	}

	const step =
		'inline-flex min-h-11 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:min-h-9';
	const tool =
		'inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:min-h-8';
</script>

{#if view && series}
	<nav
		class={cn(
			'rounded-lg border border-border bg-card px-4 py-3.5 text-card-foreground',
			className
		)}
		aria-label={$_('series.box_label', { values: { title: view.title } })}
		data-testid="series-box"
	>
		<div class="flex flex-wrap items-start gap-x-3 gap-y-1">
			<LibraryBigIcon class="mt-0.5 size-4.5 shrink-0 text-muted-foreground" aria-hidden="true" />
			<div class="min-w-0 flex-1">
				<p class="text-xs font-medium text-muted-foreground">{$_('series.label')}</p>
				<!-- isolated, so a title in the other script lines up with the label above it -->
				<p class="text-[15px] leading-snug font-semibold break-words">
					<bdi>{view.title}</bdi>
				</p>
				<p class="mt-0.5 text-[13px] text-muted-foreground tabular-nums" data-testid="series-part">
					{$_('series.part_of', {
						values: { n: num(view.at + 1), total: num(view.parts.length) }
					})}
				</p>
			</div>
			{#if owns}
				<button type="button" class={tool} onclick={() => openEditor('edit')}>
					<PencilIcon class="size-3.5" aria-hidden="true" />{$_('series.edit')}
				</button>
			{:else if adminDeletes}
				<button type="button" class={tool} onclick={() => openEditor('delete')}>
					<TrashIcon class="size-3.5" aria-hidden="true" />{$_('series.delete')}
				</button>
			{/if}
		</div>

		{#if !folded}
			<h2 id="{uid}-parts" class="sr-only">{$_('series.parts_heading')}</h2>
			<ol class="mt-2.5 flex flex-col gap-0.5" aria-labelledby="{uid}-parts">
				{#each view.parts as p (p.thread.uuid)}
					{@const here = p.n === view.at + 1}
					<li>
						<a
							href={href(threadUrl(p.thread) as `/${string}`)}
							aria-current={here ? 'page' : undefined}
							class={cn(
								'flex min-h-11 items-baseline gap-2 rounded-md px-2 py-1.5 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:min-h-0',
								here
									? 'bg-accent font-semibold text-accent-foreground'
									: 'text-foreground hover:bg-accent/60'
							)}
						>
							<span class="w-6 shrink-0 text-end text-muted-foreground tabular-nums"
								>{num(p.n)}</span
							>
							<span class="min-w-0 break-words" dir="auto">{p.thread.body.title}</span>
							{#if here}<span class="sr-only">{$_('series.this_thread')}</span>{/if}
						</a>
					</li>
				{/each}
			</ol>
		{/if}
		{#if view.parts.length > SHOWN_MAX}
			<button
				type="button"
				class={cn(tool, 'mt-1')}
				aria-expanded={!folded}
				onclick={() => (expanded = !expanded)}
			>
				{folded
					? $_('series.show_all', {
							values: { count: view.parts.length, n: num(view.parts.length) }
						})
					: $_('series.hide_all')}
			</button>
		{/if}

		{#if view.prev || view.next}
			<div
				class="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5"
			>
				{#if view.prev}
					<a
						href={href(threadUrl(view.prev) as `/${string}`)}
						class={cn(step, '-ms-2')}
						rel="prev"
						aria-label={$_('series.previous_label', { values: { title: view.prev.body.title } })}
						data-testid="series-prev"
					>
						<ChevronLeftIcon class="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
						<span class="shrink-0">{$_('series.previous')}</span>
						<span class="hidden truncate font-normal text-muted-foreground sm:inline" dir="auto">
							{view.prev.body.title}
						</span>
					</a>
				{:else}
					<span></span>
				{/if}
				{#if view.next}
					<a
						href={href(threadUrl(view.next) as `/${string}`)}
						class={cn(step, 'ms-auto -me-2')}
						rel="next"
						aria-label={$_('series.next_label', { values: { title: view.next.body.title } })}
						data-testid="series-next"
					>
						<span class="hidden truncate font-normal text-muted-foreground sm:inline" dir="auto">
							{view.next.body.title}
						</span>
						<span class="shrink-0">{$_('series.next')}</span>
						<ChevronRightIcon class="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
					</a>
				{/if}
			</div>
		{/if}
	</nav>
{/if}

{#if Editor && editing}
	<Editor
		bind:open={editorOpen}
		mode={editing.mode}
		series={editing.series}
		found={editing.found}
	/>
{/if}
