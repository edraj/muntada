<!-- One post type's edit page (/admin/post-types/<key>); an unknown key shows "not found". -->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import ShapesIcon from '@lucide/svelte/icons/shapes';
	import FormPageSkeleton from '$lib/components/admin/FormPageSkeleton.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import { listPath, readFrom } from '$lib/forum/admin/adminLists';
	import type { PostType } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import PostTypeEditor from '../_components/PostTypeEditor.svelte';

	const key = $derived(page.params.key ?? '');
	const from = $derived(readFrom(page.url.searchParams));

	/**
	 * The post type as first found: a later reload of the forum data (a live event, another
	 * admin deleting it) neither swaps the form's starting point nor takes the form away.
	 */
	let kept = $state.raw<{ key: string; type: PostType } | null>(null);
	const type = $derived(
		kept?.key === key ? kept.type : (forum.settings?.post_types.find((p) => p.key === key) ?? null)
	);
	$effect(() => {
		if (type && kept?.key !== key) kept = { key, type };
	});
</script>

{#if type}
	{#key key}
		<PostTypeEditor original={type} {from} />
	{/key}
{:else if !forum.settings}
	<!-- post types load with the settings: until then a missing key is unknown, not absent -->
	<FormPageSkeleton />
{:else}
	<h1 class="sr-only">{$_('customize.post_type_not_found')}</h1>
	<EmptyState
		icon={ShapesIcon}
		title={$_('customize.post_type_not_found')}
		description={$_('customize.post_type_not_found_hint')}
	>
		<Button href={href(listPath('post-types', from))} variant="outline">
			{$_('customize.back_to_post_types')}
		</Button>
	</EmptyState>
{/if}
