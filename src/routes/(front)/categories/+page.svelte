<script lang="ts">
	import CategoryIndexSkeleton from '$lib/components/lists/CategoryIndexSkeleton.svelte';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { indexParts } from '$lib/layouts/indexParts';

	const parts = $derived(indexParts(pageLayout.forum));
</script>

{#if parts}<parts.CategoryIndex />{:else}<CategoryIndexSkeleton />{/if}
