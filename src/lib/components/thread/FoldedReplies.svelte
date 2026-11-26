<!--
  "Show N earlier replies", a ruled row: the replies before the one the thread opened at (or
  before the loaded window) are folded behind it. While an earlier page loads the button stays
  focusable (aria-disabled), so the keyboard focus is not lost.
  Props: count (the replies it stands for), loading? (an earlier page is loading), onclick, label?
  (already translated; default "Show N earlier replies").
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';

	interface Props {
		count: number;
		loading?: boolean;
		onclick: () => void;
		label?: string;
	}

	let { count, loading = false, onclick, label }: Props = $props();
</script>

<div class="flex justify-center border-b border-border py-4">
	<Button
		variant="outline"
		class="h-9 rounded-lg px-3"
		aria-disabled={loading || undefined}
		aria-busy={loading || undefined}
		onclick={() => {
			if (!loading) onclick();
		}}
	>
		{#if loading}
			<LoaderCircleIcon class="animate-spin" aria-hidden="true" />
			{$_('front.loading_more')}
		{:else}
			{label ??
				$_('thread.show_earlier', {
					values: { count, n: formatNumber(count, i18n.locale) }
				})}
		{/if}
	</Button>
</div>
