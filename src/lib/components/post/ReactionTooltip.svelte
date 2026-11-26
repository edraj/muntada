<!--
  The one "who reacted" tooltip that every ReactionBar of a page shares: the chips are triggers
  of a bits-ui tether, each carrying its text as the payload, so a page mounts one tooltip and
  one Tooltip.Provider instead of a tooltip per chip and a provider per bar. Moving from chip to
  chip skips the open delay, across bars too.
  A page calls `provideReactionTooltip()` while it initializes and renders
  `<ReactionTooltip {tether} />` once; a ReactionBar outside such a page renders its own.
  Props: tether.
-->
<script lang="ts" module>
	import { getContext, setContext } from 'svelte';
	import { Tooltip as TooltipPrimitive } from 'bits-ui';

	/** A tether whose triggers carry the tooltip's text. */
	export type ReactionTether = TooltipPrimitive.Tether<string>;

	const KEY = Symbol('reaction-tooltip');

	export function createReactionTether(): ReactionTether {
		return TooltipPrimitive.createTether<string>();
	}

	/** A page: the tether its ReactionBars use; render `<ReactionTooltip {tether} />` with it. */
	export function provideReactionTooltip(): ReactionTether {
		return setContext(KEY, createReactionTether());
	}

	/** A ReactionBar: the page's tether, or null when the page provides none. */
	export function reactionTooltip(): ReactionTether | null {
		return getContext<ReactionTether | undefined>(KEY) ?? null;
	}
</script>

<script lang="ts">
	import * as Tooltip from '$lib/components/ui/tooltip';

	let { tether }: { tether: ReactionTether } = $props();

	// A chip that goes away while its tooltip shows (its count fell to 0, the posts changed) leaves
	// the tether with no active trigger: close rather than stay open anchored to nothing.
	$effect(() => {
		if (tether.isOpen && tether.state.registry.activeTriggerId === null) tether.close();
	});
</script>

<Tooltip.Provider delayDuration={300}>
	<Tooltip.Root {tether}>
		{#snippet children({ payload })}
			<Tooltip.Content>
				<span dir="auto">{payload}</span>
			</Tooltip.Content>
		{/snippet}
	</Tooltip.Root>
</Tooltip.Provider>
