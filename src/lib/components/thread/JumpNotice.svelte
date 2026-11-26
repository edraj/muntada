<!--
  Where a jump to a linked post (`#<shortname>`) stands, above the thread: "Finding the linked
  post…" while it is placed or its page loads, or a note that it could not be found.
  Props: phase (null: no jump), rounded? (the note's corners).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import type { JumpPhase } from '$lib/forum/replyWindow';

	let { phase, rounded = 'rounded-lg' }: { phase: JumpPhase | null; rounded?: string } = $props();
</script>

{#if phase === 'locating' || phase === 'loading'}
	<p class="mb-3 text-sm text-muted-foreground" role="status">
		{$_('front.jump_locating')}
	</p>
{:else if phase === 'missing'}
	<p
		class="mb-3 {rounded} border border-dashed border-border px-4 py-2 text-sm text-muted-foreground"
		role="status"
	>
		{$_('front.jump_missing')}
	</p>
{/if}
