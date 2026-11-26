<!--
  What a post's footer holds, as every layout's post draws it (Default's PostItem, Classic's
  ClassicPost, each in its own <footer>): the reactions, then Translate (TranslateButton: for
  everyone, visitors too, when the browser can translate the post) and Listen (ListenButton: for
  everyone too, when the browser has a voice for the post's language), PostActions and, for staff,
  ModMenu, both loaded once a session exists (memberParts: visitors never download them). A
  deleted post has no reactions or actions (staff keep ModMenu). While its thread's moderator
  selects replies (bulk moderation, "Select replies"), a reply's footer starts with its checkbox
  (the thread page's `replyPicker`, scoped to this thread; a range follows the page's order).
  Props: thread, reply? (the post is this reply; else the opening post), onquote? ((md, post) =>
  void), onreply? ((reply) => void: a reply's Reply button), spread? (a spacer after the
  reactions puts the actions at the footer's end), omitReactions? (reaction kinds the layout
  draws elsewhere: ReactionBar's `omit`).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import BulkCheck from '$lib/components/moderation/BulkCheck.svelte';
	import { replyExcerpt, replyOrder } from '$lib/components/moderation/replyPicks';
	import { memberParts as parts } from '$lib/components/post/memberParts.svelte';
	import ReactionBar from '$lib/components/post/ReactionBar.svelte';
	import { replyPicker } from '$lib/forum/admin/picker.svelte';
	import { catOf } from '$lib/model/access';
	import { repliesSubpath } from '$lib/model/paths';
	import type { Reply, Thread } from '$lib/model/types';
	import { session } from '$lib/state/session.svelte';
	import ListenButton from './listen/ListenButton.svelte';
	import TranslateButton from './translate/TranslateButton.svelte';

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
	const picking = $derived(
		!!reply && moderates && replyPicker.active && replyPicker.scope === repliesSubpath(thread.ref)
	);
</script>

{#if picking && reply}
	<BulkCheck
		picker={replyPicker}
		key={reply.shortname}
		item={reply}
		label={$_('bulkmod.pick_reply', {
			values: { name: reply.owner, text: replyExcerpt(reply) || '…' }
		})}
		order={replyOrder}
		group="replies"
	/>
{/if}

{#if !post.body.deleted}
	<ReactionBar post={post.ref} category={catOf(thread)} omit={omitReactions} />
	{#if spread}<span class="flex-1"></span>{/if}
	<TranslateButton {post} />
	<ListenButton {thread} {post} />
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
