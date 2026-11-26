<!-- A new member tag on a page of its own (opened from the list's New tag link). -->
<script lang="ts">
	import { page } from '$app/state';
	import FormPageSkeleton from '$lib/components/admin/FormPageSkeleton.svelte';
	import { readFrom } from '$lib/forum/admin/adminLists';
	import { forum } from '$lib/state/forum.svelte';
	import MemberTagEditor from '../_components/MemberTagEditor.svelte';

	const from = $derived(readFrom(page.url.searchParams));
</script>

{#if !forum.settings}
	<!-- the preview needs the forum's light and dark colours -->
	<FormPageSkeleton />
{:else}
	<MemberTagEditor original={null} {from} />
{/if}
