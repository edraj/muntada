<!--
  The opening post at the top of Halqa's chat (spec 2026-12-03 §4), whole, as a card: its author
  (avatar, name, member tags), "Asked/Started <time>" and "edited", its chips (the post type,
  Solved, a link to the accepted answer, Pinned, Closed), then the post as every layout draws it
  (PostBody: its event's card, the text in the reading font, its custom fields, poll and tags), the
  author's signature, its series' box when it is in one, and its footer (PostFoot: the reactions, the post's actions and the moderator
  menu; Follow is in the chat's header). The pinned strip under the header summarises it and leads
  here.
  The post contract: focusable (tabindex -1, `data-post`), its `id` the thread's shortname.
  Props: model (the thread's model), thread.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import LockIcon from '@lucide/svelte/icons/lock';
	import PinIcon from '@lucide/svelte/icons/pin';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import MemberRank from '$lib/components/forum/MemberRank.svelte';
	import MemberTags from '$lib/components/forum/MemberTags.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import EditedMark from '$lib/components/thread/EditedMark.svelte';
	import WikiBadge from '$lib/components/thread/WikiBadge.svelte';
	import SeriesBox from '$lib/components/thread/series/SeriesBox.svelte';
	import PostBody from '$lib/components/thread/PostBody.svelte';
	import PostFoot from '$lib/components/thread/PostFoot.svelte';
	import Signature from '$lib/components/thread/Signature.svelte';
	import { formatRelative } from '$lib/format';
	import { editedDate } from '$lib/forum/threads';
	import { i18n } from '$lib/i18n';
	import { catOf } from '$lib/model/access';
	import { userUrl } from '$lib/model/paths';
	import type { Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import type { ThreadViewModel } from '../threadModel';

	let { model: m, thread: t }: { model: ThreadViewModel; thread: Thread } = $props();

	const deleted = $derived(t.body.deleted);
	const edited = $derived(deleted ? null : editedDate(t));
	const moderates = $derived(session.access.canModerate(catOf(t)));
	const uid = $props.id();
	const tagsId = `halqa-op-tags-${uid}`;
	const mark = 'inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs font-semibold';

	/** "Solved": the thread's own jump to the accepted answer (a modified click follows the link). */
	function toAnswer(e: MouseEvent, answer: string) {
		if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
			return;
		e.preventDefault();
		m.jumpTo(answer, 'pointer');
	}
</script>

<article
	id={t.shortname}
	tabindex="-1"
	data-post={t.shortname}
	data-testid="first-post"
	class="rounded-[14px] border border-border bg-card px-4 py-4 text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background md:px-5"
>
	<header class="flex items-center gap-3">
		<!-- the picture opens the profile card too; the name link is the one tab stop -->
		<a
			href={href(userUrl(t.owner) as `/${string}`)}
			data-mention={t.owner}
			tabindex="-1"
			aria-hidden="true"
			class="shrink-0 rounded-full"
		>
			<Avatar user={t.owner} size="lg" />
		</a>
		<div class="flex min-w-0 flex-1 flex-col gap-0.5">
			<span class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
				<UserLink user={t.owner} class="font-semibold" describedby={tagsId} card />
				<MemberTags user={t.owner} author describes={tagsId} />
				<MemberRank user={t.owner} />
			</span>
			<span class="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
				<span title={m.dateFmt.format(t.createdAt)}>
					{$_(m.qa ? 'thread.asked' : 'thread.started', {
						values: { when: formatRelative(t.createdAt, i18n.locale) }
					})}
				</span>
				{#if edited}
					<EditedMark post={t} {edited} dot />
				{/if}
			</span>
		</div>
	</header>

	{#if m.typeLabel || (m.qa && t.body.accepted_reply) || t.body.pinned || t.body.wiki || t.body.locked}
		<div class="mt-3 flex flex-wrap items-center gap-2">
			{#if m.typeLabel}
				<span class={cn(mark, 'bg-accent text-accent-foreground')}><bdi>{m.typeLabel}</bdi></span>
			{/if}
			{#if m.qa && t.body.accepted_reply}
				{@const answer = t.body.accepted_reply}
				<!-- Solved leads to the accepted answer (the thread's own jump: it loads and unfolds) -->
				<a
					href="#{encodeURIComponent(answer)}"
					class={cn(
						mark,
						'bg-success/10 text-foreground outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11'
					)}
					onclick={(e) => toAnswer(e, answer)}
					title={$_('halqa.thread.to_answer')}
				>
					<CircleCheckIcon class="size-3.5 text-success" aria-hidden="true" />
					{$_('front.solved')}<span class="sr-only">: {$_('halqa.thread.to_answer')}</span>
				</a>
			{/if}
			{#if t.body.pinned}
				<span class={cn(mark, 'bg-muted text-foreground')}>
					<PinIcon class="size-3" aria-hidden="true" />{$_('front.pinned')}
				</span>
			{/if}
			{#if t.body.wiki}
				<WikiBadge class={cn(mark, 'bg-muted text-foreground')} />
			{/if}
			{#if t.body.locked}
				<span class={cn(mark, 'bg-muted text-foreground')}>
					<LockIcon class="size-3" aria-hidden="true" />{$_('lists.closed')}
				</span>
			{/if}
		</div>
	{/if}

	<PostBody thread={t} />
	{#if !deleted}<Signature user={t.owner} />{/if}
	<SeriesBox thread={t} class="mt-4 rounded-[10px] bg-muted/40" />

	{#if !deleted || moderates}
		<footer class="mt-3 flex flex-wrap items-center gap-1 max-md:[&_button]:min-h-11">
			<PostFoot thread={t} onquote={m.canWrite ? m.onquote : undefined} />
		</footer>
	{/if}
</article>
