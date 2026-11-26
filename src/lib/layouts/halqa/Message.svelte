<!--
  One reply in Halqa's chat (spec 2026-12-03 §4), a message bubble: the author's avatar beside it
  (on the last message of a run), their name, member tags, "Author" on the starter's replies, and
  the time above it (on the first of a run); in the bubble the reply as every layout draws it
  (PostBody: "In reply to" linking back, the text with the quoted lines inside the bubble) and the
  author's signature; under it the reactions as small chips (ReactionChips), and its tools (PostFoot:
  the reaction buttons, Reply, Quote and the post's menus): over its top while the message is
  hovered or focused with a pointer that hovers, under it on a touch screen. The accepted answer's bubble is outlined in green with "Accepted answer". The
  reader's own replies sit at the end, tinted, without the avatar and name.
  A reply from a member the reader ignores folds to one line (IgnoredReply) until Show.
  The post contract, as every layout's post: the article is focusable (tabindex -1, `data-post`)
  for `j`/`k`, its `id` is the reply's shortname (`#<shortname>` lands on it), and read tracking
  reports once it is passed (`onseen`, `settling`: observePass).
  Props: thread, reply, mine? (the reader wrote it), head? (true: first of its run), tail? (true:
  last of its run), accepted?, quotedAuthor?, onquote?, onreply?, onseen?, settling?, class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CheckIcon from '@lucide/svelte/icons/check';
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
	import ReactionChips from './ReactionChips.svelte';
	import { formatDateTime } from '$lib/format';
	import { editedDate } from '$lib/forum/threads';
	import { i18n } from '$lib/i18n';
	import { catOf } from '$lib/model/access';
	import { userUrl } from '$lib/model/paths';
	import type { Reply, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { clockTime } from './time';

	interface Props {
		thread: Thread;
		reply: Reply;
		mine?: boolean;
		head?: boolean;
		tail?: boolean;
		accepted?: boolean;
		quotedAuthor?: string | null;
		onquote?: (md: string, post: Thread | Reply) => void;
		onreply?: (post: Reply) => void;
		onseen?: () => void;
		settling?: () => boolean;
		class?: string;
	}

	let {
		thread,
		reply,
		mine = false,
		head = true,
		tail = true,
		accepted = false,
		quotedAuthor,
		onquote,
		onreply,
		onseen,
		settling,
		class: className
	}: Props = $props();

	const deleted = $derived(reply.body.deleted);
	const moderates = $derived(session.access.canModerate(catOf(thread)));
	const edited = $derived(deleted ? null : editedDate(reply));
	/** The starter wrote this reply. */
	const starter = $derived(reply.owner === thread.owner);
	const uid = $props.id();
	const tagsId = `halqa-msg-tags-${uid}`;

	let el = $state<HTMLElement | null>(null);

	// A reply from someone the reader ignores is folded until Show.
	let unfolded = $state(false);
	const folded = $derived(!unfolded && mutes.ignores(reply.owner));
	function unfold() {
		unfolded = true;
		el?.focus({ preventScroll: true });
	}

	// Read tracking: report once, when the message is passed (observePass).
	$effect(() => {
		const node = el;
		if (!node || !onseen) return;
		return observePass(node, () => onseen?.(), settling);
	});
</script>

<article
	bind:this={el}
	id={reply.shortname}
	tabindex="-1"
	data-post={reply.shortname}
	data-testid="reply-card"
	data-mine={mine || undefined}
	class={cn(
		'group/msg flex max-w-[40rem] items-end gap-2.5 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background',
		mine && 'ms-auto flex-row-reverse',
		className
	)}
>
	{#if !mine}
		<!-- the avatar (the last message of a run): it opens the profile card; the name is the tab stop -->
		<span class="w-8.5 shrink-0">
			{#if tail}
				<a
					href={href(userUrl(reply.owner) as `/${string}`)}
					data-mention={reply.owner}
					tabindex="-1"
					aria-hidden="true"
					class="block rounded-full"
				>
					<Avatar user={reply.owner} class="size-8.5 text-xs font-bold" />
				</a>
			{/if}
		</span>
	{/if}

	<!-- the column hugs the bubble; while the message is being edited, or holds a video card, it
	     takes the full width -->
	<div
		class={cn(
			'relative flex min-w-0 flex-col has-[[data-video-embed]]:w-full has-[form]:w-full',
			mine ? 'items-end' : 'items-start'
		)}
	>
		{#if head || (mine && accepted)}
			<header
				class={cn(
					'mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]',
					mine && 'justify-end'
				)}
			>
				{#if !mine && head}
					<UserLink user={reply.owner} class="font-bold" describedby={tagsId} card />
					<MemberTags user={reply.owner} author={starter} describes={tagsId} />
					<MemberRank user={reply.owner} />
				{/if}
				{#if mine && accepted}
					<!-- the reader's own bubble is tinted: the green mark sits above it -->
					{@render acceptedMark()}
				{/if}
				{#if head}
					<time
						datetime={reply.createdAt.toISOString()}
						title={formatDateTime(reply.createdAt, i18n.locale)}
						class="text-muted-foreground tabular-nums"
					>
						{clockTime(reply.createdAt, i18n.locale)}
					</time>
					{#if edited}
						<EditedMark post={reply} {edited} dot />
					{/if}
				{/if}
			</header>
		{/if}

		{#if folded}
			<IgnoredReply
				onshow={unfold}
				class="rounded-2xl border border-dashed border-border px-3.5 py-2"
			/>
		{:else}
			<div
				class={cn(
					// a video card (a lone YouTube or Vimeo link) takes the message's width
					'bubble max-w-full min-w-0 rounded-[18px] border px-3.5 py-2.5 has-[[data-video-embed]]:w-full',
					mine
						? 'rounded-ee-md border-accent bg-accent text-accent-foreground [--muted-foreground:var(--accent-foreground)] [--primary:var(--accent-foreground)]'
						: 'rounded-es-md border-border bg-card text-card-foreground',
					accepted && 'border-2 border-success',
					deleted && 'border-dashed'
				)}
				data-testid="halqa-bubble"
			>
				{#if accepted && !mine}
					{@render acceptedMark()}
				{/if}
				<PostBody {thread} {reply} {quotedAuthor} />
				{#if !deleted}<Signature user={reply.owner} />{/if}
			</div>
			{#if !deleted}<ReactionChips post={reply.ref} />{/if}
			{#if !deleted || moderates}
				<!-- The message's tools (the reaction buttons, Reply, Quote, Save, the menus). With a
				     pointer that hovers: shown over the top of the bubble while the message is
				     hovered or holds the focus (Tab reaches them: they are only faded out, never
				     hidden), or while a menu of theirs is open or the message is read aloud (Listen's
				     Stop stays in reach); drawn above the chat's sticky
				     header, so the topmost message's tools are never under it. On a touch screen: in the flow under
				     the bubble, with 44px targets. Always in the flow while the message is being
				     edited (the edit form is in them), and while a moderator selects replies (bulk
				     moderation: their checkbox is in them). -->
				<footer
					class={cn(
						'pointer-events-none absolute bottom-full z-30 mb-1 flex w-max max-w-[calc(100vw-5rem)] flex-wrap items-center gap-1 rounded-xl border border-border bg-card p-1 opacity-0 shadow-md md:max-w-[28rem]',
						mine ? 'end-0' : 'start-0',
						'group-focus-within/msg:pointer-events-auto group-focus-within/msg:opacity-100 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100',
						// while the message is read aloud: its Stop stays in reach
						'has-[[data-listening]]:pointer-events-auto has-[[data-listening]]:opacity-100',
						// the shared buttons fade all their properties: here they come and go with the tools
						'[&_button]:transition-colors',
						// over the chat's sticky header and reply box (z-20) near the top or the bottom, and
						// a button the keyboard reaches is scrolled clear of them
						'[&_button]:scroll-mt-40 [&_button]:scroll-mb-28',
						'[@media(hover:none)]:pointer-events-auto [@media(hover:none)]:static [@media(hover:none)]:mt-1 [@media(hover:none)]:mb-0 [@media(hover:none)]:max-w-full [@media(hover:none)]:border-0 [@media(hover:none)]:bg-transparent [@media(hover:none)]:p-0 [@media(hover:none)]:opacity-100 [@media(hover:none)]:shadow-none [@media(hover:none)]:[&_button]:min-h-11',
						'has-[form]:pointer-events-auto has-[form]:static has-[form]:mt-1 has-[form]:mb-0 has-[form]:w-full has-[form]:max-w-none has-[form]:border-0 has-[form]:p-0 has-[form]:opacity-100 has-[form]:shadow-none',
						'has-[[data-bulk-pick]]:pointer-events-auto has-[[data-bulk-pick]]:static has-[[data-bulk-pick]]:mt-1 has-[[data-bulk-pick]]:mb-0 has-[[data-bulk-pick]]:max-w-none has-[[data-bulk-pick]]:border-0 has-[[data-bulk-pick]]:bg-transparent has-[[data-bulk-pick]]:p-0 has-[[data-bulk-pick]]:opacity-100 has-[[data-bulk-pick]]:shadow-none md:has-[[data-bulk-pick]]:max-w-none'
					)}
					data-testid="halqa-tools"
				>
					<PostFoot {thread} {reply} {onquote} {onreply} />
				</footer>
			{/if}
		{/if}
	</div>
</article>

{#snippet acceptedMark()}
	<span
		class="mb-1 flex items-center gap-1.5 text-xs font-bold text-success"
		data-testid="halqa-accepted"
	>
		<CheckIcon class="size-3.5" strokeWidth={2.6} aria-hidden="true" />
		{$_('front.accepted_answer')}
	</span>
{/snippet}

<style>
	/* The text of a chat message: the interface's font, a chat's size, no leading gap */
	.bubble :global(.md) {
		margin-top: 0;
		font-family: inherit;
		font-size: 15px;
		line-height: 1.6;
	}
	/* the quoted lines, inside the bubble, as a block */
	.bubble :global(.md blockquote) {
		border-inline-start-width: 3px;
		border-radius: calc(var(--radius) - 2px);
		background: var(--muted);
		padding: 0.35em 0.75em;
		color: var(--foreground);
	}
	/* "In reply to <name>" opens the bubble */
	.bubble :global(> a:first-child) {
		margin-top: 0;
		margin-bottom: 0.35rem;
	}
</style>
