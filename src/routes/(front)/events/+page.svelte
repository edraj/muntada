<!--
  Events (/events): the threads with an event (model/event.ts) in the categories the reader can
  read. Upcoming, soonest first (happening now ones on top), and Past, latest first (read only
  once its tab opens), EVENTS_PAGE at a time with "Load more". Each row: the date block, the
  title, the category, when (in the reader's time) and where. No RSVP counts here (they would cost
  a read per event). Nothing but a note when events are switched off.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import CalendarIcon from '@lucide/svelte/icons/calendar';
	import CalendarOffIcon from '@lucide/svelte/icons/calendar-off';
	import MapPinIcon from '@lucide/svelte/icons/map-pin';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import { eventTimes } from '$lib/components/post/eventTimes';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { EVENTS_PAGE, eventsPage, type EventsTab } from '$lib/forum/events';
	import { i18n } from '$lib/i18n';
	import { eventStatus } from '$lib/model/event';
	import { threadUrl } from '$lib/model/paths';
	import { canonicalOrigin } from '$lib/model/seo';
	import { href } from '$lib/nav';
	import { absoluteUrl, eventsPagePath, threadPath } from '$lib/seo/head';
	import { useSeo } from '$lib/seo/page.svelte';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	const enabled = $derived(forum.settings?.features.events === true);
	const scopes = $derived(forum.settings ? session.access.scopes : []);
	const scopeKey = $derived(scopes.join(','));
	const tab = $derived<EventsTab>(
		page.url.searchParams.get('tab') === 'past' ? 'past' : 'upcoming'
	);

	/** "Now" for the lists: when the page (or the tab) opened, to the minute. */
	const now = $derived.by(() => {
		void tab;
		return untrack(() => Math.floor(Date.now() / 60_000) * 60_000);
	});

	let pageCount = $state(1);
	$effect(() => {
		void tab;
		pageCount = 1;
	});
	const pages = $derived.by(() => {
		if (!enabled || !scopes.length) return [];
		const sc = scopes;
		const t = tab;
		const at = now;
		return Array.from({ length: pageCount }, (_v, i) =>
			cached(
				`events:${t}:${scopeKey}:${at}:${i * EVENTS_PAGE}`,
				[...sc],
				() => eventsPage(sc, { tab: t, offset: i * EVENTS_PAGE, now: at }),
				{ onInvalidate: i === 0 ? 'refetch' : 'mark' }
			)
		);
	});
	const first = $derived(pages[0]);
	const last = $derived(pages.at(-1));
	const items = $derived.by(() => {
		const seen: Record<string, true> = {};
		return pages
			.flatMap((p) => p.data?.items ?? [])
			.filter((t) => {
				const k = `${t.ref.subpath}/${t.shortname}`;
				return !seen[k] && (seen[k] = true);
			});
	});
	const loading = $derived(!!first && !first.data && !first.error);
	const loadingMore = $derived(pageCount > 1 && !!last && !last.data && !last.error);
	const next = $derived(last?.data?.next ?? null);

	useSeo(() => {
		const origin = canonicalOrigin(
			forum.settings?.seo,
			typeof location !== 'undefined' ? location.origin : ''
		);
		return {
			kind: 'events',
			path: eventsPagePath(),
			items: items.map((t) => ({
				name: t.body.title,
				url: absoluteUrl(origin, threadPath(t.category, t.shortname))
			}))
		};
	});

	function show(t: EventsTab): void {
		void goto(href(t === 'past' ? '/events?tab=past' : '/events'), {
			replaceState: true,
			noScroll: true,
			keepFocus: true
		});
	}

	const tabClass =
		'inline-flex min-h-10 items-center rounded-lg px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-selected:bg-muted aria-selected:font-semibold';
</script>

<div class="flex flex-col gap-4" data-testid="events-page">
	<h1 class="text-xl font-semibold md:text-[22px] md:leading-tight">{$_('events.title')}</h1>

	{#if forum.settings && !enabled}
		<EmptyState title={$_('events.off')} icon={CalendarOffIcon} />
	{:else}
		<div role="tablist" aria-label={$_('events.title')} class="flex gap-1">
			{#each ['upcoming', 'past'] as const as t (t)}
				<button
					type="button"
					role="tab"
					aria-selected={tab === t}
					class={tabClass}
					onclick={() => show(t)}
					data-testid="events-tab-{t}"
				>
					{$_(`events.tab_${t}`)}
				</button>
			{/each}
		</div>

		<div role="tabpanel" aria-label={$_(`events.tab_${tab}`)}>
			{#if first?.error && !first.data}
				<EmptyState title={$_('events.load_failed')} description={first.error.message}>
					<Button variant="outline" onclick={() => first?.refresh()}>{$_('common.retry')}</Button>
				</EmptyState>
			{:else if loading || !forum.settings}
				<div class="flex flex-col gap-2" aria-busy="true" aria-label={$_('common.loading')}>
					{#each { length: 3 }, i (i)}
						<Skeleton class="h-20 rounded-lg" />
					{/each}
				</div>
			{:else if !items.length}
				<EmptyState
					title={$_(tab === 'past' ? 'events.empty_past' : 'events.empty_upcoming')}
					icon={CalendarIcon}
				/>
			{:else}
				<ul class="m-0 list-none border-t border-border p-0" data-testid="events-list">
					{#each items as t (t.ref.subpath + '/' + t.shortname)}
						{@const e = t.body.event!}
						{@const times = eventTimes(e, i18n.locale)}
						{@const live = eventStatus(e) === 'live'}
						<li
							class="flex items-start gap-3 border-b border-border px-1 py-3"
							data-testid="event-row"
						>
							<div
								class={cn(
									'flex w-14 shrink-0 flex-col items-center overflow-hidden rounded-lg border text-center',
									tab === 'past' ? 'border-border opacity-70' : 'border-border'
								)}
								aria-hidden="true"
							>
								<span
									class={cn(
										'w-full py-0.5 text-[11px] font-semibold',
										tab === 'past'
											? 'bg-muted text-muted-foreground'
											: 'bg-primary text-primary-foreground'
									)}>{times.month}</span
								>
								<span class="py-1 text-xl leading-none font-semibold tabular-nums">{times.day}</span
								>
							</div>
							<div class="flex min-w-0 flex-1 flex-col gap-1">
								<a
									href={href(threadUrl(t) as `/${string}`)}
									class="font-medium break-words text-foreground hover:underline"
									dir="auto">{t.body.title}</a
								>
								<p class="text-sm text-muted-foreground">
									{#if live}
										<span class="me-1.5 font-semibold text-success"
											>{$_('events.happening_now')}</span
										>
									{/if}
									<time datetime={new Date(e.start).toISOString()}>{times.when}</time>
								</p>
								<div
									class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
								>
									<CategoryChip category={forum.category(t.category) ?? t.category} size="sm" />
									{#if e.location}
										<span class="inline-flex min-w-0 items-center gap-1">
											<MapPinIcon class="size-3.5 shrink-0" aria-hidden="true" />
											<span class="truncate" dir="auto">{e.location}</span>
										</span>
									{/if}
								</div>
							</div>
						</li>
					{/each}
				</ul>
				{#if next !== null || loadingMore}
					<LoadMore
						onclick={() => {
							if (!loadingMore && next !== null) pageCount++;
						}}
						loading={loadingMore}
					/>
				{/if}
			{/if}
		</div>
	{/if}
</div>
