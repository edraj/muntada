<!--
  One post on Jawab's thread page (spec §7.3): the question, or `reply` (an answer) when given.
  "Accepted answer" over an accepted answer, then two columns from 768px up: the vote column at
  the reading start (HelpfulVote: the helpful vote, and `follow` on the question) and the post's
  column: the content (PostBody: a quote's "In reply to", the text, and on the question its
  fields, poll and tags) and the foot (the other reactions, the post's actions and menus:
  PostFoot without the helpful kind, which the vote column draws; then the author card: "asked",
  "answered", "posted" or "replied" with the time, the avatar, the name and member tags). Under
  768px it is one column and the vote column a row above the foot.
  The post contract, as Default's PostItem and Classic's ClassicPost: the article is focusable
  (tabindex -1, `data-post`) for the page's `j`/`k`, with a focus ring; its `id` is the post's
  shortname (so `#<shortname>` lands on it) unless `anchor` is false (the accepted answer's copy
  under the question); read tracking reports once the post is passed (`onseen`, `settling`;
  observePass). A deleted post keeps its author card and Follow; its actions show to staff only.
  An answer from a member the reader ignores folds to one line (IgnoredReply) until Show, under
  its "Accepted answer" label; the article and its anchor, `data-post` and read tracking stay.
  Props: thread, reply?, postKey, qa (the thread is a question: its wording), anchor? (true),
  accepted?, quotedAuthor?, onquote?, onreply?, onseen?, settling?, follow?, class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import MemberRank from '$lib/components/forum/MemberRank.svelte';
	import MemberTags from '$lib/components/forum/MemberTags.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import EditedMark from '$lib/components/thread/EditedMark.svelte';
	import IgnoredReply from '$lib/components/thread/IgnoredReply.svelte';
	import { observePass } from '$lib/components/thread/passed';
	import PostBody from '$lib/components/thread/PostBody.svelte';
	import PostFoot from '$lib/components/thread/PostFoot.svelte';
	import Signature from '$lib/components/thread/Signature.svelte';
	import { dateTimeFormat, formatRelative } from '$lib/format';
	import { helpfulKindOf } from '$lib/forum/settings';
	import { editedDate } from '$lib/forum/threads';
	import { i18n } from '$lib/i18n';
	import { catOf } from '$lib/model/access';
	import { userUrl } from '$lib/model/paths';
	import type { Reply, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import type { ThreadViewModel } from '../threadModel';
	import HelpfulVote from './HelpfulVote.svelte';

	interface Props {
		thread: Thread;
		reply?: Reply;
		postKey: string;
		qa: boolean;
		anchor?: boolean;
		accepted?: boolean;
		quotedAuthor?: string | null;
		onquote?: (md: string, post: Thread | Reply) => void;
		onreply?: (post: Reply) => void;
		onseen?: () => void;
		settling?: () => boolean;
		follow?: ThreadViewModel['follow'];
		class?: string;
	}

	let {
		thread,
		reply,
		postKey,
		qa,
		anchor = true,
		accepted = false,
		quotedAuthor,
		onquote,
		onreply,
		onseen,
		settling,
		follow,
		class: className
	}: Props = $props();

	const post = $derived<Thread | Reply>(reply ?? thread);
	const deleted = $derived(post.body.deleted);
	const moderates = $derived(session.access.canModerate(catOf(thread)));
	// R21: only a content edit stamps body.edited_at (pin, lock and accept just bump updated_at).
	const edited = $derived(deleted ? null : editedDate(post));
	// Author: this reply's writer started the thread.
	const isOp = $derived(!reply || reply.owner === thread.owner);
	const helpful = $derived(helpfulKindOf(forum.settings));
	const omit = $derived(helpful ? [helpful] : undefined);
	const uid = $props.id();
	/** The hidden list of the author's member tags that the author link points at. */
	const tagsId = `jawab-post-tags-${uid}`;
	const dateFmt = $derived(dateTimeFormat(i18n.locale));
	/** The author card's verb: asked / posted (the opening post), answered / replied (a reply). */
	const verb = $derived(
		reply ? (qa ? 'answered_at' : 'replied_at') : qa ? 'asked_at' : 'posted_at'
	);

	let el = $state<HTMLElement | null>(null);

	// A reply from someone the reader ignores is folded until Show (never the question).
	let unfolded = $state(false);
	const folded = $derived(!!reply && !unfolded && mutes.ignores(reply.owner));
	function unfold() {
		unfolded = true;
		el?.focus({ preventScroll: true });
	}

	// Read tracking: report once, when the post is passed (observePass).
	$effect(() => {
		const node = el;
		if (!node || !onseen) return;
		return observePass(node, () => onseen?.(), settling);
	});
</script>

<article
	bind:this={el}
	id={anchor ? post.shortname : undefined}
	tabindex="-1"
	data-post={postKey}
	data-testid={reply ? 'reply-card' : 'first-post'}
	class={cn(
		'relative scroll-mt-4 rounded-lg outline-none',
		'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background',
		className
	)}
>
	{#if accepted}
		<p
			class="mb-2 flex items-center gap-1.5 text-sm font-semibold text-success md:ps-18"
			data-testid="accepted-label"
		>
			<CircleCheckIcon class="size-4 shrink-0" aria-hidden="true" />
			{$_('jawab.lists.accepted')}
		</p>
	{/if}
	{#if folded}
		<IgnoredReply onshow={unfold} class="md:ps-18" />
	{:else}
		{@render columns()}
	{/if}
</article>

{#snippet columns()}
	<!-- From 768px: the vote column beside the content and the foot; below it: content, votes, foot. -->
	<div
		class="grid grid-cols-1 md:grid-cols-[3.5rem_minmax(0,1fr)] md:grid-rows-[auto_1fr] md:gap-x-4"
	>
		<div class="min-w-0 md:col-start-2">
			<PostBody {thread} {reply} {quotedAuthor} />
			{#if !deleted}<Signature user={post.owner} />{/if}
		</div>
		<HelpfulVote
			{thread}
			post={post.ref}
			{follow}
			{deleted}
			class="mt-3 md:col-start-1 md:row-span-2 md:row-start-1 md:mt-0 md:self-start"
		/>
		<footer class="mt-3 flex min-w-0 flex-wrap items-end gap-3 md:col-start-2">
			{#if !deleted || moderates}
				<div class="flex flex-wrap items-center gap-1">
					<PostFoot {thread} {reply} {onquote} {onreply} omitReactions={omit} />
				</div>
			{/if}
			<div
				class="ms-auto flex min-w-0 items-center gap-2.5 rounded-lg border border-border px-3 py-2 text-[13px]"
				data-testid="jawab-author"
			>
				<!-- the picture opens the profile card too; the name link is the one tab stop -->
				<a
					href={href(userUrl(post.owner) as `/${string}`)}
					data-mention={post.owner}
					tabindex="-1"
					aria-hidden="true"
					class="shrink-0 rounded-full"
				>
					<Avatar user={post.owner} />
				</a>
				<div class="flex min-w-0 flex-col gap-0.5">
					<span class="text-xs text-muted-foreground">
						<time datetime={post.createdAt.toISOString()} title={dateFmt.format(post.createdAt)}>
							{$_(`jawab.thread.${verb}`, {
								values: { when: formatRelative(post.createdAt, i18n.locale) }
							})}
						</time>
						{#if edited}
							<EditedMark {post} {edited} dot />
						{/if}
					</span>
					<span class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
						<UserLink user={post.owner} class="font-semibold" describedby={tagsId} card />
						<MemberTags user={post.owner} author={isOp} describes={tagsId} />
						<MemberRank user={post.owner} />
					</span>
				</div>
			</div>
		</footer>
	</div>
{/snippet}
