<!--
  Classic's pager on the thread page (spec §6.5, numbered pages): "Page N of M", Previous page,
  the page links (the first and last pages and those beside the current one, pagerItems; the
  current one `aria-current="page"`) and Next page, in a labelled nav (at the first or last page,
  Previous or Next stays there, disabled: `aria-disabled`). Each is a real link to
  `?page=n` (this URL's other parameters kept), so it opens in a new tab as usual; a plain click
  calls `ongo(n)` instead, which shows the page in place. Hidden when there is one page. Targets
  are 44px on phones.
  Props: page (from 1), count, ongo ((n) => void).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { page as here } from '$app/state';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { cn } from '$lib/utils';
	import { pagerItems } from './pager';

	let { page, count, ongo }: { page: number; count: number; ongo: (n: number) => void } = $props();

	const items = $derived(pagerItems(page, count));
	const num = (n: number) => formatNumber(n, i18n.locale);

	/** Page n's address: this URL with `?page=n`, its other parameters kept, no hash. */
	function to(n: number): string {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and read here, never kept
		const q = new URLSearchParams(here.url.searchParams);
		q.set('page', String(n));
		return `${here.url.pathname}?${q}`;
	}

	/** A plain click shows the page in place; a modified one (a new tab…) follows the link. */
	function go(e: MouseEvent, n: number) {
		if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
			return;
		e.preventDefault();
		ongo(n);
	}

	const link =
		'inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-md border border-border bg-card px-2.5 font-semibold text-foreground tabular-nums hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:h-9 md:min-w-9';
</script>

{#if count > 1}
	<nav aria-label={$_('classic.thread.pages')} class="flex flex-wrap items-center gap-1.5 text-sm">
		<span class="me-1 text-muted-foreground">
			{$_('classic.thread.page_of', { values: { page: num(page), count: num(count) } })}
		</span>
		{@render step(page - 1, page > 1, 'prev')}
		{#each items as n, i (n ?? `gap-${i}`)}
			{#if n === null}
				<span class="px-0.5 text-muted-foreground" aria-hidden="true">…</span>
			{:else}
				<a
					href={to(n)}
					class={cn(
						link,
						n === page && 'border-primary bg-primary text-primary-foreground hover:bg-primary'
					)}
					aria-current={n === page ? 'page' : undefined}
					onclick={(e) => go(e, n)}
				>
					{num(n)}
				</a>
			{/if}
		{/each}
		{@render step(page + 1, page < count, 'next')}
	</nav>
{/if}

<!-- Previous / Next page: at the first / last page it stays, disabled (no address, out of the tab
     order) rather than gone, so the focus stays where it was after going to that page. -->
{#snippet step(n: number, on: boolean, dir: 'prev' | 'next')}
	<a
		href={on ? to(n) : undefined}
		rel={on ? dir : undefined}
		role={on ? undefined : 'link'}
		aria-disabled={on ? undefined : 'true'}
		tabindex={on ? undefined : -1}
		class={cn(
			link,
			'aria-disabled:cursor-default aria-disabled:text-muted-foreground aria-disabled:hover:bg-card'
		)}
		onclick={(e) => (on ? go(e, n) : e.preventDefault())}
	>
		{#if dir === 'prev'}
			<ChevronLeftIcon class="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
			<span class="max-sm:sr-only">{$_('classic.thread.prev_page')}</span>
		{:else}
			<span class="max-sm:sr-only">{$_('classic.thread.next_page')}</span>
			<ChevronRightIcon class="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
		{/if}
	</a>
{/snippet}
