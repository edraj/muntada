<!--
  A role's status as a chip (custom roles spec, "Changes that need the sign-in"): Applied,
  Not applied (the server doesn't allow what the role says yet: an apply that failed or didn't
  finish) or Being deleted. The two that need Apply now or Finish deleting say so in a tooltip
  and to screen readers.
  Props: role.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import CircleDashedIcon from '@lucide/svelte/icons/circle-dashed';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import { roleStatus } from '$lib/model/customRoles';
	import type { CustomRole } from '$lib/model/types';
	import { cn } from '$lib/utils';

	let { role }: { role: CustomRole } = $props();

	const status = $derived(roleStatus(role));
	const LOOK = {
		applied: { icon: CircleCheckIcon, label: 'roles.status_applied', hint: null },
		not_applied: {
			icon: CircleDashedIcon,
			label: 'roles.status_not_applied',
			hint: 'roles.status_not_applied_hint'
		},
		deleting: {
			icon: TrashIcon,
			label: 'roles.status_deleting',
			hint: 'roles.status_deleting_hint'
		}
	} as const;
	const look = $derived(LOOK[status]);
</script>

<span
	class={cn(
		'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
		status === 'applied'
			? 'bg-secondary text-secondary-foreground'
			: 'bg-destructive/10 text-destructive'
	)}
	title={look.hint ? $_(look.hint) : undefined}
	data-testid="role-status"
	data-status={status}
>
	<look.icon class="size-3.5 shrink-0" aria-hidden="true" />
	{$_(look.label)}
	{#if look.hint}<span class="sr-only">{$_(look.hint)}</span>{/if}
</span>
