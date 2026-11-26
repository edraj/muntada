<!--
  A part of the thread page that failed to load (the thread, its reply index, a page of replies):
  the error, and Retry.
  Props: error, onretry.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';

	let { error, onretry }: { error: Error; onretry: () => void } = $props();
</script>

<EmptyState title={$_('front.load_failed')} description={error.message}>
	<Button variant="outline" onclick={onretry}>{$_('common.retry')}</Button>
</EmptyState>
