<!--
  Numbered pages with Previous and Next, as links (so a page opens in a new tab too), in a
  `nav` landmark named `label`. Shows the first and last pages, the current one and its
  neighbours, and an ellipsis for the pages left out; nothing at all when there is one page.
  Items look like the rail's (rounded, 14.5px, the current one semibold on an inset ring), in
  the colors of a page that sits on the card color.
  Props: page (current, 1-based), count (pages), href(page) (each page's address), label
  (translated), onpage?(page) (a plain click calls it instead of following the link: the list
  moves itself, e.g. to keep focus and scroll where they belong), class?.
  Usage: <Pager page={2} count={5} href={(n) => url(n)} label={pagesLabel} />
-->
<script lang="ts">
	import type { ResolvedPathname } from '$app/types';
	import { _ } from 'svelte-i18n';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { pageRange } from '$lib/pagination';
	import { cn } from '$lib/utils';

	interface Props {
		page: number;
		count: number;
		href: (page: number) => ResolvedPathname;
		label: string;
		onpage?: (page: number) => void;
		class?: string;
	}

	let { page, count, href, label, onpage, class: className }: Props = $props();

	const items = $derived(pageRange(page, count));
	const num = (n: number) => formatNumber(n, i18n.locale);

	const item =
		'inline-flex h-9 min-w-8 items-center justify-center gap-1.5 rounded-lg px-2 text-[14.5px] text-foreground tabular-nums outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-w-9 aria-[current=page]:bg-background aria-[current=page]:font-semibold aria-[current=page]:ring-1 aria-[current=page]:ring-border aria-[current=page]:ring-inset aria-disabled:pointer-events-none aria-disabled:text-muted-foreground aria-disabled:opacity-60';

	function go(e: MouseEvent, n: number): void {
		const plain = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
		if (!onpage || !plain || e.defaultPrevented) return;
		e.preventDefault();
		onpage(n);
	}
</script>

{#snippet step(to: number, enabled: boolean, rel: 'prev' | 'next')}
	<a
		href={enabled ? href(to) : undefined}
		role={enabled ? undefined : 'link'}
		aria-disabled={enabled ? undefined : 'true'}
		{rel}
		class={cn(item, 'px-2.5')}
		data-pager={rel}
		onclick={(e) => enabled && go(e, to)}
	>
		{#if rel === 'prev'}
			<ChevronLeftIcon class="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
			<span class="max-sm:sr-only">{$_('common.page_previous')}</span>
		{:else}
			<span class="max-sm:sr-only">{$_('common.page_next')}</span>
			<ChevronRightIcon class="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
		{/if}
	</a>
{/snippet}

{#if count > 1}
	<nav aria-label={label} class={cn('flex justify-center', className)}>
		<ul class="flex items-center gap-1">
			<li>{@render step(page - 1, page > 1, 'prev')}</li>
			{#each items as it, i (typeof it === 'number' ? it : `gap-${i}`)}
				<li>
					{#if it === 'gap'}
						<span
							class="inline-flex h-9 min-w-6 items-center justify-center text-muted-foreground"
							aria-hidden="true">…</span
						>
					{:else}
						<a
							href={href(it)}
							class={item}
							aria-current={it === page ? 'page' : undefined}
							aria-label={$_('common.page_n', { values: { n: num(it) } })}
							onclick={(e) => go(e, it)}>{num(it)}</a
						>
					{/if}
				</li>
			{/each}
			<li>{@render step(page + 1, page < count, 'next')}</li>
		</ul>
	</nav>
{/if}
