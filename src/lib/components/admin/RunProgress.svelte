<!--
  A member tags bookkeeping run's progress: its title, "12 of 40" (or "Reading people and
  groups…" while `total` is still 0, before the run knows how many people it has), and a bar.
  Props: title (translated), done, total, hint? (translated, under the bar).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';

	interface Props {
		title: string;
		done: number;
		total: number;
		hint?: string;
	}

	let { title, done, total, hint }: Props = $props();

	const pct = $derived(total ? Math.round((done / total) * 100) : 0);
	const text = $derived(
		total
			? $_('membertags.progress', {
					values: { done: formatNumber(done, i18n.locale), total: formatNumber(total, i18n.locale) }
				})
			: $_('membertags.preparing')
	);
</script>

<div
	class="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-sm"
	role="status"
	data-testid="run-progress"
>
	<div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
		<p class="font-medium">{title}</p>
		<p class="text-muted-foreground tabular-nums">{text}</p>
	</div>
	<div
		class="h-2 overflow-hidden rounded-full bg-muted"
		role="progressbar"
		aria-label={title}
		aria-valuemin={0}
		aria-valuemax={total || 1}
		aria-valuenow={done}
		aria-valuetext={text}
	>
		<div class="h-full rounded-full bg-primary transition-all" style:width="{pct}%"></div>
	</div>
	{#if hint}<p class="text-xs text-muted-foreground">{hint}</p>{/if}
</div>
