<!--
  One block of the home page's community panel: Classic gets a bordered card with a header strip
  like its boards, Default a plain section with a heading. Props: title, children (the body).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { pageLayout } from '$lib/layouts/current.svelte';

	let { title, children }: { title: string; children: Snippet } = $props();
	const classic = $derived(pageLayout.forum === 'classic');
</script>

{#if classic}
	<section class="overflow-hidden rounded-md border border-border bg-card">
		<header class="bg-primary px-4 py-2 text-primary-foreground">
			<h2 class="text-[15px] font-semibold">{title}</h2>
		</header>
		<div class="p-4">{@render children()}</div>
	</section>
{:else}
	<section class="flex flex-col gap-2">
		<h2 class="text-base font-semibold">{title}</h2>
		{@render children()}
	</section>
{/if}
