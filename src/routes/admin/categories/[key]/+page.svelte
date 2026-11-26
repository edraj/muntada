<!-- One category's edit page (/admin/categories/<key>); an unknown key shows "not found". -->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import FolderXIcon from '@lucide/svelte/icons/folder-x';
	import FormPageSkeleton from '$lib/components/admin/FormPageSkeleton.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import { listPath, readFrom } from '$lib/forum/admin/adminLists';
	import type { Category } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import CategoryEditor from '../_components/CategoryEditor.svelte';

	const key = $derived(page.params.key ?? '');
	const from = $derived(readFrom(page.url.searchParams));

	/**
	 * The category as first found: a later reload of the forum data (a live event, another
	 * admin deleting it) neither swaps the form's starting point nor takes the form away.
	 */
	let kept = $state.raw<{ key: string; cat: Category } | null>(null);
	const cat = $derived(kept?.key === key ? kept.cat : (forum.category(key) ?? null));
	$effect(() => {
		if (cat && kept?.key !== key) kept = { key, cat };
	});
</script>

{#if cat}
	{#key key}
		<CategoryEditor original={cat} {from} />
	{/key}
{:else if !forum.settings}
	<!-- categories load with the settings: until then a missing key is unknown, not absent -->
	<FormPageSkeleton />
{:else}
	<h1 class="sr-only">{$_('listpages.category_not_found')}</h1>
	<EmptyState
		icon={FolderXIcon}
		title={$_('listpages.category_not_found')}
		description={$_('customize.category_not_found_hint')}
	>
		<Button href={href(listPath('categories', from))} variant="outline">
			{$_('customize.back_to_categories')}
		</Button>
	</EmptyState>
{/if}
