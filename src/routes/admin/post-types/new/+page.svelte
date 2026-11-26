<!-- A new post type on a page of its own (opened from the list's New post type link). -->
<script lang="ts">
	import { page } from '$app/state';
	import FormPageSkeleton from '$lib/components/admin/FormPageSkeleton.svelte';
	import { readFrom } from '$lib/forum/admin/adminLists';
	import { forum } from '$lib/state/forum.svelte';
	import PostTypeEditor from '../_components/PostTypeEditor.svelte';

	const from = $derived(readFrom(page.url.searchParams));
</script>

{#if !forum.settings}
	<!-- the key check needs the other post types -->
	<FormPageSkeleton />
{:else}
	<PostTypeEditor original={null} {from} />
{/if}
