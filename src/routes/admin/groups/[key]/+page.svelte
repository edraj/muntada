<!--
  One group's edit page (/admin/groups/<key>): the group read fresh from /groups when the page
  opens (another admin may have changed it since the list was loaded), an unknown key shows
  "not found", a failed read a way to try again.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import UsersRoundIcon from '@lucide/svelte/icons/users-round';
	import FormPageSkeleton from '$lib/components/admin/FormPageSkeleton.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import { listPath, readFrom } from '$lib/forum/admin/adminLists';
	import { getGroup } from '$lib/forum/admin/groups';
	import type { MemberGroup } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import GroupEditor from '../_components/GroupEditor.svelte';

	const key = $derived(page.params.key ?? '');
	const from = $derived(readFrom(page.url.searchParams));

	/** The group as read when the page opened (null: there is none); kept while the page shows it. */
	let loaded = $state.raw<{ key: string; group: MemberGroup | null } | null>(null);
	let failed = $state(false);
	let attempt = $state(0);

	$effect(() => {
		const k = key;
		void attempt;
		let live = true;
		failed = false;
		getGroup(k)
			.then((group) => {
				if (live) loaded = { key: k, group };
			})
			.catch((e) => {
				console.error(`montada: could not read group ${k}`, e);
				if (live) failed = true;
			});
		return () => (live = false);
	});

	const current = $derived(loaded?.key === key ? loaded : null);
</script>

{#if failed && !current}
	<h1 class="sr-only">{$_('membertags.group_load_failed')}</h1>
	<EmptyState icon={UsersRoundIcon} title={$_('membertags.group_load_failed')}>
		<Button variant="outline" onclick={() => attempt++}>{$_('common.retry')}</Button>
		<Button href={href(listPath('groups', from))} variant="ghost">
			{$_('membertags.group_back')}
		</Button>
	</EmptyState>
{:else if !current || !forum.settings}
	<FormPageSkeleton />
{:else if current.group}
	{#key current.key}
		<GroupEditor original={current.group} {from} />
	{/key}
{:else}
	<h1 class="sr-only">{$_('membertags.group_not_found')}</h1>
	<EmptyState
		icon={UsersRoundIcon}
		title={$_('membertags.group_not_found')}
		description={$_('membertags.group_not_found_hint')}
	>
		<Button href={href(listPath('groups', from))} variant="outline">
			{$_('membertags.group_back')}
		</Button>
	</EmptyState>
{/if}
