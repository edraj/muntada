<!-- A new group on a page of its own (opened from the list's New group link). -->
<script lang="ts">
	import { page } from '$app/state';
	import FormPageSkeleton from '$lib/components/admin/FormPageSkeleton.svelte';
	import { readFrom } from '$lib/forum/admin/adminLists';
	import { forum } from '$lib/state/forum.svelte';
	import GroupEditor from '../_components/GroupEditor.svelte';

	const from = $derived(readFrom(page.url.searchParams));
</script>

{#if !forum.settings}
	<!-- the tag checklist needs the forum's member tags -->
	<FormPageSkeleton />
{:else}
	<GroupEditor original={null} {from} />
{/if}
