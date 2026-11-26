<!--
  A post's vote column on Jawab's thread page (spec §7.3): the helpful button, which toggles the
  forum's helpful reaction (helpfulKindOf) on the post, with the count and "helpful" under it,
  then `follow` (the opening post's Follow, members only). The count is the post's reactions of
  that kind, from the thread's one shared reactions entry (as ReactionBar reads it); a vote shows
  at once while it saves, and then the thread's reactions entry is read again (and, for the
  question, the question list's helpful count: its card entry). Only those who may react in the category get the button: visitors see
  the count alone. With reactions off or no helpful kind, or on a deleted post, only Follow is
  left. A column from 768px up, a row below it (JawabPost places it).
  Props: thread, post (the PostRef voted on), follow?, deleted? (no vote), class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ThumbsUpIcon from '@lucide/svelte/icons/thumbs-up';
	import FollowButton from '$lib/components/thread/FollowButton.svelte';
	import { formatNumber } from '$lib/format';
	import { reactionsOf, setReaction, summarize, threadReactions } from '$lib/forum/reactions';
	import { helpfulKindOf } from '$lib/forum/settings';
	import { i18n } from '$lib/i18n';
	import { catOf } from '$lib/model/access';
	import { repliesSubpath } from '$lib/model/paths';
	import type { PostRef, Thread } from '$lib/model/types';
	import { refetchNow } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { cardReactionsKey } from '../cardData';
	import type { ThreadViewModel } from '../threadModel';

	interface Props {
		thread: Thread;
		post: PostRef;
		follow?: ThreadViewModel['follow'];
		deleted?: boolean;
		class?: string;
	}

	let { thread, post, follow, deleted = false, class: className }: Props = $props();

	const kind = $derived(deleted ? null : helpfulKindOf(forum.settings));
	const reactions = $derived(kind ? threadReactions(post) : null);
	const me = $derived(session.user?.shortname ?? null);
	const canVote = $derived(me !== null && session.access.canInteract(catOf(thread)));
	const row = $derived(kind ? summarize(reactionsOf(reactions?.data, post), me, [kind])[0] : null);

	/** My vote while it saves (shown at once); null when nothing is saving. */
	let saving = $state<boolean | null>(null);
	const mine = $derived(saving ?? row?.mine ?? false);
	const count = $derived.by(() => {
		const n = row?.count ?? 0;
		if (saving === null || !row || saving === row.mine) return n;
		return Math.max(0, n + (saving ? 1 : -1));
	});
	const n = $derived(formatNumber(count, i18n.locale));

	function mineInData(k: string): boolean {
		return reactionsOf(reactions?.data, post).some((r) => r.owner === me && r.kind === k);
	}

	async function toggle() {
		const k = kind;
		if (!k || !canVote || saving !== null) return;
		const want = !mine;
		saving = want;
		try {
			// the button says which way it goes: no read before the write
			await setReaction(post, k, want);
			// The thread's reactions entry only, as ReactionBar does. refresh() may hand back a
			// fetch that started before the write: then fetch once more.
			await reactions?.refresh();
			if (mineInData(k) !== want) await reactions?.refresh();
			// a vote on the question changes the question list's helpful count (its card entry)
			if (repliesSubpath(post) === repliesSubpath(thread.ref)) refetchNow(cardReactionsKey(post));
		} catch (e) {
			toast.error($_('engage.react_failed'), {
				description: e instanceof Error ? e.message : String(e)
			});
		} finally {
			saving = null;
		}
	}
</script>

{#if kind || follow}
	<div
		class={cn('flex items-center gap-2 md:flex-col md:items-center md:gap-1.5', className)}
		data-testid="jawab-votes"
	>
		{#if kind}
			{#if canVote}
				<button
					type="button"
					data-testid="jawab-vote"
					class={cn(
						'inline-flex size-11 items-center justify-center rounded-full border transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:size-10',
						mine
							? 'border-primary bg-primary text-primary-foreground'
							: 'border-border bg-card text-foreground hover:bg-muted'
					)}
					aria-pressed={mine}
					aria-disabled={saving !== null || undefined}
					aria-label={$_('jawab.thread.vote_label', { values: { count, n } })}
					onclick={toggle}
				>
					<ThumbsUpIcon class="size-4.5" aria-hidden="true" />
				</button>
			{/if}
			<p class="m-0 flex items-baseline gap-1 md:flex-col md:items-center md:gap-0">
				<span
					class="text-lg leading-none font-semibold tabular-nums"
					data-testid="jawab-votes-count">{n}</span
				>
				<span class="text-xs text-muted-foreground">{$_('jawab.thread.helpful')}</span>
			</p>
		{/if}
		{#if follow}
			<!-- from 768px the column is narrow: the bell alone (its name and title stay) -->
			<FollowButton
				{follow}
				class={cn(
					'min-h-11 gap-2 rounded-full px-3 max-md:ms-auto md:size-10 md:min-h-0 md:gap-0 md:p-0 md:text-[0px]',
					kind && 'md:mt-2'
				)}
			/>
		{/if}
	</div>
{/if}
