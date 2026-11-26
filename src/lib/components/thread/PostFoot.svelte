<!--
  What a post's footer holds, as every layout's post draws it (Default's PostItem, Classic's
  ClassicPost, each in its own <footer>): the reactions, then PostActions and, for staff, ModMenu,
  both loaded once a session exists (memberParts: visitors never download them). A deleted post
  has no reactions or actions (staff keep ModMenu).
  Props: thread, reply? (the post is this reply; else the opening post), onquote? ((md, post) =>
  void), onreply? ((reply) => void: a reply's Reply button), spread? (a spacer after the
  reactions puts the actions at the footer's end), omitReactions? (reaction kinds the layout
  draws elsewhere: ReactionBar's `omit`).
-->
<script lang="ts">
	import { memberParts as parts } from '$lib/components/post/memberParts.svelte';
	import ReactionBar from '$lib/components/post/ReactionBar.svelte';
	import { catOf } from '$lib/model/access';
	import type { Reply, Thread } from '$lib/model/types';
	import { session } from '$lib/state/session.svelte';

	interface Props {
		thread: Thread;
		reply?: Reply;
		onquote?: (md: string, post: Thread | Reply) => void;
		onreply?: (post: Reply) => void;
		spread?: boolean;
		omitReactions?: readonly string[];
	}

	let { thread, reply, onquote, onreply, spread = false, omitReactions }: Props = $props();

	const post = $derived<Thread | Reply>(reply ?? thread);
	const moderates = $derived(session.access.canModerate(catOf(thread)));
</script>

{#if !post.body.deleted}
	<ReactionBar post={post.ref} category={catOf(thread)} omit={omitReactions} />
	{#if spread}<span class="flex-1"></span>{/if}
	{#if parts.PostActions}
		<parts.PostActions
			{thread}
			{reply}
			onquote={onquote && ((md) => onquote?.(md, post))}
			onreply={reply && onreply && (() => onreply?.(reply))}
		/>
	{/if}
{/if}
{#if moderates && parts.ModMenu}
	<parts.ModMenu {thread} {reply} />
{/if}
