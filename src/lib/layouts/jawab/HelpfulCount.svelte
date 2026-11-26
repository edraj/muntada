<!--
  A question's helpful count: how many reactions of the forum's helpful kind its opening post
  has. Read once, when the element first comes into view (inView), through the card data's one
  entry for the post's reactions; nothing shows while it loads, when it fails, when the count is
  zero, or when the forum has no helpful kind (reactions off). Props: thread.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { formatNumber } from '$lib/format';
	import { helpfulKindOf } from '$lib/forum/settings';
	import { i18n } from '$lib/i18n';
	import ReactionIcon from '$lib/components/post/ReactionIcon.svelte';
	import { isBuiltinReactionKind } from '$lib/model/reactionIcons';
	import type { Thread } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { cardReactions } from '../cardData';
	import { inView } from '../inView';

	let { thread }: { thread: Thread } = $props();

	const kind = $derived(helpfulKindOf(forum.settings));
	let seen = $state(false);
	const onEnter = () => (seen = true);

	const reactions = $derived(seen && kind ? cardReactions(thread) : null);
	const n = $derived(
		reactions?.data && !reactions.error ? reactions.data.filter((r) => r.kind === kind).length : 0
	);
	const label = $derived(
		kind && isBuiltinReactionKind(kind) ? $_(`engage.kind_${kind}`) : (kind ?? '')
	);
</script>

{#if kind}
	<span
		class="inline-flex min-h-4 items-center gap-1 text-xs tabular-nums"
		{@attach inView(onEnter)}
	>
		{#if n > 0}
			<ReactionIcon {kind} class="size-3.5" />
			<span aria-hidden="true">{formatNumber(n, i18n.locale)}</span>
			<span class="sr-only">
				{$_('engage.reaction_label', { values: { kind: label, count: n } })}
			</span>
		{/if}
	</span>
{/if}
