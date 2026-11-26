<!--
  A thread hit's excerpt under its row (search and tag pages); nothing when there is none.
  Props: text (the snippet).
-->
<script lang="ts">
	let { text }: { text: string } = $props();
</script>

{#if text}
	<p class="mt-1 line-clamp-2 text-sm text-muted-foreground" data-testid="hit-snippet">
		<bdi>{text}</bdi>
	</p>
{/if}
