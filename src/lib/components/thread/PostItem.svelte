<!--
  One post on Default's thread page, a ruled row (spec §6.4): the thread's question, or `reply`
  when given. The body is set in the reading font at 17.5px; its @mentions link to profiles and
  show a profile card on hover, as do the author's name and picture (`data-mention` links: the
  thread page's one MentionCard serves every post). Replies show
  their author, the author's member tags
  (MemberTags, with Author when they started the thread; the author link's accessible
  description lists them all), time and "edited" marker, and "In reply to <name>" linking back
  to the post they quote (`quote_of`). The question shows `head` (the page's title and byline) in place of that
  header, then its custom fields, poll and tags (PostBody). Then come the reactions, PostActions
  and, for staff, ModMenu (PostFoot), both loaded once a session exists (memberParts: visitors
  never download them).
  A deleted post shows "[deleted]" with no reactions or actions (staff keep ModMenu). A reply
  from a member the reader ignores folds to one line (IgnoredReply) until Show; the article and
  its anchor, `data-post` and read tracking stay.
  The article is focusable (tabindex -1): the page moves the keyboard focus between posts with
  `j`/`k`, which shows a focus ring (`:focus-visible`, so a click shows none). Neither a click nor
  the pointer changes its background.
  Props: thread, reply?, postKey (its `data-post` key, which the page's j/k and `q` use),
  anchor? (true: `id` is the post's shortname, so `#<shortname>` links land on it; false for a
  duplicate such as the accepted answer's copy), accepted? (this reply is the accepted answer:
  marked so in the list), compact? (the accepted answer's copy under the question),
  quotedAuthor? (who wrote the post this reply quotes, when it is loaded), onquote? ((md, post) => void), onreply? ((reply) => void: a reply's Reply button, which opens its conversation), onseen? (called once the post is passed: at least
  half visible for a second, or gone through the top of the screen after being on it at all;
  `passWatch`), settling? (true while the page scrolls itself to where a visit or a link lands:
  an exit then doesn't count), head? (snippet), class?.
  Classic draws its posts with its own ClassicPost, from the same PostBody and PostFoot.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import MemberRank from '$lib/components/forum/MemberRank.svelte';
	import MemberTags from '$lib/components/forum/MemberTags.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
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
	import EditedMark from './EditedMark.svelte';
	import IgnoredReply from './IgnoredReply.svelte';
	import { observePass } from './passed';
	import PostBody from './PostBody.svelte';
	import PostFoot from './PostFoot.svelte';
	import Signature from './Signature.svelte';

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
		class: className
	}: Props = $props();

	const post = $derived<Thread | Reply>(reply ?? thread);
	const deleted = $derived(post.body.deleted);
	const moderates = $derived(session.access.canModerate(catOf(thread)));
	// R21: only a content edit stamps body.edited_at (pin, lock and accept just bump updated_at).
	const edited = $derived(deleted ? null : editedDate(post));
	// Author: this reply's writer started the thread (the chip replaces "started this").
	const isOp = $derived(!!reply && reply.owner === thread.owner);
	const uid = $props.id();
	/** The hidden list of the author's member tags that the author link points at. */
	const tagsId = `post-tags-${uid}`;
	const dateFmt = $derived(dateTimeFormat(i18n.locale));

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
		// The focus ring is drawn by ::before, 16px wider than the text column on each side (the
		// article itself keeps its box and its rule); `isolate` keeps the -z layer above the pane.
		'relative isolate scroll-mt-4 py-5.5 outline-none',
		'before:pointer-events-none before:absolute before:-inset-x-4 before:inset-y-0 before:-z-10',
		'focus-visible:before:ring-2 focus-visible:before:ring-ring focus-visible:before:ring-inset',
		className
	)}
>
	{#if folded}
		<IgnoredReply onshow={unfold} />
	{:else if head}
		{@render head()}
	{:else}
		<header
			class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13.5px] text-muted-foreground"
		>
			<!-- the picture opens the profile card too; the name link is the one tab stop -->
			<a
				href={href(userUrl(post.owner) as `/${string}`)}
				data-mention={post.owner}
				tabindex="-1"
				aria-hidden="true"
				class="shrink-0 rounded-full"
			>
				<Avatar user={post.owner} class={compact ? 'size-7' : undefined} />
			</a>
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
			<span class="ms-auto inline-flex items-center gap-x-1.5">
				<time datetime={post.createdAt.toISOString()} title={dateFmt.format(post.createdAt)}>
					{formatRelative(post.createdAt, i18n.locale)}
				</time>
				{#if edited}
					<EditedMark {post} {edited} dot />
				{/if}
			</span>
		</header>
	{/if}

	{#if !folded}
		<PostBody {thread} {reply} {quotedAuthor} />
		{#if !compact && !deleted}<Signature user={post.owner} />{/if}

		{#if !deleted || moderates}
			<footer class="mt-3 flex flex-wrap items-center gap-1">
				<PostFoot {thread} {reply} {onquote} {onreply} />
			</footer>
		{/if}
	{/if}
</article>
