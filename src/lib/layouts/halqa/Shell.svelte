<!--
  Halqa's shell for every public page (spec 2026-12-03 §4), the forum as conversations: the icon
  rail (Rail: a column at the start from 768px up, a bar at the bottom below it), then by page
  (arrangementFor):
  - a conversation list (Latest, Following, Top this week, a category drawn in Halqa): the list
    column (its header, ColumnHeader, then the page), and from 64rem an empty chat pane beside it;
  - a thread drawn in Halqa: the chat pane (the page), and from 64rem the conversation list beside
    it (BesideList: the list the thread was opened from, kept while the reader moves from thread to
    thread, else the home list). Below 64rem the chat stands alone (stack navigation: its header's
    back button leads to the list), and the bottom bar hides (it stays mounted: its bell watches
    the inbox);
  - every other page: one pane.
  The document scrolls the page (the chat, a list on a phone); from 64rem the rail and the list
  column stay put, the list scrolling on its own, its position kept as the page beside it changes.
  Under the announcement bar (the root layout's, above this shell) they start below what is left
  of it on screen and are that much shorter (`--announce-top`), and the root fills the rest of the
  window (app.css's rule for a `.min-h-dvh` after the bar), so a short page doesn't scroll.
  The frame is at most 1680px wide. Props: ShellProps (children; `active` is Saha's, and `onsearch`
  is not needed: the list column holds the search field, which the `/` shortcut finds, and
  elsewhere it opens the search page).
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { afterNavigate, beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { MediaQuery } from 'svelte/reactivity';
	import { threadUrl } from '$lib/model/paths';
	import { forum } from '$lib/state/forum.svelte';
	import { neighbors } from '$lib/state/listMemory.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { pageLayout } from '../current.svelte';
	import type { ShellProps } from '../types';
	import { arrangementFor, listBeside, type ConversationList } from './arrangement';
	import BesideList from './BesideList.svelte';
	import ChatPlaceholder from './ChatPlaceholder.svelte';
	import ColumnHeader from './ColumnHeader.svelte';
	import { provideHalqaShell } from './context';
	import Rail from './Rail.svelte';

	let { children }: ShellProps = $props();

	/** The three columns, from 64rem (written in rem, as Tailwind's `lg:`). */
	const columns = new MediaQuery('min-width: 64rem');

	const arrangement = $derived(
		arrangementFor({
			routeId: page.route.id,
			pathname: page.url.pathname,
			catParam: page.params.cat ?? null,
			settings: forum.settings,
			categories: pageLayout.categories,
			forum: pageLayout.forum
		})
	);

	// The list beside a thread: the one it was opened from; a thread reached otherwise (a link in a
	// post, a notification) keeps the list shown before it.
	let lastFrom: string | null = null;
	const from = $derived.by(() => {
		if (arrangement.kind !== 'thread' || !page.params.cat || !page.params.thread) return lastFrom;
		const here = threadUrl({ category: page.params.cat, shortname: page.params.thread });
		const at = neighbors(here).listUrl;
		if (at) lastFrom = at;
		return at ?? lastFrom;
	});
	const beside = $derived(
		listBeside(
			from,
			{ settings: forum.settings, categories: pageLayout.categories, forum: pageLayout.forum },
			session.isMember
		)
	);
	const current = $derived<ConversationList | null>(
		arrangement.kind === 'list'
			? arrangement.current
			: arrangement.kind === 'thread'
				? beside
				: null
	);

	provideHalqaShell({
		get current() {
			return current;
		},
		get columns() {
			return columns.current;
		}
	});

	// The list column scrolls on its own from 64rem: its position is kept per list while the page
	// beside it changes (a list's page and its threads draw the same rows), and the open thread's
	// row is brought into view.
	let column = $state<HTMLElement | null>(null);
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, read after navigating
	const scrolls = new Map<string, number>();
	beforeNavigate(() => {
		if (column && current && columns.current) scrolls.set(current.url, column.scrollTop);
	});
	afterNavigate(() => {
		void tick().then(() => {
			const el = column;
			if (!el || !current || !columns.current) return;
			const y = scrolls.get(current.url);
			if (y !== undefined) el.scrollTop = y;
			el.querySelector('[data-open-conversation]')?.scrollIntoView({ block: 'nearest' });
		});
	});

	/**
	 * Room under the content for the bottom bar (phones), where it shows; `--bar-room` is that
	 * height for a toolbar stuck to the bottom (bulk moderation's) to clear.
	 */
	const barRoom =
		'pb-[calc(3.5rem+env(safe-area-inset-bottom))] [--bar-room:calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0 md:[--bar-room:0px]';
</script>

<div class="flex min-h-dvh justify-center bg-background">
	<div
		class="relative flex w-full max-w-[1680px] min-w-0 min-[1680px]:border-x min-[1680px]:border-border"
		data-testid="halqa-shell"
	>
		<Rail hidden={arrangement.kind === 'thread'} />

		{#if arrangement.kind === 'wide'}
			<main id="main" class={cn('min-w-0 flex-1 px-4 pt-6 md:px-8 md:pb-10', barRoom)}>
				<div class="mx-auto w-full max-w-5xl">
					{@render children()}
				</div>
			</main>
		{:else}
			{#if arrangement.kind === 'list' || columns.current}
				<div
					bind:this={column}
					class={cn(
						'min-w-0 bg-card lg:sticky lg:top-[var(--announce-top,0px)] lg:h-[calc(100dvh-var(--announce-top,0px))] lg:w-[22.5rem] lg:shrink-0 lg:overflow-y-auto lg:overscroll-contain lg:border-e lg:border-border xl:w-[25rem]',
						arrangement.kind === 'list' ? 'flex-1 lg:flex-none' : '',
						barRoom
					)}
					data-testid="halqa-list-column"
				>
					<ColumnHeader {current} />
					{#if arrangement.kind === 'list'}
						<main
							id="main"
							class="px-2 pb-4 [&_[data-testid=community-panel]]:px-3 [&_[data-testid=missed-banner]]:mx-3"
						>
							{@render children()}
						</main>
					{:else}
						<BesideList list={beside} />
					{/if}
				</div>
			{/if}
			{#if arrangement.kind === 'thread'}
				<!-- a suspended member's banner (the front layout's first child) sits above the chat, inset
				     as its messages are -->
				<main
					id="main"
					class="min-w-0 flex-1 [&>[data-testid=suspended-banner]]:mx-4 [&>[data-testid=suspended-banner]]:mt-3 [&>[data-testid=suspended-banner]]:mb-0 md:[&>[data-testid=suspended-banner]]:mx-6"
				>
					{@render children()}
				</main>
			{:else if columns.current}
				<ChatPlaceholder />
			{/if}
		{/if}
	</div>
</div>
