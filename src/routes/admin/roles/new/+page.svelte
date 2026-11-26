<!-- A new role on a page of its own (opened from the list's New role link). -->
<script lang="ts">
	import { page } from '$app/state';
	import FormPageSkeleton from '$lib/components/admin/FormPageSkeleton.svelte';
	import { readFrom } from '$lib/forum/admin/adminLists';
	import { forum } from '$lib/state/forum.svelte';
	import RoleEditor from '../_components/RoleEditor.svelte';

	const from = $derived(readFrom(page.url.searchParams));
</script>

{#if !forum.settings}
	<!-- the matrix needs the forum's categories, which load with the settings -->
	<FormPageSkeleton />
{:else}
	<RoleEditor original={null} {from} />
{/if}
