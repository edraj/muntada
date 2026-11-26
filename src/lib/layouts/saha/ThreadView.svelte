<!--
  Saha's thread view (spec §6.3): a top row (Back to the list, in every state; the previous and
  next thread), then the opening post as a card (its chips, title and byline, then the post, with
  Follow at the end of its footer, also on a deleted opening post), its series' box when it is in
  one, the accepted answer under it on a solved Q&A (as Default draws it), the replies
  header ("N replies", and "N new, jump to the first" when the member has been here before), the
  replies in one card in time order (each a SahaPost with its side conversation under it; "New
  since your last visit" above the first new one; "Show N earlier replies" and "Load more" from
  the window), the reply box, and the right column (ThreadSide: beside the posts from 1100px,
  below the reply box otherwise). No timeline: the right column takes its place.
  The thread page holds every bit of the logic and feeds this view its model (ThreadViewModel).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import DuplicateBanner from '$lib/components/thread/DuplicateBanner.svelte';
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import LockIcon from '@lucide/svelte/icons/lock';
	import PinIcon from '@lucide/svelte/icons/pin';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import MemberRank from '$lib/components/forum/MemberRank.svelte';
	import MemberTags from '$lib/components/forum/MemberTags.svelte';
	import MentionCard from '$lib/components/forum/MentionCard.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import ReactionTooltip from '$lib/components/post/ReactionTooltip.svelte';
	import EditedMark from '$lib/components/thread/EditedMark.svelte';
	import FoldedReplies from '$lib/components/thread/FoldedReplies.svelte';
	import FollowButton from '$lib/components/thread/FollowButton.svelte';
	import JumpNotice from '$lib/components/thread/JumpNotice.svelte';
	import LoadFailed from '$lib/components/thread/LoadFailed.svelte';
	import ReplyFooter from '$lib/components/thread/ReplyFooter.svelte';
	import SideThread from '$lib/components/thread/SideThread.svelte';
	import ThreadStates from '$lib/components/thread/ThreadStates.svelte';
	import WikiBadge from '$lib/components/thread/WikiBadge.svelte';
	import SeriesBox from '$lib/components/thread/series/SeriesBox.svelte';
	import ThreadStep from '$lib/components/thread/ThreadStep.svelte';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber, formatRelative } from '$lib/format';
	import { isolate } from '$lib/forum/badges/display';
	import { lineSummary } from '$lib/forum/conversations';
	import { cachedProfile } from '$lib/forum/profiles';
	import { editedDate } from '$lib/forum/threads';
	import { i18n } from '$lib/i18n';
	import { userUrl } from '$lib/model/paths';
	import type { Category, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { cn } from '$lib/utils';
	import type { ThreadViewModel } from '../threadModel';
	import CategoryPath from '$lib/components/forum/CategoryPath.svelte';
	import SahaPost from './SahaPost.svelte';
	import ThreadSide from './ThreadSide.svelte';

	let { model: m }: { model: ThreadViewModel } = $props();

	const uid = $props.id();
	/** The hidden list of the starter's member tags that the byline's author link points at. */
	const bylineTagsId = `saha-byline-tags-${uid}`;
	const num = (n: number) => formatNumber(n, i18n.locale);

	// "Accepted answer · chosen by <starter>" (the starter accepts an answer). Two steps: a derived
	// that creates the cache entry doesn't track the entry's own state.
	const starterProfile = $derived(
		m.acceptedName && m.thread ? cachedProfile(m.thread.owner) : null
	);
	const chooser = $derived(starterProfile?.data?.displayname || m.thread?.owner || '');

	/**
	 * "N new, jump to the first": the thread's own jump (it unfolds, loads and lands there); a
	 * modified click follows the link as usual.
	 */
	function jumpToNew(e: MouseEvent) {
		const name = m.firstNew?.name;
		if (!name) return;
		if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
			return;
		e.preventDefault();
		m.jumpTo(name, 'pointer');
	}

	const backText = $derived($_('thread.back_to', { values: { list: isolate(m.back.label) } }));

	const card = 'rounded-xl border border-border bg-card text-card-foreground';
	/** The shared buttons are 36px: at least 44px on phones. */
	const tall = 'max-md:[&_button]:min-h-11';
</script>

<!-- The top row, in every state (loading, an error, not found), as Default's top bar -->
<div class="mb-4 flex flex-wrap items-center gap-2">
	<a
		href={href(m.back.href as `/${string}`)}
		class="-ms-2 inline-flex min-h-11 max-w-full min-w-0 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:min-h-9"
		aria-keyshortcuts="Escape"
	>
		<ChevronLeftIcon class="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
		<span class="truncate">{backText}</span>
	</a>
	<span class="flex-1"></span>
	{#if m.prev || m.next}
		<ThreadStep url={m.prev} dir="prev" class="size-11 rounded-full md:size-9" />
		<ThreadStep url={m.next} dir="next" class="size-11 rounded-full md:size-9" />
	{/if}
</div>

<ThreadStates model={m} view={threadView} />

{#snippet threadView(c: Category, t: Thread)}
	<div class="grid grid-cols-1 gap-x-6 gap-y-6 min-[1100px]:grid-cols-[minmax(0,1fr)_18rem]">
		<div bind:this={() => m.doc.get(), (el) => m.doc.set(el)} class="min-w-0 min-[1100px]:pb-10">
			<DuplicateBanner thread={t} class="mb-4 rounded-xl" />
			<JumpNotice phase={m.jumpPhase} rounded="rounded-xl" />

			<div class={cn(card, 'px-4 py-4 md:px-6 md:py-5')}>
				<SahaPost
					thread={t}
					postKey={t.shortname}
					onquote={m.canWrite ? m.onquote : undefined}
					foot={m.follow ? follow : undefined}
				>
					{#snippet head()}
						{@render byline(c, t)}
					{/snippet}
				</SahaPost>
			</div>

			<SeriesBox thread={t} class="mt-4 rounded-xl px-4 md:px-6" />

			{#if m.acceptedName}
				<section
					class="mt-4 rounded-xl border-[1.5px] border-success/40 bg-success/5 px-4 pt-3.5 pb-1 md:px-6"
					aria-label={$_('front.accepted_answer')}
				>
					<h2 class="flex items-center gap-1.5 text-[13px] font-semibold text-success">
						<CheckIcon class="size-3.5 shrink-0" strokeWidth={2.6} aria-hidden="true" />
						{$_('saha.thread.accepted_by', { values: { name: isolate(chooser) } })}
					</h2>
					{#if m.acceptedQ?.data}
						<SahaPost
							thread={t}
							reply={m.acceptedQ.data}
							postKey={m.acceptedKey}
							anchor={false}
							compact
							onquote={m.canWrite ? m.onquote : undefined}
							class="py-3"
						/>
					{:else if m.acceptedQ?.loading}
						<Skeleton class="my-3 h-16" />
					{:else}
						<p class="py-3 text-sm text-muted-foreground italic">{$_('front.deleted')}</p>
					{/if}
				</section>
			{/if}

			<section aria-labelledby="replies-heading" class="mt-6">
				<div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
					<h2 id="replies-heading" class="text-lg font-semibold">
						{$_('front.replies_count', { values: { count: m.total, n: num(m.total) } })}
					</h2>
					{#if m.firstNew}
						<a
							href="#{encodeURIComponent(m.firstNew.name)}"
							class="inline-flex min-h-11 items-center text-sm font-semibold text-success underline-offset-2 hover:underline md:min-h-0"
							data-testid="saha-jump-new"
							onclick={jumpToNew}
						>
							{$_('saha.thread.new_jump', {
								values: { count: m.firstNew.count, n: num(m.firstNew.count) }
							})}
						</a>
					{/if}
				</div>

				<div class={card}>
					{#if m.before > 0 && m.decided && m.replyLayout}
						<div class={tall}>
							<FoldedReplies count={m.before} loading={m.earlier !== null} onclick={m.unfold} />
						</div>
					{/if}
					{#if m.indexQ?.error && !m.indexQ.data}
						<!-- without the index the main list would hide side replies and orphans -->
						<div class="p-4">
							<LoadFailed error={m.indexQ.error} onretry={() => m.indexQ?.refresh()} />
						</div>
					{:else if m.firstPage?.error && !m.firstPage.data}
						<div class="p-4">
							<LoadFailed error={m.firstPage.error} onretry={() => m.firstPage?.refresh()} />
						</div>
					{:else if m.shown.length && m.replyLayout}
						<ol class="m-0 list-none divide-y divide-border p-0">
							{#each m.shown as { r } (r.shortname)}
								{@const line = lineSummary(m.replyLayout, r.shortname, m.lineBase, m.member)}
								{@const side = m.openHosts[r.shortname]}
								{@const isNew = m.firstNew?.name === r.shortname}
								<li class="px-4 md:px-5">
									{#if isNew}
										<p
											class="flex items-center gap-3 pt-3 text-xs font-semibold text-success"
											data-testid="saha-new-divider"
										>
											<span class="h-px flex-1 bg-success/40" aria-hidden="true"></span>
											{$_('saha.thread.new_divider')}
											<span class="h-px flex-1 bg-success/40" aria-hidden="true"></span>
										</p>
									{/if}
									<SahaPost
										thread={t}
										reply={r}
										postKey={r.shortname}
										accepted={!!m.acceptedName && r.shortname === m.acceptedName}
										quotedAuthor={m.authorOf(r.body.quote_of)}
										onquote={m.canWrite ? m.onquote : undefined}
										onreply={m.canWrite ? m.replyTo : undefined}
										onseen={m.member ? () => m.passMain(t, r.shortname) : undefined}
										settling={m.settling}
										class={cn(
											line || side?.shown ? 'pt-4 pb-2' : 'py-4',
											// a landing on it (block: start) keeps the divider above it in view
											isNew && 'scroll-mt-12'
										)}
									/>
									<SideThread
										model={m}
										thread={t}
										host={r}
										{line}
										{side}
										lineClass="-mx-2 pb-3 md:ms-9"
										sideClass="pb-4 md:ps-11"
									/>
								</li>
							{/each}
						</ol>
						{#if m.showMore}
							<LoadMore
								class={cn('border-t border-border py-3', tall)}
								onclick={m.loadMore}
								loading={m.gapLoading}
								remaining={m.later}
							/>
						{/if}
					{:else if !m.decided || !m.replyLayout || m.pagesLoading}
						<div class="flex flex-col gap-3 p-4" aria-busy="true">
							{#each { length: 3 }, i (i)}
								<Skeleton class="h-20" />
							{/each}
						</div>
					{:else if m.before === 0}
						<p class="px-4 py-6 text-sm text-muted-foreground">
							<span class="font-semibold text-foreground">{$_('front.no_replies')}</span>
							{#if m.canWrite && !t.body.locked}
								· {$_('front.no_replies_hint')}
							{/if}
						</p>
					{/if}
				</div>
			</section>

			<ReplyFooter
				model={m}
				thread={t}
				rounded="rounded-xl"
				banner="bg-card"
				size="default"
				button="h-11 md:h-9"
			/>
		</div>

		<ThreadSide
			cat={c}
			thread={t}
			index={m.indexQ?.data}
			class="pb-10 min-[1100px]:sticky min-[1100px]:top-6 min-[1100px]:self-start"
		/>
	</div>
	<MentionCard root={m.doc.get()} skip=".cm-editor" />
	<ReactionTooltip tether={m.reactionTether} />
{/snippet}

<!-- Follow / Following (`f`), once, at the end of the opening post's footer. -->
{#snippet follow()}
	{#if m.follow}
		<FollowButton follow={m.follow} class="min-h-11 gap-2 rounded-full px-3 md:min-h-9" />
	{/if}
{/snippet}

<!-- The opening post's head: the author line, the chips and the title. -->
{#snippet byline(c: Category, t: Thread)}
	{@const edited = t.body.deleted ? null : editedDate(t)}
	{@const mark = 'inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs font-semibold'}
	<div class="flex items-center gap-3">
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
				<UserLink user={t.owner} class="font-semibold" describedby={bylineTagsId} card />
				<MemberTags user={t.owner} author describes={bylineTagsId} />
				<MemberRank user={t.owner} />
			</span>
			<span class="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
				<bdi dir="ltr">@{t.owner}</bdi>
				<span aria-hidden="true">·</span>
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
	</div>
	<div class="mt-3 flex flex-wrap items-center gap-2">
		<!-- 24px pills (the parent's, then the category's) whose links reach 44px on phones (their
		     ::after, over the row's margins) -->
		<CategoryPath
			category={c}
			chip="relative h-6 rounded-full border border-border px-2.5 max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2.5"
		/>
		{#if m.typeLabel}
			<span class={cn(mark, 'bg-accent text-accent-foreground')}><bdi>{m.typeLabel}</bdi></span>
		{/if}
		{#if m.qa && t.body.accepted_reply}
			<span class={cn(mark, 'bg-success/10 text-foreground')}>
				<CircleCheckIcon class="size-3.5 text-success" aria-hidden="true" />
				{$_('front.solved')}
			</span>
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
	<h1 class="mt-2.5 mb-3 text-2xl leading-[1.3] font-bold break-words md:text-[28px]" dir="auto">
		{t.body.deleted && !t.body.title ? $_('front.deleted') : t.body.title}
	</h1>
{/snippet}
