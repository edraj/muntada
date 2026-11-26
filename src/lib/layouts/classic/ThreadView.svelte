<!--
  Classic's thread view (layout themes spec §6.5, "Thread page"): back to the list (in every
  state, as Default's top bar), its own title area (the title, the marks, Follow, Reply, the
  previous and next thread, and the pager), then
  one page of posts, each a panel with its author card beside it (ClassicPost):
  the opening post as #1 on page 1 only, with the Solved bar under it when a Q&A has an accepted
  answer and its series' box when it is in one, then the page's replies in time order, the accepted one outlined in place. Side
  conversations sit under their host, in its post column. Then the pager again, and the reply box
  in a "Quick reply" frame. No timeline (the pager does its job), and no "Show earlier" or "Load
  more": a page is the window. The thread page holds every bit of the logic and feeds this view
  its model (ThreadViewModel); `model.pages` is there for a Classic thread (without it, as in a
  'window' mode, there is no pager). Posts are numbered by their place in the main list.
  The authors' post counts are read for the page's authors at once, after its posts are in.
-->
<script lang="ts" module>
	/**
	 * Who the held post counts were read for (the person and their scopes). Counts read in a
	 * member's scopes must never show to the visitor they become on signing out, whichever view
	 * is mounted then, so this is kept across views.
	 */
	let countedFor: string | null = null;
</script>

<script lang="ts">
	import { onMount, untrack, type Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import DuplicateBanner from '$lib/components/thread/DuplicateBanner.svelte';
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import LockIcon from '@lucide/svelte/icons/lock';
	import ReplyIcon from '@lucide/svelte/icons/reply';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import MentionCard from '$lib/components/forum/MentionCard.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import ReactionTooltip from '$lib/components/post/ReactionTooltip.svelte';
	import FollowButton from '$lib/components/thread/FollowButton.svelte';
	import JumpNotice from '$lib/components/thread/JumpNotice.svelte';
	import LoadFailed from '$lib/components/thread/LoadFailed.svelte';
	import ReplyFooter from '$lib/components/thread/ReplyFooter.svelte';
	import SideThread from '$lib/components/thread/SideThread.svelte';
	import ThreadStates from '$lib/components/thread/ThreadStates.svelte';
	import WikiBadge from '$lib/components/thread/WikiBadge.svelte';
	import SeriesBox from '$lib/components/thread/series/SeriesBox.svelte';
	import ThreadStep from '$lib/components/thread/ThreadStep.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber, formatRelative } from '$lib/format';
	import { lineSummary } from '$lib/forum/conversations';
	import {
		countsFor,
		forgetPostCounts,
		primePostCounts,
		shouldForget
	} from '$lib/forum/postCounts';
	import { i18n } from '$lib/i18n';
	import type { Category, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { onRefocus } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import type { ThreadViewModel } from '../threadModel';
	import AuthorCard from './AuthorCard.svelte';
	import ClassicPost from './ClassicPost.svelte';
	import Pager from './Pager.svelte';
	import SolvedBar from './SolvedBar.svelte';
	import { numberIn } from './pager';

	let { model: m }: { model: ThreadViewModel } = $props();

	const uid = $props.id();
	const quickId = `quick-reply-${uid}`;

	/**
	 * The opening post shows: on page 1 once the visit has decided where it opens (before that the
	 * page is 1 whatever the visit opens on), or always without pages.
	 */
	const onFirst = $derived(m.pages ? m.decided && m.pages.page === 1 : true);
	/** A reply's "#N": from its place in the main list (#1 is the opening post). */
	function numberOf(name: string, n: number): number {
		return numberIn(m.replyLayout, name) ?? n + 1;
	}
	/** The accepted answer's "#N" and author, once both are known (the Solved bar). */
	const solved = $derived.by(() => {
		const name = m.acceptedName;
		const r = m.acceptedQ?.data;
		if (!name || !r || r.shortname !== name) return null;
		const n = numberIn(m.replyLayout, name);
		return n === null ? null : { user: r.owner, n };
	});

	// ── Post counts (the author cards): the page's authors in one query per scope, once its
	// posts are in (primePostCounts skips those read in the last minutes), and again on refocus.
	const scopes = $derived(forum.settings ? session.access.scopes : []);
	const pageIn = $derived(m.decided && !!m.replyLayout && !m.pagesLoading);
	const authors = $derived(
		m.thread && pageIn
			? [...(onFirst ? [m.thread.owner] : []), ...m.shown.map(({ r }) => r.owner)]
			: []
	);
	function prime(users: string[], sc: readonly string[]) {
		if (!sc.length) return; // the settings aren't in: no scopes yet
		// Another person or other scopes: what is held was read for someone else.
		const who = countsFor(session.user?.shortname ?? null, sc);
		if (shouldForget(countedFor, who)) forgetPostCounts();
		countedFor = who;
		if (users.length) primePostCounts(users, sc);
	}
	$effect.pre(() => {
		const users = authors;
		const sc = scopes;
		untrack(() => prime(users, sc));
	});
	onMount(() => onRefocus(() => prime(authors, scopes)));

	let quick = $state<HTMLElement | null>(null);
	/** Reply: open the reply box (as `r` does) and bring the Quick reply frame into view. */
	function reply() {
		m.onquote('', null);
		quick?.scrollIntoView({ block: 'nearest' });
	}
</script>

<!-- Back to the list, in every state (loading, an error, not found), as Default's top bar -->
<a
	href={href(m.back.href as `/${string}`)}
	class="-ms-2 inline-flex min-h-11 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:min-h-9"
	aria-label={$_('thread.back_to', { values: { list: m.back.label } })}
	aria-keyshortcuts="Escape"
>
	<ChevronLeftIcon class="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
	<bdi class="truncate">{m.back.label}</bdi>
</a>
<ThreadStates model={m} view={threadView} />

{#snippet threadView(c: Category, t: Thread)}
	{@const card = 'overflow-hidden rounded-md border border-border bg-card'}
	<div bind:this={() => m.doc.get(), (el) => m.doc.set(el)} class="min-w-0 pb-10">
		{@render titleArea(c, t)}

		<DuplicateBanner thread={t} class="mb-3 rounded-md" />
		<JumpNotice phase={m.jumpPhase} rounded="rounded-md" />

		{#if onFirst}
			<div class={card}>
				<ClassicPost
					thread={t}
					postKey={t.shortname}
					number={1}
					onquote={m.canWrite ? m.onquote : undefined}
				>
					{#snippet author()}
						<AuthorCard user={t.owner} starter />
					{/snippet}
				</ClassicPost>
			</div>
			{#if solved && m.acceptedName}
				{@const target = m.acceptedName}
				<div class="mt-3">
					<SolvedBar
						user={solved.user}
						n={solved.n}
						{target}
						onjump={() => m.jumpTo(target, 'pointer')}
					/>
				</div>
			{/if}
			<SeriesBox thread={t} class="mt-3 rounded-md" />
		{/if}

		<section aria-labelledby="replies-heading" class="mt-4">
			<h2 id="replies-heading" class="sr-only">
				{$_('front.replies_count', {
					values: { count: m.total, n: formatNumber(m.total, i18n.locale) }
				})}
			</h2>
			{#if m.indexQ?.error && !m.indexQ.data}
				<!-- without the index the main list would hide side replies and orphans -->
				<LoadFailed error={m.indexQ.error} onretry={() => m.indexQ?.refresh()} />
			{:else if m.firstPage?.error && !m.firstPage.data}
				<LoadFailed error={m.firstPage.error} onretry={() => m.firstPage?.refresh()} />
			{:else if m.shown.length && m.replyLayout}
				<ol class="flex flex-col gap-4">
					{#each m.shown as { r, n } (r.shortname)}
						{@const line = lineSummary(m.replyLayout, r.shortname, m.lineBase, m.member)}
						{@const side = m.openHosts[r.shortname]}
						{@const accepted = !!m.acceptedName && r.shortname === m.acceptedName}
						<li class={cn(card, accepted && 'border-2 border-success')}>
							<ClassicPost
								thread={t}
								reply={r}
								postKey={r.shortname}
								number={numberOf(r.shortname, n)}
								{accepted}
								quotedAuthor={m.authorOf(r.body.quote_of)}
								onquote={m.canWrite ? m.onquote : undefined}
								onreply={m.canWrite ? m.replyTo : undefined}
								onseen={m.member ? () => m.passMain(t, r.shortname) : undefined}
								settling={m.settling}
							>
								{#snippet author()}
									<AuthorCard user={r.owner} starter={r.owner === t.owner} />
								{/snippet}
							</ClassicPost>
							{#if line || side}
								<!-- in the post's column, the author column carried on beside it -->
								<div class="grid md:grid-cols-[200px_minmax(0,1fr)]">
									<div class="hidden border-e border-border bg-muted/45 md:block"></div>
									<div class="min-w-0 border-t border-border px-2 py-1.5 md:px-4">
										<SideThread model={m} thread={t} host={r} {line} {side} sideClass="px-2 pb-3" />
									</div>
								</div>
							{/if}
						</li>
					{/each}
				</ol>
			{:else if !m.decided || !m.replyLayout || m.pagesLoading}
				<div class="flex flex-col gap-4" aria-busy="true">
					{#each { length: 3 }, i (i)}
						<Skeleton class="h-32 rounded-md" />
					{/each}
				</div>
			{:else if m.before === 0}
				<p class="rounded-md border border-border bg-card px-4 py-5 text-sm text-muted-foreground">
					<span class="font-semibold text-foreground">{$_('front.no_replies')}</span>
					{#if m.canWrite && !t.body.locked}
						· {$_('front.no_replies_hint')}
					{/if}
				</p>
			{/if}
		</section>

		{#if m.pages && m.decided && m.pages.count > 1}
			<div class="mt-4">
				<Pager page={m.pages.page} count={m.pages.count} ongo={(n) => m.pages?.goToPage(n)} />
			</div>
		{/if}

		<ReplyFooter
			model={m}
			thread={t}
			{frame}
			rounded="rounded-md"
			banner="bg-card"
			size="default"
			button="h-11 md:h-9"
		/>
	</div>
	<MentionCard root={m.doc.get()} skip=".cm-editor" />
	<ReactionTooltip tether={m.reactionTether} />
{/snippet}

<!-- The Quick reply frame around the reply box (ReplyFooter draws the box in it). -->
{#snippet frame(box: Snippet)}
	<section
		bind:this={quick}
		class="mt-6 scroll-mt-4 overflow-hidden rounded-md border border-border bg-card"
		aria-labelledby={quickId}
		data-testid="quick-reply"
	>
		<div class="flex flex-wrap items-center gap-2 bg-muted px-4 py-1.5">
			<h2 id={quickId} class="text-[15px] font-bold">{$_('classic.thread.quick_reply')}</h2>
			<Button
				variant="outline"
				class="ms-auto h-11 bg-card md:h-9"
				onclick={() => m.onquote('', null)}
			>
				{$_('classic.thread.full_editor')}
			</Button>
		</div>
		<!-- the reply box draws its own panel: inside this frame it drops its margin and edge -->
		<div class="*:mt-0 *:rounded-none *:border-0">
			{@render box()}
		</div>
	</section>
{/snippet}

<!-- The title area: the title and its marks, the actions, and the pager. -->
{#snippet titleArea(c: Category, t: Thread)}
	{@const btn = 'h-11 gap-2 rounded-md px-3 md:h-10'}
	<div class="mt-1 mb-4 flex flex-wrap items-end gap-x-5 gap-y-3">
		<div class="min-w-0 flex-[1_1_18rem]">
			<h1 class="text-2xl leading-[1.3] font-bold break-words md:text-[26px]" dir="auto">
				{t.body.deleted && !t.body.title ? $_('front.deleted') : t.body.title}
			</h1>
			<div
				class="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-sm text-muted-foreground"
			>
				{#if m.qa && t.body.accepted_reply}
					<span
						class="inline-flex h-6.5 items-center gap-1 rounded-full bg-success/10 px-2.5 text-[13px] font-bold text-foreground"
					>
						<CheckIcon class="size-3.5 text-success" strokeWidth={2.8} aria-hidden="true" />
						{$_('front.solved')}
					</span>
				{/if}
				<CategoryChip category={c} size="sm" />
				<!-- a Q&A's type is the opening post's "Question" -->
				{#if m.typeLabel && !m.qa}
					<bdi>{m.typeLabel}</bdi>
				{/if}
				<span class="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
					<UserLink user={t.owner} class="font-semibold" card />
					<span title={m.dateFmt.format(t.createdAt)}>
						{$_(m.qa ? 'thread.asked' : 'thread.started', {
							values: { when: formatRelative(t.createdAt, i18n.locale) }
						})}
					</span>
				</span>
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
		</div>
		<div class="flex flex-wrap items-center gap-2">
			{#if m.follow}
				<FollowButton follow={m.follow} class={btn} />
			{/if}
			{#if m.canWrite && !t.body.deleted}
				<Button class={btn} aria-keyshortcuts="r" onclick={reply}>
					<ReplyIcon class="rtl:-scale-x-100" aria-hidden="true" />
					{$_('post.reply')}
				</Button>
			{/if}
			{#if m.prev || m.next}
				<ThreadStep url={m.prev} dir="prev" class="size-11 rounded-md md:size-10" />
				<ThreadStep url={m.next} dir="next" class="size-11 rounded-md md:size-10" />
			{/if}
		</div>
	</div>
	{#if m.pages && m.decided && m.pages.count > 1}
		<div class="mb-4">
			<Pager page={m.pages.page} count={m.pages.count} ongo={(n) => m.pages?.goToPage(n)} />
		</div>
	{/if}
{/snippet}
