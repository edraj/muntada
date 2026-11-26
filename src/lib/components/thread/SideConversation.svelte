<!--
  The open side conversation under a main-list reply (the host): its replies, paged 20 at a time
  by name (the page index supplies the names), then the side reply box and Hide replies.
  The region starts at the page holding `target` (a link or notification to a side reply) and
  tells the page when that reply is in (`onarrived`), after scrolling to and focusing it.
  Props: thread, host, names (the conversation's reply names in order), id (the region's id, the
  closed line's aria-controls), target, canWrite, prefill ($bindable: an @mention the box opens
  with), quotedAuthor, onquote?, onreply, onseen? (a side reply was passed), settling? (for its
  posts: the page is scrolling itself to a landing), onarrived, onreplies (the loaded replies,
  whenever they change), onhide, limit? (draw only the first `limit` replies, with no Load more
  while some are held back: Jawab's first comments; undefined draws them all), more? (snippet:
  drawn after the replies, before the box: Jawab's "Show N more comments").
-->
<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import FoldedReplies from '$lib/components/thread/FoldedReplies.svelte';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import PostItem from '$lib/components/thread/PostItem.svelte';
	import { windowView } from '$lib/components/thread/opening';
	import { memberParts as parts } from '$lib/components/post/memberParts.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { SIDE_PAGE, sideArrival, sidePageNames, sideWindowFor } from '$lib/forum/conversations';
	import { cachedProfile } from '$lib/forum/profiles';
	import { repliesByName } from '$lib/forum/replies';
	import {
		laterThanShown,
		loadEarlier,
		loadLater,
		pageFailed,
		pagesToRetry,
		placeWindow,
		windowPages,
		type ReplyWindow
	} from '$lib/forum/replyWindow';
	import { repliesSubpath } from '$lib/model/paths';
	import type { Reply, Thread } from '$lib/model/types';
	import { cached } from '$lib/state/cache.svelte';

	interface Props {
		thread: Thread;
		host: Reply;
		names: readonly string[];
		id: string;
		target: string | null;
		canWrite: boolean;
		prefill?: string;
		quotedAuthor: (name: string | null) => string | null;
		onquote?: (md: string, post: Thread | Reply) => void;
		onreply: (r: Reply) => void;
		onseen?: (name: string) => void;
		settling?: () => boolean;
		onarrived: (name: string, found: boolean) => void;
		onreplies: (rs: Reply[]) => void;
		onhide: () => void;
		limit?: number;
		more?: Snippet;
	}

	let {
		thread,
		host,
		names,
		id,
		target,
		canWrite,
		prefill = $bindable(),
		quotedAuthor,
		onquote,
		onreply,
		onseen,
		settling,
		onarrived,
		onreplies,
		onhide,
		limit,
		more
	}: Props = $props();

	let win = $state<ReplyWindow>(untrack(() => sideWindowFor(names, target)));

	const path = $derived(repliesSubpath(thread.ref));
	function pageEntry(i: number) {
		const page = sidePageNames(names, i);
		return cached(`side:${path}:${host.shortname}:${page.join(',')}`, [path], () =>
			repliesByName(thread.ref, page)
		);
	}
	const pages = $derived(windowPages(win).map(pageEntry));

	// "Show earlier replies" fetches the page before the window first and moves the window only
	// once it is in, so the loaded replies stay on screen meanwhile (and when it fails).
	let earlier = $state<number | null>(null);
	const earlierQ = $derived(earlier === null ? null : pageEntry(earlier));
	function showEarlier() {
		if (earlier !== null || win.start === 0) return;
		const entry = pageEntry(win.start - 1);
		if (entry.error && !entry.loading) void entry.refresh();
		earlier = win.start - 1;
	}
	$effect(() => {
		const q = earlierQ;
		const page = earlier;
		if (!q || page === null) return;
		if (q.data !== undefined) {
			untrack(() => {
				earlier = null;
				if (win.start === page + 1) win = loadEarlier(win); // else a jump moved it
			});
		} else if (q.error && !q.loading) {
			untrack(() => {
				earlier = null;
				toast.error($_('front.load_failed'), { description: q.error?.message });
			});
		}
	});
	const view = $derived(
		windowView<Reply>(
			win,
			pages.map((p) => p.data),
			{ anchor: null, unfolded: true },
			SIDE_PAGE
		)
	);
	/** The replies drawn: the first `limit` of the window's, or all of them. */
	const drawn = $derived(limit === undefined ? view.replies : view.replies.slice(0, limit));
	/** Some replies are held back by `limit` (the caller offers them). */
	const held = $derived(limit !== undefined && limit < names.length);
	const first = $derived(pages[0]);
	/** Replies after the shown pages ("Load more (N left)"). */
	const later = $derived(laterThanShown(win, view.loadedPages, names.length, SIDE_PAGE));
	/** A page of the window after the shown ones is still missing (loading, or failed). */
	const gap = $derived(view.loadedPages < pages.length);
	const gapLoading = $derived(pages.slice(view.loadedPages).some((p) => p.loading));
	const showMore = $derived(gap ? view.loadedPages > 0 : later > 0);
	const hostName = $derived(cachedProfile(host.owner).data?.displayname || host.owner);

	/** "Load more": the next page, or a retry of a missing page of the window (as the main list). */
	function loadMore() {
		if (!gap) {
			win = loadLater(win);
			return;
		}
		for (const p of pagesToRetry(pages, view.loadedPages)) void p.refresh();
	}

	$effect(() => {
		const rs = view.replies;
		untrack(() => onreplies(rs));
	});

	// A new target (or a conversation that grew) moves the window to the target's pages.
	let arrivedFor: string | null = null;
	$effect(() => {
		const t = target;
		const index = t === null ? -1 : names.indexOf(t);
		if (t === null) arrivedFor = null;
		if (t === null || index < 0 || arrivedFor === t) return;
		untrack(() => (win = placeWindow(win, Math.floor(index / SIDE_PAGE))));
	});

	// The target's page is in: scroll to it and focus it, then say so (once per target).
	$effect(() => {
		const t = target;
		if (t === null || arrivedFor === t) return;
		const outcome = sideArrival({
			names,
			target: t,
			win,
			loadedPages: view.loadedPages,
			loaded: new Set(view.replies.map((r) => r.shortname)),
			// a page loading again (its retry) is a wait, not a failure
			failed: pages.map(pageFailed)
		});
		if (outcome === 'wait') return;
		arrivedFor = t;
		untrack(() => {
			void tick().then(() => {
				const el = outcome === 'found' ? document.getElementById(t) : null;
				if (el) {
					el.scrollIntoView({ block: 'start' });
					el.focus({ preventScroll: true });
				}
				onarrived(t, !!el);
			});
		});
	});
</script>

<section
	{id}
	data-testid="side-conversation"
	aria-label={$_('thread.side_region', { values: { name: hostName } })}
	class="ms-4 border-s border-border ps-3 sm:ms-8 sm:ps-4"
>
	{#if view.before > 0}
		<FoldedReplies count={view.before} loading={earlier !== null} onclick={showEarlier} />
	{/if}
	{#if first?.error && !first.data}
		<p class="py-4 text-sm text-destructive">
			{$_('front.load_failed')}
			<Button variant="outline" class="ms-2" onclick={() => first.refresh()}>
				{$_('common.retry')}
			</Button>
		</p>
	{:else if drawn.length}
		<ol>
			{#each drawn as r (r.shortname)}
				<li>
					<PostItem
						{thread}
						reply={r}
						postKey={r.shortname}
						compact
						quotedAuthor={quotedAuthor(r.body.quote_of)}
						onquote={canWrite ? onquote : undefined}
						{onreply}
						onseen={onseen ? () => onseen(r.shortname) : undefined}
						{settling}
						class="border-b border-border py-3.5"
					/>
				</li>
			{/each}
		</ol>
		{#if showMore && !held}
			<LoadMore
				class="border-b border-border py-3"
				onclick={loadMore}
				loading={gapLoading}
				remaining={later}
			/>
		{/if}
	{:else if pages.some((p) => p.loading)}
		<div class="flex flex-col gap-3 py-3" aria-busy="true">
			{#each { length: 2 }, i (i)}
				<Skeleton class="h-16" />
			{/each}
		</div>
	{/if}
	{@render more?.()}
	{#if canWrite && parts.ReplyComposer}
		<parts.ReplyComposer
			{thread}
			parent={host.shortname}
			parentAuthor={host.owner}
			bind:quote={prefill}
		/>
	{/if}
	<Button variant="ghost" class="mt-2 h-9" onclick={onhide}>{$_('thread.side_hide')}</Button>
</section>
