<!-- One member tag's edit page (/admin/tags/<key>); an unknown key shows "not found". -->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import TagsIcon from '@lucide/svelte/icons/tags';
	import FormPageSkeleton from '$lib/components/admin/FormPageSkeleton.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import { listPath, readFrom } from '$lib/forum/admin/adminLists';
	import type { MemberTag } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import MemberTagEditor from '../_components/MemberTagEditor.svelte';

	const key = $derived(page.params.key ?? '');
	const from = $derived(readFrom(page.url.searchParams));

	/**
	 * The tag as first found: a later reload of the forum data (a live event, another admin
	 * deleting it) neither swaps the form's starting point nor takes the form away.
	 */
	let kept = $state.raw<{ key: string; tag: MemberTag } | null>(null);
	const tag = $derived(
		kept?.key === key ? kept.tag : (forum.settings?.member_tags.find((t) => t.key === key) ?? null)
	);
	$effect(() => {
		if (tag && kept?.key !== key) kept = { key, tag };
	});
</script>

{#if tag}
	{#key key}
		<MemberTagEditor original={tag} {from} />
	{/key}
{:else if !forum.settings}
	<!-- tags load with the settings: until then a missing key is unknown, not absent -->
	<FormPageSkeleton />
{:else}
	<h1 class="sr-only">{$_('membertags.not_found')}</h1>
	<EmptyState
		icon={TagsIcon}
		title={$_('membertags.not_found')}
		description={$_('membertags.not_found_hint')}
	>
		<Button href={href(listPath('tags', from))} variant="outline">
			{$_('membertags.back')}
		</Button>
	</EmptyState>
{/if}
