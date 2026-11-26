<!--
  The eight fixed access tiers (spec §7) as radio cards in plain words.
  Props: value ($bindable TierKey), name (radio group name), disabled?, legend? (translated),
  tiers? (the cards offered, in TIER_KEYS order; all eight by default).
  Each card's label comes from tierLabelKey ($lib/model/tiers), which access chips elsewhere use too.
-->

<script lang="ts">
	import { _ } from 'svelte-i18n';
	import EyeIcon from '@lucide/svelte/icons/eye';
	import LockIcon from '@lucide/svelte/icons/lock';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import UsersIcon from '@lucide/svelte/icons/users';
	import { TIERS, TIER_KEYS, tierLabelKey } from '$lib/model/tiers';
	import type { TierKey } from '$lib/model/types';
	import { cn } from '$lib/utils';

	interface Props {
		value: TierKey;
		name: string;
		disabled?: boolean;
		legend?: string;
		tiers?: readonly TierKey[];
	}

	let { value = $bindable(), name, disabled = false, legend, tiers = TIER_KEYS }: Props = $props();

	const ICONS = { public: EyeIcon, members: UsersIcon, staff: ShieldIcon, roles: LockIcon };
</script>

<fieldset class="flex flex-col gap-2" {disabled}>
	{#if legend}<legend class="mb-2 text-sm font-medium">{legend}</legend>{/if}
	<div class="grid gap-2">
		{#each tiers as tier (tier)}
			{@const Icon = ICONS[TIERS[tier].read]}
			<label
				class={cn(
					'flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50',
					value === tier ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/60',
					disabled && 'cursor-not-allowed opacity-60'
				)}
			>
				<input
					type="radio"
					class="sr-only"
					{name}
					value={tier}
					checked={value === tier}
					onchange={() => (value = tier)}
				/>
				<!-- the icon tile is centred on the name and hint, like the other icon tiles in the admin -->
				<span
					class={cn(
						'flex size-7 shrink-0 items-center justify-center rounded-md',
						value === tier ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
					)}
				>
					<Icon class="size-4" aria-hidden="true" />
				</span>
				<span class="flex min-w-0 flex-col gap-0.5">
					<span class="text-sm font-medium">{$_(tierLabelKey(tier))}</span>
					<span class="text-xs text-muted-foreground">{$_(`customize.tier_${tier}_hint`)}</span>
				</span>
			</label>
		{/each}
	</div>
</fieldset>
