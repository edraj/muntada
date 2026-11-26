<!--
  Picks a reaction kind's icon (Admin › Settings): a button showing the chosen icon opens a grid
  of every reaction icon (model/reactionIcons.ts); choosing one closes it.
  Props: value ($bindable icon key, '' = none yet: the trigger shows a "pick one" face), label
  (the trigger's accessible name, translated), color? (a color key the trigger's icon draws in),
  class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import FaceSlightlySmilingPlusIcon from '@lucide/svelte/icons/face-slightly-smiling-plus';
	import { reactionIconComponent } from '$lib/components/post/ReactionIcon.svelte';
	import * as Popover from '$lib/components/ui/popover';
	import { i18n } from '$lib/i18n';
	import { isReactionColorKey, reactionColorStyle } from '$lib/model/reactionColors';
	import { REACTION_ICON_KEYS, isReactionIconKey } from '$lib/model/reactionIcons';
	import { cn } from '$lib/utils';

	interface Props {
		value: string;
		label: string;
		/** The kind's color key: the trigger's icon draws in it (plain or none: the text color). */
		color?: string;
		class?: string;
	}

	let { value = $bindable(), label, color, class: className }: Props = $props();

	let open = $state(false);
	const tint = $derived(isReactionColorKey(color) ? reactionColorStyle(color) : undefined);
	const Chosen = $derived(
		isReactionIconKey(value) ? reactionIconComponent(value) : FaceSlightlySmilingPlusIcon
	);

	function pick(key: string): void {
		value = key;
		open = false;
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		type="button"
		class={cn(
			'inline-flex size-8 shrink-0 items-center justify-center rounded-md border transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
			isReactionIconKey(value)
				? 'border-border text-foreground'
				: 'border-dashed border-input text-muted-foreground',
			className
		)}
		title={label}
		aria-label={label}
	>
		<Chosen
			class={cn('size-4', tint && isReactionIconKey(value) && 'reaction-color')}
			style={tint && isReactionIconKey(value) ? `${tint};color:var(--reaction)` : undefined}
			aria-hidden="true"
		/>
	</Popover.Trigger>
	<Popover.Content
		role="dialog"
		aria-label={$_('customize.reaction_icon_pick')}
		dir={i18n.dir}
		class="w-auto p-2"
	>
		<div class="grid grid-cols-6 gap-1">
			{#each REACTION_ICON_KEYS as key (key)}
				{@const Icon = reactionIconComponent(key)}
				<button
					type="button"
					data-reaction-icon={key}
					aria-pressed={value === key}
					aria-label={key}
					title={key}
					class={cn(
						'flex size-9 items-center justify-center rounded-md border transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
						value === key
							? 'border-primary bg-primary/10 text-primary'
							: 'border-transparent hover:bg-muted'
					)}
					onclick={() => pick(key)}
				>
					<Icon class="size-4" aria-hidden="true" />
				</button>
			{/each}
		</div>
	</Popover.Content>
</Popover.Root>
