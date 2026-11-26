<!--
  One role's edit page (/admin/roles/<key>). The role comes from the forum's settings; an unknown
  key shows "not found", and a role being deleted can't be edited (the list's Finish deleting
  ends it).
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
	import FormPageSkeleton from '$lib/components/admin/FormPageSkeleton.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import { listPath, readFrom } from '$lib/forum/admin/adminLists';
	import type { CustomRole } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import RoleEditor from '../_components/RoleEditor.svelte';

	const key = $derived(page.params.key ?? '');
	const from = $derived(readFrom(page.url.searchParams));

	/**
	 * The role as first found: a later reload of the forum data (a live event, another admin
	 * deleting it) neither swaps the form's starting point nor takes the form away.
	 */
	let kept = $state.raw<{ key: string; role: CustomRole } | null>(null);
	const found = $derived(forum.settings?.custom_roles.find((r) => r.key === key) ?? null);
	const role = $derived(kept?.key === key ? kept.role : found && !found.retired ? found : null);
	$effect(() => {
		if (role && kept?.key !== key) kept = { key, role };
	});
</script>

{#if role}
	{#key key}
		<RoleEditor original={role} {from} />
	{/key}
{:else if !forum.settings}
	<!-- roles load with the settings: until then a missing key is unknown, not absent -->
	<FormPageSkeleton />
{:else}
	{@const deleting = found?.retired === true}
	<h1 class="sr-only">{deleting ? $_('roles.err_role_gone') : $_('roles.not_found')}</h1>
	<EmptyState
		icon={ShieldCheckIcon}
		title={deleting ? $_('roles.err_role_gone') : $_('roles.not_found')}
		description={deleting ? undefined : $_('roles.not_found_hint')}
	>
		<Button href={href(listPath('roles', from))} variant="outline">
			{$_('roles.back')}
		</Button>
	</EmptyState>
{/if}
