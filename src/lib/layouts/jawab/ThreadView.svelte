<!--
  Jawab's thread view (spec §7.3): the title area (the breadcrumb: Questions › category ›
  sub-category; the title; "Asked · Active · N answers"; Ask a question for members who may
  start one, and the previous and next thread), then the question (a JawabPost with its vote
  column and Follow, never comments), its series' box when it is in one, the answers header, the accepted answer's copy (outlined,
  with no comments: "N comments" jumps to the original's), the answers in time order (each a
  JawabPost, "Accepted answer" on the accepted one, with its comments under it: JawabComments),
  "Show N earlier answers" and "Show N more answers" from the window, then "Your answer" (the
  reply box under a heading and a hint), and the right column (ThreadSide: beside the posts from
  1100px, below them otherwise). A thread whose post type isn't Q&A says "replies", "Reply" and
  "posted". The thread page holds every bit of the logic and feeds this view its model
  (ThreadViewModel); Esc (the page's keyboard) goes back to the list.
  The 1100px breakpoint is written in rem (68.75rem), as Jawab's shell does.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import DuplicateBanner from '$lib/components/thread/DuplicateBanner.svelte';
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronIcon from '@lucide/svelte/icons/chevron-right';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import MentionCard from '$lib/components/forum/MentionCard.svelte';
	import ReactionTooltip from '$lib/components/post/ReactionTooltip.svelte';
	import FoldedReplies from '$lib/components/thread/FoldedReplies.svelte';
	import JumpNotice from '$lib/components/thread/JumpNotice.svelte';
	import LoadFailed from '$lib/components/thread/LoadFailed.svelte';
	import ReplyFooter from '$lib/components/thread/ReplyFooter.svelte';
	import ThreadStates from '$lib/components/thread/ThreadStates.svelte';
	import WikiBadge from '$lib/components/thread/WikiBadge.svelte';
	import SeriesBox from '$lib/components/thread/series/SeriesBox.svelte';
	import ThreadStep from '$lib/components/thread/ThreadStep.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatDateTime, formatNumber, formatRelative, pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import type { Category, Thread } from '$lib/model/types';
	import { href, listUrl } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import type { ThreadViewModel } from '../threadModel';
	import JawabComments from './JawabComments.svelte';
	import JawabPost from './JawabPost.svelte';
	import ThreadSide from './ThreadSide.svelte';
	import { answerCount, categoryChain, lastActive } from './threadMeta';

	let { model: m }: { model: ThreadViewModel } = $props();

	const num = (n: number) => formatNumber(n, i18n.locale);
	/**
	 * A question's answers (live main-list replies; null until the reply index is in), as its
	 * row's answer box counts them; else every reply, as the row and Default count them.
	 */
	const answers = $derived(m.qa ? answerCount(m.replyLayout) : m.total);
	const active = $derived(m.thread ? lastActive(m.indexQ?.data, m.thread) : null);
	/** "N answers", or "N replies" on a thread that isn't a question. */
	const countText = (n: number) =>
		$_(m.qa ? 'jawab.lists.answers' : 'jawab.lists.replies', { values: { count: n, n: num(n) } });

	/**
	 * "N comments" on the accepted answer's copy: the thread's own jump to the original (it
	 * unfolds, loads and lands there); a modified click follows the link as usual.
	 */
	function toOriginal(e: MouseEvent) {
		const name = m.acceptedName;
		if (!name) return;
		if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
			return;
		e.preventDefault();
		m.jumpTo(name, 'pointer');
	}

	/** The breadcrumb's categories: the thread's and its readable parents, top first. */
	function chainOf(c: Category): Category[] {
		return categoryChain(c, (key) => {
			const x = forum.category(key);
			return x && session.access.canRead(x) ? x : undefined;
		});
	}
	const askHref = (c: Category) =>
		session.isMember && session.access.canStart(c)
			? href(`/new?category=${encodeURIComponent(c.key)}`)
			: null;

	/** The shared buttons are 36px: at least 44px on phones. */
	const tall = 'max-md:[&_button]:min-h-11';
	const crumb =
		'inline-flex min-h-11 items-center rounded-sm text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-0';
</script>

<ThreadStates model={m} view={threadView} />

{#snippet threadView(c: Category, t: Thread)}
	{@const ask = askHref(c)}
	<header class="mb-6 border-b border-border pb-4" data-testid="jawab-title">
		<nav aria-label={$_('jawab.thread.breadcrumb')}>
			<ol class="m-0 flex list-none flex-wrap items-center gap-x-1.5 p-0 text-sm">
				<li>
					<a href={href(listUrl('latest', forum.settings))} class={crumb}
						>{$_('jawab.shell.questions')}</a
					>
				</li>
				{#each chainOf(c) as x (x.key)}
					<li class="flex items-center gap-1.5">
						<ChevronIcon
							class="size-3.5 text-muted-foreground rtl:-scale-x-100"
							aria-hidden="true"
						/>
						<a href={href(`/c/${encodeURIComponent(x.key)}`)} class={crumb}
							><bdi>{pickText(x.name, i18n.locale) || x.key}</bdi></a
						>
					</li>
				{/each}
			</ol>
		</nav>
		<div class="mt-2 flex flex-wrap items-start gap-x-4 gap-y-3">
			<h1
				class="min-w-0 flex-1 basis-80 text-2xl leading-[1.3] font-semibold break-words md:text-[28px]"
				dir="auto"
			>
				{t.body.deleted && !t.body.title ? $_('front.deleted') : t.body.title}
			</h1>
			<div class="ms-auto flex items-center gap-2">
				{#if ask}
					<Button href={ask} class="h-11 px-4 md:h-10" aria-keyshortcuts="n">
						{$_('jawab.shell.ask')}
					</Button>
				{/if}
				{#if m.prev || m.next}
					<ThreadStep url={m.prev} dir="prev" class="size-11 md:size-10" />
					<ThreadStep url={m.next} dir="next" class="size-11 md:size-10" />
				{/if}
			</div>
		</div>
		<p
			class="m-0 mt-2 flex flex-wrap gap-x-1.5 text-sm text-muted-foreground"
			data-testid="jawab-meta"
		>
			<span title={m.dateFmt.format(t.createdAt)}>
				{$_(m.qa ? 'jawab.thread.asked' : 'jawab.thread.posted', {
					values: { when: formatRelative(t.createdAt, i18n.locale) }
				})}
			</span>
			{#if active}
				<span aria-hidden="true">·</span>
				<span title={formatDateTime(active, i18n.locale)}>
					{$_('jawab.thread.active', {
						values: { when: formatRelative(active, i18n.locale) }
					})}
				</span>
			{/if}
			{#if answers !== null}
				<span aria-hidden="true">·</span>
				<span class="tabular-nums">{countText(answers)}</span>
			{/if}
			{#if t.body.wiki}
				<span aria-hidden="true">·</span>
				<WikiBadge />
			{/if}
		</p>
	</header>

	<div class="grid grid-cols-1 gap-x-8 gap-y-8 min-[68.75rem]:grid-cols-[minmax(0,1fr)_18rem]">
		<div bind:this={() => m.doc.get(), (el) => m.doc.set(el)} class="min-w-0 min-[68.75rem]:pb-10">
			<DuplicateBanner thread={t} answer class="mb-6" />
			<JumpNotice phase={m.jumpPhase} />

			<JawabPost
				thread={t}
				postKey={t.shortname}
				qa={m.qa}
				follow={m.follow}
				onquote={m.canWrite ? m.onquote : undefined}
				class={tall}
			/>

			<SeriesBox thread={t} class="mt-6" />

			<section aria-labelledby="answers-heading" class="mt-8">
				<h2
					id="answers-heading"
					class="border-b border-border pb-3 text-lg font-semibold tabular-nums"
				>
					{answers !== null
						? countText(answers)
						: $_(m.qa ? 'jawab.thread.answers_title' : 'jawab.thread.replies_title')}
				</h2>

				{#if m.acceptedName}
					{@const comments = m.sideNames.get(m.acceptedName)?.length ?? 0}
					<section
						class="mt-4 rounded-xl border-[1.5px] border-success/70 px-4 pt-3 pb-3 md:px-5"
						aria-label={$_('jawab.lists.accepted')}
						data-testid="jawab-accepted"
					>
						<h3 class="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-success">
							<CheckIcon class="size-3.5 shrink-0" strokeWidth={2.6} aria-hidden="true" />
							{$_('jawab.lists.accepted')}
						</h3>
						{#if m.acceptedQ?.data}
							<JawabPost
								thread={t}
								reply={m.acceptedQ.data}
								postKey={m.acceptedKey}
								anchor={false}
								qa={m.qa}
								onquote={m.canWrite ? m.onquote : undefined}
								class={tall}
							/>
							{#if comments > 0}
								<a
									href="#{encodeURIComponent(m.acceptedName)}"
									class="mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline md:ms-18 md:min-h-0"
									data-testid="jawab-accepted-comments"
									onclick={toOriginal}
								>
									<MessageSquareIcon class="size-4 shrink-0" aria-hidden="true" />
									{$_('jawab.thread.comments', { values: { count: comments, n: num(comments) } })}
								</a>
							{/if}
						{:else if m.acceptedQ?.loading}
							<Skeleton class="my-3 h-16" />
						{:else}
							<p class="py-3 text-sm text-muted-foreground italic">{$_('front.deleted')}</p>
						{/if}
					</section>
				{/if}

				{#if m.before > 0 && m.decided && m.replyLayout}
					<div class={tall}>
						<FoldedReplies
							count={m.before}
							loading={m.earlier !== null}
							onclick={m.unfold}
							label={$_(m.qa ? 'jawab.thread.earlier_answers' : 'jawab.thread.earlier_replies', {
								values: { count: m.before, n: num(m.before) }
							})}
						/>
					</div>
				{/if}
				{#if m.indexQ?.error && !m.indexQ.data}
					<!-- without the index the main list would hide side replies and orphans -->
					<div class="py-4">
						<LoadFailed error={m.indexQ.error} onretry={() => m.indexQ?.refresh()} />
					</div>
				{:else if m.firstPage?.error && !m.firstPage.data}
					<div class="py-4">
						<LoadFailed error={m.firstPage.error} onretry={() => m.firstPage?.refresh()} />
					</div>
				{:else if m.shown.length && m.replyLayout}
					<ol class="m-0 list-none p-0">
						{#each m.shown as { r } (r.shortname)}
							<li class="border-b border-border py-5">
								<JawabPost
									thread={t}
									reply={r}
									postKey={r.shortname}
									qa={m.qa}
									accepted={!!m.acceptedName && r.shortname === m.acceptedName}
									quotedAuthor={m.authorOf(r.body.quote_of)}
									onquote={m.canWrite ? m.onquote : undefined}
									onreply={m.canWrite ? m.replyTo : undefined}
									onseen={m.member ? () => m.passMain(t, r.shortname) : undefined}
									settling={m.settling}
									class={tall}
								/>
								<JawabComments model={m} thread={t} host={r} class="mt-2 md:ps-18" />
							</li>
						{/each}
					</ol>
					{#if m.showMore}
						<LoadMore
							class={cn('border-b border-border py-3', tall)}
							onclick={m.loadMore}
							loading={m.gapLoading}
							remaining={m.later}
							label={m.later > 0
								? $_(m.qa ? 'jawab.thread.more_answers' : 'jawab.thread.more_replies', {
										values: { count: m.later, n: num(m.later) }
									})
								: undefined}
						/>
					{/if}
				{:else if !m.decided || !m.replyLayout || m.pagesLoading}
					<div class="flex flex-col gap-3 py-4" aria-busy="true">
						{#each { length: 3 }, i (i)}
							<Skeleton class="h-20" />
						{/each}
					</div>
				{:else if m.before === 0}
					<p class="py-6 text-sm text-muted-foreground">
						<span class="font-semibold text-foreground">
							{$_(m.qa ? 'jawab.thread.no_answers' : 'front.no_replies')}
						</span>
						{#if m.canWrite && !t.body.locked}
							· {$_(m.qa ? 'jawab.thread.no_answers_hint' : 'front.no_replies_hint')}
						{/if}
					</p>
				{/if}
			</section>

			<ReplyFooter
				model={m}
				thread={t}
				frame={answerBox}
				rounded="rounded-xl"
				size="default"
				button="h-11 md:h-9"
			/>
		</div>

		<ThreadSide
			cat={c}
			thread={t}
			class="pb-10 min-[68.75rem]:sticky min-[68.75rem]:top-6 min-[68.75rem]:self-start"
		/>
	</div>
	<MentionCard root={m.doc.get()} skip=".cm-editor" />
	<ReactionTooltip tether={m.reactionTether} />
{/snippet}

<!-- "Your answer" ("Reply" on a thread that isn't a question): the reply box under a heading. -->
{#snippet answerBox(box: Snippet)}
	<section aria-labelledby="your-answer" class="mt-8" data-testid="jawab-your-answer">
		<h2 id="your-answer" class="text-lg font-semibold">
			{$_(m.qa ? 'jawab.thread.your_answer' : 'jawab.thread.your_reply')}
		</h2>
		<p class="m-0 mt-1 text-sm text-muted-foreground">
			{$_(m.qa ? 'jawab.thread.answer_hint' : 'jawab.thread.reply_hint')}
		</p>
		{@render box()}
	</section>
{/snippet}
