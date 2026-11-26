<!--
  Delete a role, or finish deleting one (custom roles spec, "Delete"), on the Roles list and on
  the role's page. `ask(role)` opens the server-admin prompt, which says how many people and
  groups lose the role (roleHolders, read when it opens) and asks for the sign-in; a global
  administrator's own session is asked to confirm instead. Then deleteRole runs, with its
  progress while it updates the people who held the role. A step that fails is named, with Try
  again on the same session; people it could not update keep the role Being deleted and offer
  Try again too. Deleted: a toast, the forum reloaded, ondeleted.
  Props: busy ($bindable, true while deleting), ondeleted?(role).
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import RunProgress from '$lib/components/admin/RunProgress.svelte';
	import ServerAdminDialog from '$lib/components/admin/ServerAdminDialog.svelte';
	import type { DmartOps } from '$lib/dmart/client';
	import { localName } from '$lib/forum/admin/adminLists';
	import { deleteRole, roleHolders } from '$lib/forum/admin/customRoles';
	import { isolate } from '$lib/forum/badges/display';
	import { i18n } from '$lib/i18n';
	import type { CustomRole } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { PeopleLeft, roleErrorText } from './roleErrors';

	interface Props {
		busy?: boolean;
		ondeleted?: (r: CustomRole) => void;
	}

	let { busy = $bindable(false), ondeleted }: Props = $props();

	let target = $state.raw<CustomRole | null>(null);
	let holders = $state.raw<{ people: number; groups: number } | null>(null);
	/** The run's progress while it updates people (total 0 until it knows who). */
	let run = $state<{ done: number; total: number } | null>(null);
	let prompt = $state<ReturnType<typeof ServerAdminDialog> | null>(null);

	const name = $derived(target ? localName(target.name, target.key, i18n.locale) : '');
	const finishing = $derived(target?.retired === true);
	const body = $derived(
		holders
			? $_('roles.delete_body', {
					values: {
						people: $_('roles.delete_people', { values: { count: holders.people } }),
						groups: $_('roles.delete_groups', { values: { count: holders.groups } })
					}
				})
			: $_('roles.delete_body_unknown')
	);

	export async function ask(r: CustomRole): Promise<void> {
		target = r;
		holders = null;
		run = null;
		const key = r.key;
		roleHolders(key)
			.then((h) => {
				if (target?.key === key) holders = h;
			})
			.catch((e) => console.warn(`montada: could not count the holders of role ${key}`, e));
		await tick();
		await prompt?.start();
	}

	async function remove(ops: DmartOps): Promise<void> {
		const r = target;
		if (!r) return;
		busy = true;
		run = null;
		try {
			const res = await deleteRole(r.key, ops, {
				onProgress: (done, total) => (run = { done, total })
			});
			// some people still hold it: it stays Being deleted, and Try again finishes it
			if (res.failed.length) throw new PeopleLeft(res.failed.length);
		} finally {
			busy = false;
			// the role is retired from the first step on: the list shows it Being deleted
			await forum.load().catch((e) => console.warn('montada: could not reload the forum', e));
		}
	}

	function done(): void {
		const r = target;
		toast.success($_('roles.deleted'));
		if (r) ondeleted?.(r);
	}
</script>

<ServerAdminDialog
	bind:this={prompt}
	title={$_(finishing ? 'roles.finish_title' : 'roles.delete_title', {
		values: { name: isolate(name) }
	})}
	{body}
	confirmLabel={$_(finishing ? 'roles.finish_deleting' : 'roles.delete_role')}
	confirm
	destructive
	run={remove}
	errorText={roleErrorText}
	ondone={done}
>
	{#if run}
		<RunProgress title={$_('roles.deleting')} done={run.done} total={run.total} />
	{/if}
</ServerAdminDialog>
