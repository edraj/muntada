<!--
  "Load more" paging button.
  Props: onclick (loads the next page), loading? (shows a spinner and disables), remaining?
  (how many items are left, when known), label? (already translated; default front.load_more),
  class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { cn } from '$lib/utils';

	interface Props {
		onclick: () => void;
		loading?: boolean;
		remaining?: number;
		label?: string;
		class?: string;
	}

	let { onclick, loading = false, remaining, label, class: className }: Props = $props();

	const text = $derived(
		label ??
			(remaining && remaining > 0
				? $_('front.load_more_count', {
						values: { count: remaining, n: formatNumber(remaining, i18n.locale) }
					})
				: $_('front.load_more'))
	);
</script>

<div class={cn('flex justify-center py-2', className)}>
	<Button variant="outline" disabled={loading} aria-busy={loading} {onclick}>
		{#if loading}
			<LoaderCircleIcon class="animate-spin" aria-hidden="true" />
			{$_('front.loading_more')}
		{:else}
			{text}
		{/if}
	</Button>
</div>
