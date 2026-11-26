<!--
  A message's reactions as small chips under its bubble, as a messenger shows them: only the kinds
  someone used, each with its count, the reader's own marked. Display only: the reaction buttons
  (the shared ReactionBar) are in the message's tools, with its other actions; on a touch screen,
  where those tools always show under the message with their counts, the chips stand aside. Reads the thread's
  one shared reactions entry (threadReactions), as every ReactionBar of the page does: no request of
  its own. Nothing when reactions are off or none was given. Props: post (the reply's PostRef).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { formatNumber } from '$lib/format';
	import { reactionsOf, summarize, threadReactions } from '$lib/forum/reactions';
	import { i18n } from '$lib/i18n';
	import ReactionIcon from '$lib/components/post/ReactionIcon.svelte';
	import { reactionColorKey, reactionColorStyle } from '$lib/model/reactionColors';
	import { isBuiltinReactionKind } from '$lib/model/reactionIcons';
	import type { PostRef } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	let { post }: { post: PostRef } = $props();

	const enabled = $derived(forum.settings?.features.reactions === true);
	const kinds = $derived(forum.settings?.features.reaction_kinds ?? []);
	// Two steps: a derived that creates the cache entry doesn't track the entry's own state.
	const reactions = $derived(enabled ? threadReactions(post) : null);
	const rows = $derived(
		summarize(reactionsOf(reactions?.data, post), session.user?.shortname ?? null, kinds).filter(
			(r) => r.count > 0
		)
	);
	const label = (kind: string) => (isBuiltinReactionKind(kind) ? $_(`engage.kind_${kind}`) : kind);
</script>

{#if enabled && rows.length}
	<ul
		class="m-0 mt-1 flex list-none flex-wrap gap-1.5 p-0 [@media(hover:none)]:hidden"
		aria-label={$_('engage.reactions')}
		data-testid="halqa-reactions"
	>
		{#each rows as r (r.kind)}
			{@const tint = r.mine
				? reactionColorStyle(reactionColorKey(r.kind, forum.settings?.features.reaction_colors))
				: undefined}
			<li
				class={cn(
					'inline-flex h-6.5 items-center gap-1 rounded-full border px-2 text-xs font-semibold text-foreground',
					tint
						? 'reaction-color border-(--reaction) bg-(--reaction)/10'
						: r.mine
							? 'border-primary bg-primary/10'
							: 'border-border bg-card'
				)}
				style={tint}
			>
				<ReactionIcon kind={r.kind} class={cn('size-3.5', r.mine && 'text-primary')} />
				<span class="tabular-nums" aria-hidden="true">{formatNumber(r.count, i18n.locale)}</span>
				<span class="sr-only">
					{$_('engage.reaction_label', {
						values: { kind: label(r.kind), count: formatNumber(r.count, i18n.locale) }
					})}
				</span>
			</li>
		{/each}
	</ul>
{/if}
