<!--
  A checklist of the forum's live custom roles (neither being deleted nor still to apply on the
  server: the ones that can be given), each as an outline chip with its name. With none, a line
  and a link to the Roles page instead. Used by the group form and the Users page's Custom roles
  dialog.
  Props: selected ($bindable role keys; keys that are not listed here, such as a role being
  deleted, stay as they are), disabled?, testid? (the list's data-testid).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Badge } from '$lib/components/ui/badge';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { customRoleLabel, inRoleOrder } from '$lib/forum/admin/userTags';
	import { liveRoleKeys } from '$lib/forum/badges/rules';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		selected: string[];
		disabled?: boolean;
		testid?: string;
	}

	let { selected = $bindable(), disabled = false, testid }: Props = $props();

	const defs = $derived(forum.settings?.custom_roles ?? []);
	const live = $derived(liveRoleKeys(defs));
	const roles = $derived(defs.filter((d) => live.includes(d.key)));

	/** In definition order, so ticking a role and unticking it again is no edit. */
	function setRole(key: string, on: boolean): void {
		const next = selected.filter((k) => k !== key);
		if (on) next.push(key);
		selected = inRoleOrder(next, defs);
	}
</script>

{#if roles.length}
	<div class="flex flex-wrap gap-2" data-testid={testid}>
		{#each roles as r (r.key)}
			{@const on = selected.includes(r.key)}
			<label
				class={cn(
					'flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-2.5 transition-colors has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60',
					on ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/60'
				)}
				data-role={r.key}
			>
				<Checkbox checked={on} {disabled} onCheckedChange={(c) => setRole(r.key, c === true)} />
				<Badge variant="outline">{customRoleLabel(r, i18n.locale)}</Badge>
			</label>
		{/each}
	</div>
{:else}
	<p class="text-sm text-muted-foreground">
		{$_('membertags.custom_roles_empty')}
		<a href={href('/admin/roles')} class="text-primary underline-offset-4 hover:underline">
			{$_('membertags.custom_roles_create')}
		</a>
	</p>
{/if}
