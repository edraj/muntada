<!--
  One post on Classic's thread page (layout themes spec §6.5), a panel in two columns: `author`
  (the author card) on the inline-start side (200px) and the post's column beside it (one column
  without it): a strip with the date, "Question" on a Q&A's opening post and `number` as "#N"
  ("Post N") linking to the post,
  "Accepted answer · chosen by <starter>" when `accepted`, then the body, fields, poll and tags
  (PostBody) and the footer under a rule (PostFoot). Under 768px it is one column, the author card
  a row above the post.
  The article is focusable (tabindex -1, `data-post`): the page moves the keyboard focus between
  posts with `j`/`k`, which shows a focus ring over both columns. Read tracking as in Default's
  PostItem (`onseen`, `settling`; observePass).
  A reply from a member the reader ignores folds to one line (IgnoredReply), its author card
  held back too, until Show; the article and its anchor, `data-post` and read tracking stay.
  Props: thread, reply? (the post is this reply; else the opening post), postKey (`data-post`),
  number (its "#N"), accepted?, quotedAuthor?, onquote?, onreply?, onseen?, settling?, author?
  (snippet), class?.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import EditedMark from '$lib/components/thread/EditedMark.svelte';
	import IgnoredReply from '$lib/components/thread/IgnoredReply.svelte';
	import { observePass } from '$lib/components/thread/passed';
	import PostBody from '$lib/components/thread/PostBody.svelte';
	import PostFoot from '$lib/components/thread/PostFoot.svelte';
	import Signature from '$lib/components/thread/Signature.svelte';
	import { dateTimeFormat, formatNumber } from '$lib/format';
	import { isolate } from '$lib/forum/badges/display';
	import { cachedProfile } from '$lib/forum/profiles';
	import { editedDate } from '$lib/forum/threads';
	import { i18n } from '$lib/i18n';
	import { catOf } from '$lib/model/access';
	import type { Reply, Thread } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		thread: Thread;
		reply?: Reply;
		postKey: string;
		number: number;
		accepted?: boolean;
		quotedAuthor?: string | null;
		onquote?: (md: string, post: Thread | Reply) => void;
		onreply?: (post: Reply) => void;
		onseen?: () => void;
		settling?: () => boolean;
		author?: Snippet;
		class?: string;
	}

	let {
		thread,
		reply,
		postKey,
		number,
		accepted = false,
		quotedAuthor,
		onquote,
		onreply,
		onseen,
		settling,
		author,
		class: className
	}: Props = $props();

	const post = $derived<Thread | Reply>(reply ?? thread);
	const deleted = $derived(post.body.deleted);
	const moderates = $derived(session.access.canModerate(catOf(thread)));
	// R21: only a content edit stamps body.edited_at (pin, lock and accept just bump updated_at).
	const edited = $derived(deleted ? null : editedDate(post));
	const dateFmt = $derived(dateTimeFormat(i18n.locale));
	const num = $derived(formatNumber(number, i18n.locale));
	// The opening post of a Q&A is the "Question"; the starter is who accepts an answer.
	const question = $derived(
		!reply &&
			!!thread.postType &&
			forum.settings?.post_types.find((p) => p.key === thread.postType)?.qa === true
	);
	const starterProfile = $derived(accepted ? cachedProfile(thread.owner) : null);
	const chooser = $derived(starterProfile?.data?.displayname || thread.owner);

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
	id={post.shortname}
	tabindex="-1"
	data-post={postKey}
	data-testid={reply ? 'reply-card' : 'first-post'}
	class={cn(
		// One column under 768px (the author card a row above the post), else the card beside the
		// post. The focus ring is drawn by ::before over both columns: their backgrounds would hide
		// a ring on the article's own box.
		'relative isolate grid scroll-mt-4 outline-none',
		author && !folded && 'md:grid-cols-[200px_minmax(0,1fr)]',
		'before:pointer-events-none before:absolute before:inset-0 before:z-10',
		'focus-visible:before:ring-2 focus-visible:before:ring-ring focus-visible:before:ring-inset',
		className
	)}
>
	{#if folded}
		<IgnoredReply onshow={unfold} class="px-4 py-3 md:px-6" />
	{:else}
		{@render postColumns()}
	{/if}
</article>

{#snippet postColumns()}
	{#if author}
		<div class="border-b border-border bg-muted/45 md:border-e md:border-b-0">
			{@render author()}
		</div>
	{/if}
	<div class="flex min-w-0 flex-col">
		<div
			class="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 bg-muted px-4 py-1.5 text-[13.5px] text-foreground md:px-6"
		>
			<time datetime={post.createdAt.toISOString()}>{dateFmt.format(post.createdAt)}</time>
			{#if edited}
				<EditedMark {post} {edited} dot />
			{/if}
			{#if question}
				<span
					class="inline-flex h-5.5 items-center rounded-full bg-accent px-2 text-xs font-bold text-accent-foreground"
				>
					{$_('classic.thread.question')}
				</span>
			{/if}
			<a
				href="#{encodeURIComponent(post.shortname)}"
				class="-my-1.5 ms-auto inline-flex min-h-11 min-w-11 items-center justify-end font-bold text-foreground tabular-nums hover:underline md:my-0 md:min-h-0"
				aria-label={$_('classic.thread.post_n', { values: { n: num } })}
			>
				#{num}
			</a>
		</div>
		{#if accepted}
			<p
				class="mx-4 mt-4 flex items-center gap-1.5 text-sm font-semibold text-success md:mx-6"
				data-testid="accepted-label"
			>
				<CircleCheckIcon class="size-4 shrink-0" aria-hidden="true" />
				{$_('classic.thread.accepted_by', { values: { name: isolate(chooser) } })}
			</p>
		{/if}
		<div class="px-4 pb-3 md:px-6 md:pt-2">
			<PostBody {thread} {reply} {quotedAuthor} />
			{#if !deleted}<Signature user={post.owner} />{/if}
		</div>
		{#if !deleted || moderates}
			<!-- under a rule, at the column's foot; none for a visitor with nothing to show there -->
			<footer
				class="mt-auto flex flex-wrap items-center gap-1 border-t border-border px-3 py-2 md:px-5 [&:not(:has(button))]:hidden"
			>
				<PostFoot {thread} {reply} {onquote} {onreply} spread />
			</footer>
		{/if}
	</div>
{/snippet}
