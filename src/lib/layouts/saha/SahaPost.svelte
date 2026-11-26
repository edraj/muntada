<!--
  One post on Saha's thread page (spec §6.3), drawn inside a card the view gives it: `head` (the
  opening post's chips, title and byline) or a reply's header (the avatar, the name and member
  tags, "Accepted answer" when `accepted`, the time and "edited"), then the content (PostBody: a
  quote's "In reply to", the text, and on the opening post its fields, poll and tags; a reply's
  sits beside the avatar from 768px up) and the footer (PostFoot: the reactions, Reply, Quote and
  the post's menus, then `foot` at the row's end: the opening post's Follow).
  The footer shows for a deleted post only to staff (its menu), or when there is a `foot`.
  A reply from a member the reader ignores folds to one line (IgnoredReply) until Show; the
  article and its anchor, `data-post` and read tracking stay.
  The post contract, as Default's PostItem and Classic's ClassicPost: the article is focusable
  (tabindex -1, `data-post`) for the page's `j`/`k`, with a focus ring; its `id` is the post's
  shortname (so `#<shortname>` lands on it) unless `anchor` is false (the accepted answer's copy
  under the question); read tracking reports once the post is passed (`onseen`, `settling`;
  observePass).
  Props: thread, reply? (the post is this reply; else the opening post), postKey (`data-post`),
  anchor? (true), accepted?, compact? (the accepted answer's copy: a smaller avatar), quotedAuthor?,
  onquote?, onreply?, onseen?, settling?, head? (snippet), foot? (snippet), class?.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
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
	import { editedDate } from '$lib/forum/threads';
	import { i18n } from '$lib/i18n';
	import { catOf } from '$lib/model/access';
	import { userUrl } from '$lib/model/paths';
	import type { Reply, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		thread: Thread;
		reply?: Reply;
		postKey: string;
		anchor?: boolean;
		accepted?: boolean;
		compact?: boolean;
		quotedAuthor?: string | null;
		onquote?: (md: string, post: Thread | Reply) => void;
		onreply?: (post: Reply) => void;
		onseen?: () => void;
		settling?: () => boolean;
		head?: Snippet;
		foot?: Snippet;
		class?: string;
	}

	let {
		thread,
		reply,
		postKey,
		anchor = true,
		accepted = false,
		compact = false,
		quotedAuthor,
		onquote,
		onreply,
		onseen,
		settling,
		head,
		foot,
		class: className
	}: Props = $props();

	const post = $derived<Thread | Reply>(reply ?? thread);
	const deleted = $derived(post.body.deleted);
	const moderates = $derived(session.access.canModerate(catOf(thread)));
	// R21: only a content edit stamps body.edited_at (pin, lock and accept just bump updated_at).
	const edited = $derived(deleted ? null : editedDate(post));
	// Author: this reply's writer started the thread.
	const isOp = $derived(!!reply && reply.owner === thread.owner);
	const uid = $props.id();
	/** The hidden list of the author's member tags that the author link points at. */
	const tagsId = `saha-post-tags-${uid}`;
	const dateFmt = $derived(dateTimeFormat(i18n.locale));
	/** A reply's content sits beside its avatar from 768px up (the avatar's width and gap). */
	const indent = $derived(head ? '' : compact ? 'md:ps-9' : 'md:ps-11');

	let el = $state<HTMLElement | null>(null);

	// A reply from someone the reader ignores is folded until Show (never the opening post).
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
		'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
		className
	)}
>
	{#if folded}
		<IgnoredReply onshow={unfold} />
	{:else if head}
		{@render head()}
	{:else}
		<header class="flex items-center gap-3 text-[13.5px]">
			<!-- the picture opens the profile card too; the name link is the one tab stop -->
			<a
				href={href(userUrl(post.owner) as `/${string}`)}
				data-mention={post.owner}
				tabindex="-1"
				aria-hidden="true"
				class="shrink-0 rounded-full"
			>
				<Avatar user={post.owner} size={compact ? 'sm' : 'default'} />
			</a>
			<div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
				<UserLink user={post.owner} class="font-semibold" describedby={tagsId} card />
				<MemberTags user={post.owner} author={isOp} describes={tagsId} />
				<MemberRank user={post.owner} />
				{#if accepted}
					<span class="inline-flex items-center gap-1 font-semibold text-success">
						<CircleCheckIcon class="size-3.5" aria-hidden="true" />
						{$_('front.accepted_answer')}
					</span>
				{/if}
				<!-- the time closes the row, at its end in either direction -->
				<span class="ms-auto inline-flex items-center gap-x-1.5 text-muted-foreground">
					<time datetime={post.createdAt.toISOString()} title={dateFmt.format(post.createdAt)}>
						{formatRelative(post.createdAt, i18n.locale)}
					</time>
					{#if edited}
						<EditedMark {post} {edited} dot />
					{/if}
				</span>
			</div>
		</header>
	{/if}

	{#if !folded}
		<div class={cn('min-w-0', indent)}>
			<PostBody {thread} {reply} {quotedAuthor} />
			{#if !compact && !deleted}<Signature user={post.owner} />{/if}

			{#if !deleted || moderates || foot}
				<footer class="mt-3 flex flex-wrap items-center gap-1">
					<PostFoot {thread} {reply} {onquote} {onreply} />
					{#if foot}
						<div class="ms-auto">{@render foot()}</div>
					{/if}
				</footer>
			{/if}
		</div>
	{/if}
</article>
