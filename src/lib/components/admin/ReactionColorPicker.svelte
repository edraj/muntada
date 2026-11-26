<!--
  Admin › Settings: picks a reaction kind's color from the palette (model/reactionColors.ts). The
  trigger shows the chosen color as a dot (plain: an outlined circle with a slash); the popover is
  an 8-column grid of named swatches, plain first. Props: value (bindable key), label (the
  trigger's accessible name), class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import BanIcon from '@lucide/svelte/icons/ban';
	import * as Popover from '$lib/components/ui/popover';
	import { i18n } from '$lib/i18n';
	import {
		REACTION_COLOR_KEYS,
		isReactionColorKey,
		reactionColorStyle,
		type ReactionColorKey
	} from '$lib/model/reactionColors';
	import { cn } from '$lib/utils';

	interface Props {
		value: string;
		label: string;
		class?: string;
	}

	let { value = $bindable(), label, class: className }: Props = $props();

	let open = $state(false);
	const chosen = $derived<ReactionColorKey>(isReactionColorKey(value) ? value : 'plain');

	function pick(key: ReactionColorKey): void {
		value = key;
		open = false;
	}
</script>

{#snippet dot(key: ReactionColorKey, size: string)}
	{#if key === 'plain'}
		<BanIcon class={cn(size, 'text-muted-foreground')} aria-hidden="true" />
	{:else}
		<span
			class={cn(size, 'reaction-color rounded-full bg-(--reaction)')}
			style={reactionColorStyle(key)}
			aria-hidden="true"
		></span>
	{/if}
{/snippet}

<Popover.Root bind:open>
	<Popover.Trigger
		type="button"
		class={cn(
			'inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
			className
		)}
		title={label}
		aria-label={label}
	>
		{@render dot(chosen, 'size-3.5')}
	</Popover.Trigger>
	<Popover.Content
		role="dialog"
		aria-label={$_('customize.reaction_color_pick')}
		dir={i18n.dir}
		class="w-auto p-2"
	>
		<div class="grid grid-cols-8 gap-1">
			{#each REACTION_COLOR_KEYS as key (key)}
				{@const name = $_(`customize.reaction_color_name_${key}`)}
				<button
					type="button"
					data-reaction-color={key}
					aria-pressed={chosen === key}
					aria-label={name}
					title={name}
					class={cn(
						'flex size-8 items-center justify-center rounded-full border-2 transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
						chosen === key ? 'border-foreground' : 'border-transparent'
					)}
					onclick={() => pick(key)}
				>
					{@render dot(key, 'size-5')}
				</button>
			{/each}
		</div>
	</Popover.Content>
</Popover.Root>
