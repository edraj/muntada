<!-- A new category on a page of its own (opened from the list's New category link). -->
<script lang="ts">
	import { page } from '$app/state';
	import FormPageSkeleton from '$lib/components/admin/FormPageSkeleton.svelte';
	import { readFrom } from '$lib/forum/admin/adminLists';
	import { forum } from '$lib/state/forum.svelte';
	import CategoryEditor from '../_components/CategoryEditor.svelte';

	const from = $derived(readFrom(page.url.searchParams));
</script>

{#if !forum.settings}
	<!-- the blank form needs the post types and the other categories' order -->
	<FormPageSkeleton />
{:else}
	<CategoryEditor original={null} {from} />
{/if}
