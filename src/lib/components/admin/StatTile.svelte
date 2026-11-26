<!--
  One dashboard number: a label, the value (formatted for the locale) and an optional icon.
  Props: label (translated), value (null/undefined while loading), icon? (a @lucide/svelte
  icon), href? (makes the tile a link), hint? (translated; the link's accessible description).
-->
<script lang="ts">
	import type UsersIcon from '@lucide/svelte/icons/users';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import type { ResolvedPathname } from '$app/types';
	import { cn } from '$lib/utils';

	interface Props {
		label: string;
		value: number | null | undefined;
		icon?: typeof UsersIcon;
		href?: ResolvedPathname;
		hint?: string;
		class?: string;
	}

	let { label, value, icon: Icon, href, hint, class: className }: Props = $props();

	const shown = $derived(typeof value === 'number' ? formatNumber(value, i18n.locale) : null);
	const base =
		'flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground';
</script>

{#snippet body()}
	<div class="flex items-center justify-between gap-2">
		<span class="text-sm font-medium text-muted-foreground">{label}</span>
		{#if Icon}
			<Icon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
		{/if}
	</div>
	{#if shown === null}
		<Skeleton class="h-8 w-16" />
	{:else}
		<span class="text-3xl font-semibold tracking-tight tabular-nums">{shown}</span>
	{/if}
{/snippet}

{#if href}
	<a
		{href}
		title={hint}
		class={cn(
			base,
			'transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
			className
		)}
	>
		{@render body()}
	</a>
{:else}
	<div class={cn(base, className)}>
		{@render body()}
	</div>
{/if}
