<!--
  The home page's community block, above the thread list or category index: Top contributors, when
  its admin switch is on (nothing while the settings load). Who's online is not shown (the user's
  call, 2026-12-01): its switch, profile option and heartbeat stay, but no page draws it. No props.
-->
<script lang="ts">
	import { forum } from '$lib/state/forum.svelte';
	import TopContributors from './TopContributors.svelte';

	const features = $derived(forum.settings?.features);
</script>

{#if features?.top_contributors}
	<div class="mb-6" data-testid="community-panel">
		<TopContributors />
	</div>
{/if}
