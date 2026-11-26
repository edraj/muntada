<!--
  Halqa's thread view, the chat pane (spec 2026-12-03 §4):
  - the header, held at the top: Back (on a phone, where the chat stands alone, and outside
    Halqa's three columns), the title, the category, "N replies · N people", the people's avatars,
    Follow (`f`) and More (the opening post, the previous and next thread, the list);
  - under it, over the conversation's top, while the opening post is out of view (inside Halqa's
    shell, where the header stays in view), the pinned strip: "Solved" (leading to the accepted
    answer) on a solved question, "<name> asked: …" and a way back up to the post;
  - the conversation, anchored at the bottom like a messenger's: the opening post in full
    (OpeningPost), "Show N earlier replies", the replies as messages (Message) with a day
    separator where the day changes, grouped into runs by author (chat.ts), "New since your last
    visit" above the first new one, each one's side conversation under it (SideThread), then "Load
    more", and the reader's own replies waiting for review (WaitingPosts);
  - the reply box (ReplyFooter: the composer, or what the reader can do instead), docked at the
    bottom inside Halqa's shell; in the page's flow inside another layout's shell (Default's
    phone tab bar sits at the bottom there). While staff select replies (Select replies), it
    steps aside for the selection's bar, its draft kept.
  Replies stay in time order and the accepted answer in its place, marked (no copy under the
  question): the thread page's reply window, opening point and read tracking are unchanged.
  The thread page holds every bit of the logic and feeds this view its model (ThreadViewModel).
-->
<script lang="ts" module>
	/** A day separator: a small pill in the middle of the conversation. */
	const day =
		'self-center inline-flex h-6.5 items-center rounded-full border border-border bg-card px-3 text-xs text-muted-foreground';
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { _ } from 'svelte-i18n';
	import DuplicateBanner from '$lib/components/thread/DuplicateBanner.svelte';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import CheckIcon from '@lucide/svelte/icons/check';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import MentionCard from '$lib/components/forum/MentionCard.svelte';
	import ReactionTooltip from '$lib/components/post/ReactionTooltip.svelte';
	import FoldedReplies from '$lib/components/thread/FoldedReplies.svelte';
	import FollowButton from '$lib/components/thread/FollowButton.svelte';
	import WaitingPosts from '$lib/components/moderation/WaitingPosts.svelte';
	import JumpNotice from '$lib/components/thread/JumpNotice.svelte';
	import LoadFailed from '$lib/components/thread/LoadFailed.svelte';
	import ReplyFooter from '$lib/components/thread/ReplyFooter.svelte';
	import SideThread from '$lib/components/thread/SideThread.svelte';
	import ThreadStates from '$lib/components/thread/ThreadStates.svelte';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber } from '$lib/format';
	import { isolate } from '$lib/forum/badges/display';
	import { replyPicker } from '$lib/forum/admin/picker.svelte';
	import { lineSummary } from '$lib/forum/conversations';
	import { cachedProfile } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { repliesSubpath, userUrl } from '$lib/model/paths';
	import type { Category, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { minuteClock } from '$lib/state/clock.svelte';
	import { cn } from '$lib/utils';
	import { threadPeople } from '../people';
	import type { ThreadViewModel } from '../threadModel';
	import { chatSlots } from './chat';
	import { halqaShell } from './context';
	import { ownWords } from './ownWords';
	import Message from './Message.svelte';
	import OpeningPost from './OpeningPost.svelte';
	import { dayLabel } from './time';

	let { model: m }: { model: ThreadViewModel } = $props();

	const shell = halqaShell();
	/** Inside Halqa's shell the header and the reply box stay in view (sticky). */
	const docked = !!shell;
	/** The way back to the list: wherever the list isn't beside the chat. */
	const showBack = $derived(!shell?.columns);
	const num = (n: number) => formatNumber(n, i18n.locale);
	const backText = $derived($_('thread.back_to', { values: { list: isolate(m.back.label) } }));
	const drawn = $derived(m.settingsReady && !!m.cat && !!m.thread);
	/** Staff are selecting this thread's replies: the selection's bar takes the reply box's place. */
	const selecting = $derived(
		!!m.thread && replyPicker.active && replyPicker.scope === repliesSubpath(m.thread.ref)
	);

	const people = $derived(
		m.indexQ?.data && m.thread ? threadPeople(m.indexQ.data, m.thread.owner) : null
	);
	const starterProfile = $derived(m.thread ? cachedProfile(m.thread.owner) : null);
	const starterName = $derived(starterProfile?.data?.displayname || m.thread?.owner || '');

	// The messages, with what lies under each (its side conversation), and where runs and days fall.
	const rows = $derived(
		m.shown.map(({ r }) => ({
			r,
			line: m.replyLayout ? lineSummary(m.replyLayout, r.shortname, m.lineBase, m.member) : null,
			side: m.openHosts[r.shortname],
			isNew: m.firstNew?.name === r.shortname
		}))
	);
	const slots = $derived(
		chatSlots(
			rows.map((x) => ({
				owner: x.r.owner,
				createdAt: x.r.createdAt,
				sideAfter: !!x.line || !!x.side?.shown,
				newBefore: x.isNew
			})),
			m.before > 0 ? null : (m.thread?.createdAt ?? null)
		)
	);
	// "Today" and "Yesterday" move on with the clock in a tab left open
	const clock = minuteClock();
	const now = $derived(clock.now);

	// The pinned strip shows while the opening post is out of view (under the header or above it).
	let opening = $state<HTMLElement | null>(null);
	let openingInView = $state(true);
	$effect(() => {
		const el = opening;
		if (!el || typeof IntersectionObserver === 'undefined') return;
		const io = new IntersectionObserver(([e]) => (openingInView = e.isIntersecting), {
			rootMargin: docked ? '-80px 0px 0px 0px' : '0px'
		});
		io.observe(el);
		return () => io.disconnect();
	});

	/** Up to the opening post, focused (the strip's button and More's item). */
	function toOpening() {
		const el = opening?.querySelector<HTMLElement>('[data-post]');
		if (!el) return;
		el.scrollIntoView({ block: 'start' });
		el.focus({ preventScroll: true });
	}

	/** "Solved": the thread's own jump to the accepted answer (a modified click follows the link). */
	function toAnswer(e: MouseEvent) {
		const name = m.acceptedName;
		if (!name) return;
		if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
			return;
		e.preventDefault();
		m.jumpTo(name, 'pointer');
	}

	const iconButton =
		'grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:size-10';
</script>

{#if !drawn}
	<!-- loading, an error or not found: the way back stays -->
	<div class="flex items-center gap-2 px-4 py-3 md:px-6">
		{@render back()}
	</div>
{/if}

<ThreadStates model={m} view={chat} />

{#snippet back()}
	{#if showBack || !drawn}
		<a
			href={href(m.back.href as `/${string}`)}
			class={cn(iconButton, '-ms-2')}
			aria-label={backText}
			title={backText}
			aria-keyshortcuts="Escape"
			data-testid="halqa-back"
		>
			<ArrowLeftIcon class="size-5 rtl:-scale-x-100" aria-hidden="true" />
		</a>
	{/if}
{/snippet}

{#snippet chat(c: Category, t: Thread)}
	<div
		bind:this={() => m.doc.get(), (el) => m.doc.set(el)}
		class={cn(
			'flex flex-col bg-background',
			docked
				? 'min-h-[calc(100dvh-var(--announce-h,0px))] [&_[data-post]]:scroll-mt-40 [&_[data-post]]:scroll-mb-28'
				: '[&_[data-post]]:scroll-mt-4'
		)}
		data-testid="halqa-chat"
	>
		<div class={cn('relative z-20', docked && 'sticky top-0')}>
			<header
				class="flex items-center gap-3 border-b border-border bg-card px-4 py-3 md:gap-4 md:px-6 md:py-3.5"
			>
				{@render back()}
				<div class="min-w-0 flex-1">
					<h1
						class="truncate text-base leading-tight font-bold md:text-lg"
						dir="auto"
						title={t.body.title}
					>
						{t.body.deleted && !t.body.title ? $_('front.deleted') : t.body.title}
					</h1>
					<div
						class="mt-1 flex min-w-0 items-center gap-x-2.5 overflow-hidden text-[13px] whitespace-nowrap text-muted-foreground"
					>
						<CategoryChip category={c} size="sm" class="max-md:min-h-6" />
						<span
							>{$_('halqa.thread.replies', { values: { count: m.total, n: num(m.total) } })}</span
						>
						{#if people}
							<span class="max-sm:hidden" data-testid="halqa-people">
								{$_('halqa.thread.people', {
									values: { count: people.count, n: num(people.count) }
								})}
							</span>
						{/if}
					</div>
				</div>
				{#if people}
					<span class="hidden shrink-0 lg:flex" aria-hidden="true">
						{#each people.recent.slice(0, 5) as u, i (u)}
							<a
								href={href(userUrl(u) as `/${string}`)}
								data-mention={u}
								tabindex="-1"
								class={cn('rounded-full ring-2 ring-card', i > 0 && '-ms-2')}
							>
								<Avatar user={u} class="size-8.5 text-xs font-bold" />
							</a>
						{/each}
					</span>
				{/if}
				{#if m.follow}
					<FollowButton
						follow={m.follow}
						class="h-11 shrink-0 gap-2 rounded-xl px-3 max-sm:px-3 max-sm:text-[0px] md:h-10"
					/>
				{/if}
				<DropdownMenu.Root dir={i18n.dir}>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<button
								{...props}
								type="button"
								class={iconButton}
								aria-label={$_('halqa.thread.more')}
								title={$_('halqa.thread.more')}
							>
								<EllipsisIcon class="size-5" aria-hidden="true" />
							</button>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" class="w-56">
						<DropdownMenu.Item onSelect={toOpening}>
							{$_(m.qa ? 'halqa.thread.read_question' : 'halqa.thread.read_post')}
						</DropdownMenu.Item>
						{#if m.prev}
							{@const prev = m.prev}
							<DropdownMenu.Item onSelect={() => goto(href(prev as `/${string}`))}>
								{$_('thread.prev_thread')}
							</DropdownMenu.Item>
						{/if}
						{#if m.next}
							{@const next = m.next}
							<DropdownMenu.Item onSelect={() => goto(href(next as `/${string}`))}>
								{$_('thread.next_thread')}
							</DropdownMenu.Item>
						{/if}
						<DropdownMenu.Separator />
						<DropdownMenu.Item onSelect={() => goto(href(m.back.href as `/${string}`))}>
							{backText}
						</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</header>

			{#if docked && !openingInView}
				<!-- over the conversation's top, so its coming and going moves nothing -->
				<div
					class="pointer-events-none absolute inset-x-0 top-full px-4 pt-3 md:px-6 [&>*]:pointer-events-auto"
					data-testid="halqa-pinned"
				>
					<div
						class="flex items-center gap-3.5 rounded-[14px] border border-border bg-card px-4 py-2.5 text-sm shadow-sm"
					>
						{#if m.qa && m.acceptedName}
							<a
								href="#{encodeURIComponent(m.acceptedName)}"
								onclick={toAnswer}
								class="inline-flex h-6.5 shrink-0 items-center gap-1 rounded-full bg-success/15 px-2.5 text-xs font-bold text-foreground outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
								title={$_('halqa.thread.to_answer')}
							>
								<CheckIcon class="size-3.5 text-success" strokeWidth={2.6} aria-hidden="true" />
								{$_('front.solved')}
								<span class="sr-only">: {$_('halqa.thread.to_answer')}</span>
							</a>
						{/if}
						<p class="min-w-0 flex-1 truncate text-muted-foreground" dir="auto">
							<b class="font-bold text-foreground"
								>{$_(m.qa ? 'halqa.thread.asked' : 'halqa.thread.wrote', {
									values: { name: starterName }
								})}</b
							>
							{t.body.deleted ? $_('front.deleted') : ownWords(t.body.body)}
						</p>
						<button
							type="button"
							class="shrink-0 rounded-sm font-bold whitespace-nowrap text-foreground underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
							onclick={toOpening}
						>
							{$_(m.qa ? 'halqa.thread.read_question' : 'halqa.thread.read_post')}
						</button>
					</div>
				</div>
			{/if}
		</div>

		<div class="flex flex-1 flex-col justify-end gap-3.5 px-4 pt-4 pb-5 md:px-6">
			<JumpNotice phase={m.jumpPhase} rounded="rounded-xl" />

			<DuplicateBanner thread={t} class="rounded-xl" />
			<p class={day}>{dayLabel(t.createdAt, i18n.locale, now)}</p>
			<div bind:this={opening}>
				<OpeningPost model={m} thread={t} />
			</div>

			<section aria-labelledby="halqa-replies" class="flex flex-col gap-3.5">
				<h2 id="halqa-replies" class="sr-only">
					{$_('halqa.thread.replies', { values: { count: m.total, n: num(m.total) } })}
				</h2>
				{#if m.before > 0 && m.decided && m.replyLayout}
					<div class="max-md:[&_button]:min-h-11 [&>div]:border-0 [&>div]:py-0">
						<FoldedReplies count={m.before} loading={m.earlier !== null} onclick={m.unfold} />
					</div>
				{/if}
				{#if m.indexQ?.error && !m.indexQ.data}
					<!-- without the index the main list would hide side replies and orphans -->
					<LoadFailed error={m.indexQ.error} onretry={() => m.indexQ?.refresh()} />
				{:else if m.firstPage?.error && !m.firstPage.data}
					<LoadFailed error={m.firstPage.error} onretry={() => m.firstPage?.refresh()} />
				{:else if m.shown.length && m.replyLayout}
					<ol class="m-0 flex list-none flex-col gap-1.5 p-0">
						{#each rows as { r, line, side, isNew }, i (r.shortname)}
							{@const slot = slots[i]}
							<li class={cn('flex flex-col', slot?.head && i > 0 && 'mt-2')}>
								{#if slot?.day}
									<p class={cn(day, 'mb-2')}>{dayLabel(slot.day, i18n.locale, now)}</p>
								{/if}
								{#if isNew}
									<p
										class="mb-2 flex items-center gap-3 text-xs font-semibold text-success"
										data-testid="halqa-new-divider"
									>
										<span class="h-px flex-1 bg-success/40" aria-hidden="true"></span>
										{$_('halqa.thread.new_divider')}
										<span class="h-px flex-1 bg-success/40" aria-hidden="true"></span>
									</p>
								{/if}
								<Message
									thread={t}
									reply={r}
									mine={!!m.member && r.owner === m.member}
									head={slot?.head ?? true}
									tail={slot?.tail ?? true}
									accepted={!!m.acceptedName && r.shortname === m.acceptedName}
									quotedAuthor={m.authorOf(r.body.quote_of)}
									onquote={m.canWrite ? m.onquote : undefined}
									onreply={m.canWrite ? m.replyTo : undefined}
									onseen={m.member ? () => m.passMain(t, r.shortname) : undefined}
									settling={m.settling}
								/>
								<SideThread
									model={m}
									thread={t}
									host={r}
									{line}
									{side}
									lineClass="mt-1 ps-11 [&_button]:max-w-full"
									sideClass="mt-2 ps-11"
								/>
							</li>
						{/each}
					</ol>
					{#if m.showMore}
						<LoadMore
							class="max-md:[&_button]:min-h-11"
							onclick={m.loadMore}
							loading={m.gapLoading}
							remaining={m.later}
						/>
					{/if}
				{:else if !m.decided || !m.replyLayout || m.pagesLoading}
					<div class="flex flex-col gap-3" aria-busy="true">
						{#each { length: 3 }, i (i)}
							<Skeleton class={cn('h-14 w-2/3 rounded-2xl', i === 1 && 'ms-auto')} />
						{/each}
					</div>
				{:else if m.before === 0}
					<p class="self-center text-sm text-muted-foreground" data-testid="halqa-no-replies">
						{$_('halqa.thread.no_replies')}
					</p>
				{/if}
			</section>

			<!-- the reader's own replies waiting for review (the approval queue), last in the chat,
			     above the reply box: what they sent, not yet a message (ownsWaiting) -->
			<WaitingPosts category={t.category} thread={t.shortname} />
		</div>

		<div
			class={cn(
				'z-20 flex flex-col gap-2 [&>*]:mt-0!',
				docked
					? 'sticky bottom-0 border-t border-border bg-card px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:px-6'
					: 'px-4 pb-10 md:px-6',
				// hidden, not gone: the draft stays
				selecting && 'hidden'
			)}
			data-testid="halqa-composer"
		>
			<ReplyFooter
				model={m}
				thread={t}
				rounded="rounded-2xl"
				banner="bg-background"
				size="default"
				button="h-11 md:h-9"
				frame={composer}
			/>
		</div>
	</div>
	<MentionCard root={m.doc.get()} skip=".cm-editor" />
	<ReactionTooltip tether={m.reactionTether} />
{/snippet}

<!-- The reply box in Halqa's frame: a rounded field until it opens. -->
{#snippet composer(box: Snippet)}
	<div
		class="[&>section]:mt-0! [&>section]:rounded-3xl [&>section]:border-input [&>section]:bg-background [&>section>button]:min-h-12 [&>section>button]:rounded-3xl"
	>
		{@render box()}
	</div>
{/snippet}
