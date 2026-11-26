<!--
  Default's thread view (spec §6.4): the top bar, then the document column (the category, title
  and byline, the question, its series' box when it is in one, the accepted answer, the main list
  of replies with their side conversations, "Load more", the reply box) and the timeline beside
  it. The thread page holds every bit of the logic and feeds this view its model
  (ThreadViewModel).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import DuplicateBanner from '$lib/components/thread/DuplicateBanner.svelte';
	import CheckIcon from '@lucide/svelte/icons/check';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import LockIcon from '@lucide/svelte/icons/lock';
	import CategoryPath from '$lib/components/forum/CategoryPath.svelte';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import MemberRank from '$lib/components/forum/MemberRank.svelte';
	import MemberTags from '$lib/components/forum/MemberTags.svelte';
	import MentionCard from '$lib/components/forum/MentionCard.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import ReactionTooltip from '$lib/components/post/ReactionTooltip.svelte';
	import EditedMark from '$lib/components/thread/EditedMark.svelte';
	import FoldedReplies from '$lib/components/thread/FoldedReplies.svelte';
	import JumpNotice from '$lib/components/thread/JumpNotice.svelte';
	import LoadFailed from '$lib/components/thread/LoadFailed.svelte';
	import PostItem from '$lib/components/thread/PostItem.svelte';
	import ReplyFooter from '$lib/components/thread/ReplyFooter.svelte';
	import SideThread from '$lib/components/thread/SideThread.svelte';
	import ThreadStates from '$lib/components/thread/ThreadStates.svelte';
	import WikiBadge from '$lib/components/thread/WikiBadge.svelte';
	import ThreadTimeline from '$lib/components/thread/ThreadTimeline.svelte';
	import SeriesBox from '$lib/components/thread/series/SeriesBox.svelte';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber, formatRelative } from '$lib/format';
	import { lineSummary } from '$lib/forum/conversations';
	import { editedDate } from '$lib/forum/threads';
	import { i18n } from '$lib/i18n';
	import type { Category, Thread } from '$lib/model/types';
	import type { ThreadViewModel } from '../threadModel';
	import ThreadTopBar from './ThreadTopBar.svelte';

	let { model: m }: { model: ThreadViewModel } = $props();

	const uid = $props.id();
	/** The hidden list of the starter's member tags that the byline's author link points at. */
	const bylineTagsId = `byline-tags-${uid}`;
</script>

<ThreadTopBar back={m.back} follow={m.follow} prev={m.prev} next={m.next} />

<ThreadStates model={m} view={threadView} />

{#snippet threadView(c: Category, t: Thread)}
	<div class="@container">
		<div class="flex items-start gap-8">
			<div
				bind:this={() => m.doc.get(), (el) => m.doc.set(el)}
				class="max-w-7xl min-w-0 flex-1 pb-10"
			>
				<DuplicateBanner thread={t} class="mb-5" />
				<JumpNotice phase={m.jumpPhase} />

				<PostItem
					thread={t}
					postKey={t.shortname}
					onquote={m.canWrite ? m.onquote : undefined}
					class={m.acceptedName ? 'pt-0' : 'border-b border-border pt-0'}
				>
					{#snippet head()}
						{@render byline(c, t)}
					{/snippet}
				</PostItem>

				<SeriesBox thread={t} class="my-5" />

				{#if m.acceptedName}
					<section class="border-b border-border pb-5.5" aria-label={$_('front.accepted_answer')}>
						<div class="rounded-[10px] border-[1.5px] border-success/40 bg-success/5 px-5 pt-4.5">
							<h2 class="flex items-center gap-1.5 text-[13px] font-semibold text-success">
								<CheckIcon class="size-3.5" strokeWidth={2.6} aria-hidden="true" />
								{$_('front.accepted_answer')}
							</h2>
							{#if m.acceptedQ?.data}
								<PostItem
									thread={t}
									reply={m.acceptedQ.data}
									postKey={m.acceptedKey}
									anchor={false}
									compact
									onquote={m.canWrite ? m.onquote : undefined}
									class="pt-2.5 pb-4.5"
								/>
							{:else if m.acceptedQ?.loading}
								<Skeleton class="my-3 h-16" />
							{:else}
								<p class="py-3 text-sm text-muted-foreground italic">{$_('front.deleted')}</p>
							{/if}
						</div>
					</section>
				{/if}

				<section aria-labelledby="replies-heading">
					<h2 id="replies-heading" class="sr-only">
						{$_('front.replies_count', {
							values: { count: m.total, n: formatNumber(m.total, i18n.locale) }
						})}
					</h2>
					{#if m.before > 0 && m.decided && m.replyLayout}
						<FoldedReplies count={m.before} loading={m.earlier !== null} onclick={m.unfold} />
					{/if}
					{#if m.indexQ?.error && !m.indexQ.data}
						<!-- without the index the main list would hide side replies and orphans -->
						<LoadFailed error={m.indexQ.error} onretry={() => m.indexQ?.refresh()} />
					{:else if m.firstPage?.error && !m.firstPage.data}
						<LoadFailed error={m.firstPage.error} onretry={() => m.firstPage?.refresh()} />
					{:else if m.shown.length && m.replyLayout}
						<ol>
							{#each m.shown as { r } (r.shortname)}
								{@const line = lineSummary(m.replyLayout, r.shortname, m.lineBase, m.member)}
								{@const side = m.openHosts[r.shortname]}
								<li class="border-b border-border">
									<PostItem
										thread={t}
										reply={r}
										postKey={r.shortname}
										accepted={!!m.acceptedName && r.shortname === m.acceptedName}
										quotedAuthor={m.authorOf(r.body.quote_of)}
										onquote={m.canWrite ? m.onquote : undefined}
										onreply={m.canWrite ? m.replyTo : undefined}
										onseen={m.member ? () => m.passMain(t, r.shortname) : undefined}
										settling={m.settling}
										class={line || side?.shown ? 'pb-2' : undefined}
									/>
									<SideThread
										model={m}
										thread={t}
										host={r}
										{line}
										{side}
										lineClass="-mx-2 pb-3"
										sideClass="pb-4"
									/>
								</li>
							{/each}
						</ol>
						{#if m.showMore}
							<LoadMore
								class="border-b border-border py-4"
								onclick={m.loadMore}
								loading={m.gapLoading}
								remaining={m.later}
							/>
						{/if}
					{:else if !m.decided || !m.replyLayout || m.pagesLoading}
						<div class="flex flex-col gap-3 py-5" aria-busy="true">
							{#each { length: 3 }, i (i)}
								<Skeleton class="h-20" />
							{/each}
						</div>
					{:else if m.before === 0}
						<p class="border-b border-border py-6 text-sm text-muted-foreground">
							<span class="font-semibold text-foreground">{$_('front.no_replies')}</span>
							{#if m.canWrite && !t.body.locked}
								· {$_('front.no_replies_hint')}
							{/if}
						</p>
					{/if}
				</section>

				<ReplyFooter model={m} thread={t} />
			</div>
			{#if m.timeline}
				{#key m.repliesPath}
					<ThreadTimeline
						posts={m.timeline}
						onjump={m.jumpTo}
						class="sticky top-6 hidden w-32 shrink-0 @min-[74rem]:block"
					/>
				{/key}
			{/if}
		</div>
	</div>
	<MentionCard root={m.doc.get()} skip=".cm-editor" />
	<ReactionTooltip tether={m.reactionTether} />
{/snippet}

{#snippet byline(c: Category, t: Thread)}
	{@const edited = t.body.deleted ? null : editedDate(t)}
	<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
		<CategoryPath category={c} />
		{#if m.typeLabel}
			<span>· <bdi>{m.typeLabel}</bdi></span>
		{/if}
	</div>
	<h1
		class="mt-2.5 mb-2.5 text-2xl leading-[1.3] font-semibold break-words md:text-[30px]"
		dir="auto"
	>
		{t.body.deleted && !t.body.title ? $_('front.deleted') : t.body.title}
	</h1>
	<div class="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-sm text-muted-foreground">
		<span class="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
			<UserLink user={t.owner} class="font-semibold" describedby={bylineTagsId} card />
			<MemberTags user={t.owner} author describes={bylineTagsId} />
			<MemberRank user={t.owner} />
			<span title={m.dateFmt.format(t.createdAt)}>
				{$_(m.qa ? 'thread.asked' : 'thread.started', {
					values: { when: formatRelative(t.createdAt, i18n.locale) }
				})}
			</span>
		</span>
		{#if edited}
			<EditedMark post={t} {edited} />
		{/if}
		{#if m.qa && t.body.accepted_reply}
			<span class="inline-flex items-center gap-1 font-semibold text-success">
				<CircleCheckIcon class="size-3.5" aria-hidden="true" />
				{$_('front.solved')}
			</span>
		{/if}
		{#if t.body.pinned}<span>{$_('front.pinned')}</span>{/if}
		{#if t.body.wiki}<WikiBadge />{/if}
		{#if t.body.locked}
			<span class="inline-flex items-center gap-1">
				<LockIcon class="size-3.5" aria-hidden="true" />{$_('lists.closed')}
			</span>
		{/if}
		<span class="tabular-nums">
			{$_('front.replies_count', {
				values: { count: m.total, n: formatNumber(m.total, i18n.locale) }
			})}
		</span>
	</div>
{/snippet}
