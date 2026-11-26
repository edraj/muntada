<!--
  Classic's thread table (spec §6.5): a board panel with the columns Thread, Replies and Last
  post. A row has a state icon (closed, pinned, unread or read: rowState), the title (bold when
  unread) with its meta line (the starter, the category chip, "N new", Pinned, Solved, Closed),
  the replies and the last post: its last poster and when. The last posters of the page come
  from one cached search per scope (lastPosters), their profiles primed once before the rows
  show them. Under 760px the columns stack under the title, whose link is 44px tall.
  Props: items (TableItem[]), focus? (index of the keyboard-focused row, lightly tinted so its
  muted and green text keeps AA; the focused title's outline marks it), showCategory?
  (true), loading? (skeleton rows), ctx ({ now, joinedAt }), empty? (snippet shown when there are
  no items), below? (snippet (item, index) shown inside each row under its topic), pick? (snippet
  (item, index): bulk moderation's checkbox, in the state icon's place while a moderator selects;
  the meta line still says Pinned and Closed).
  Keeps the list contract: one `data-testid="thread-row"` per item in order, the title link to
  the thread, `aria-current="true"` on the focused row.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import DuplicateChip from '$lib/components/lists/DuplicateChip.svelte';
	import { onMount, untrack, type Snippet } from 'svelte';
	import LockIcon from '@lucide/svelte/icons/lock';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import MessageSquareTextIcon from '@lucide/svelte/icons/message-square-text';
	import PinIcon from '@lucide/svelte/icons/pin';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { rowView, type TableItem } from '$lib/components/lists/rowView';
	import { duplicatesStateFor } from '$lib/forum/duplicates';
	import EventDateBadge from '$lib/components/post/EventDateBadge.svelte';
	import { formatDateTime, formatNumber, formatRelative } from '$lib/format';
	import { knownPosters, loadPosters } from '$lib/forum/lastPosters';
	import { primeProfiles } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { repliesSubpath, threadUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { onRefocus } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { rowState, type RowState } from './classicRow';

	interface Props {
		items: TableItem[];
		focus?: number | null;
		showCategory?: boolean;
		loading?: boolean;
		ctx: { now: Date; joinedAt: Date | null };
		empty?: Snippet;
		/** Rendered inside each row under its topic (the item and its index). */
		below?: Snippet<[TableItem, number]>;
		/** In the state icon's place (bulk moderation's checkbox). */
		pick?: Snippet<[TableItem, number]>;
	}
	let {
		items,
		focus = null,
		showCategory = true,
		loading = false,
		ctx,
		empty,
		below,
		pick
	}: Props = $props();
	/** Duplicate marks show only once the forum has them (one marker read, when a row has one). */
	const dupState = $derived(duplicatesStateFor(items.map((i) => i.thread)));
	const duplicates = $derived(dupState?.data === 'ready');

	const isQa = (postType: string) =>
		forum.settings?.post_types.find((p) => p.key === postType)?.qa === true;
	const pathOf = (item: TableItem) => repliesSubpath(item.thread.ref);

	const scopes = $derived(forum.settings ? session.access.scopes : []);
	// The last posters known so far (never blanked by a longer or changed page: an answer is kept
	// by thread and newest-reply time), and one search per scope for the threads not yet known.
	let loadedAt = $state(0);
	const posters = $derived.by(() => {
		void loadedAt;
		return knownPosters(items);
	});
	$effect(() => {
		const sc = scopes;
		const page = items;
		if (!sc.length || !page.length) return;
		let live = true;
		loadPosters(sc, page)
			.then(() => {
				if (live) loadedAt++;
			})
			.catch(() => {}); // the times show alone
		return () => (live = false);
	});

	// Every name the rows show, in one profiles query before they mount (and again on refocus).
	const people = $derived([...new Set([...items.map((i) => i.thread.owner), ...posters.values()])]);
	$effect.pre(() => {
		const users = people;
		untrack(() => void primeProfiles(users));
	});
	onMount(() => onRefocus(() => void primeProfiles(people)));

	const ICONS = {
		closed: LockIcon,
		pinned: PinIcon,
		unread: MessageSquareTextIcon,
		read: MessageSquareIcon
	};
	// closed and pinned rows say so in their visible marks
	const STATE_TEXT: Partial<Record<RowState, string>> = {
		unread: 'lists.unread',
		read: 'classic.lists.legend_none'
	};
	const num = (n: number) => formatNumber(n, i18n.locale);
	const grid = 'min-[760px]:grid-cols-[2.5rem_minmax(0,1fr)_5rem_14rem]';
</script>

<div class="w-full overflow-hidden rounded-md border border-border bg-card">
	<div
		class={cn(
			'hidden gap-x-3 border-b border-border bg-primary px-4 py-2 text-[12.5px] font-semibold text-primary-foreground min-[760px]:grid',
			grid
		)}
		aria-hidden="true"
	>
		<span></span>
		<span>{$_('classic.lists.col_thread')}</span>
		<span class="text-end">{$_('lists.col_replies')}</span>
		<span>{$_('classic.lists.col_last_post')}</span>
	</div>

	{#if loading}
		<ul class="m-0 list-none p-0" aria-busy="true" aria-label={$_('lists.loading')}>
			{#each [0, 1, 2, 3, 4, 5] as n (n)}
				<li class="flex items-center gap-3 border-b border-border px-4 py-3 last:border-b-0">
					<span class="size-10 shrink-0 animate-pulse rounded-md bg-muted"></span>
					<span class="flex-1 space-y-2">
						<span class="block h-4 w-2/3 animate-pulse rounded bg-muted"></span>
						<span class="block h-3 w-1/3 animate-pulse rounded bg-muted"></span>
					</span>
				</li>
			{/each}
		</ul>
	{:else if items.length === 0}
		{@render empty?.()}
	{:else}
		<ul class="m-0 list-none p-0">
			{#each items as item, i (pathOf(item))}
				{@const thread = item.thread}
				{@const view = rowView(item, { ...ctx, qa: isQa(thread.postType), duplicates })}
				{@const state = rowState(view)}
				{@const Icon = ICONS[state]}
				{@const activity = item.stats.lastActivity}
				{@const last = posters.get(pathOf(item))}
				{@const category = forum.category(thread.category)}
				<li
					class={cn(
						'grid grid-cols-[2.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1.5 border-b border-border px-4 py-3 last:border-b-0 min-[760px]:items-center',
						grid,
						focus === i ? 'bg-muted/50' : 'hover:bg-muted/40',
						'has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-ring'
					)}
					data-testid="thread-row"
					aria-current={focus === i ? 'true' : undefined}
				>
					{#if pick}
						<span class="flex size-10 items-center justify-center">{@render pick(item, i)}</span>
					{:else}
						<span
							class={cn(
								'flex size-10 items-center justify-center rounded-md',
								state === 'unread'
									? 'bg-primary text-primary-foreground'
									: state === 'pinned'
										? 'bg-muted text-foreground ring-1 ring-primary'
										: 'bg-muted text-muted-foreground ring-1 ring-border'
							)}
							data-state={state}
							aria-hidden="true"
						>
							<Icon class="size-5" />
						</span>
					{/if}

					<div class="min-w-0">
						<a
							href={href(threadUrl(thread) as `/${string}`)}
							class={cn(
								'inline-block py-3 text-[15px] leading-snug break-words hover:underline focus-visible:outline-none min-[760px]:py-0',
								view.bold ? 'font-semibold' : 'font-normal'
							)}
							dir="auto"
						>
							{thread.body.title}
						</a>
						{#if STATE_TEXT[state]}<span class="sr-only">{$_(STATE_TEXT[state]!)}</span>{/if}
						<div
							class="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground"
						>
							{#if view.pinned}
								<span class="inline-flex items-center gap-1 font-semibold">
									<PinIcon class="size-3" aria-hidden="true" />{$_('lists.pinned')}
								</span>
							{/if}
							{#if showCategory}
								<CategoryChip category={category ?? thread.category} size="sm" />
							{/if}
							<EventDateBadge {thread} />
							<span>
								{$_('classic.lists.started_by')}
								<UserLink user={thread.owner} class="text-foreground" />
							</span>
							{#if view.solved}
								<span class="font-semibold text-success">{$_('lists.solved')}</span>
							{/if}
							{#if view.duplicate}<DuplicateChip />{:else if view.closed}<span
									>{$_('lists.closed')}</span
								>{/if}
							{#if view.newReplies}
								<span class="font-semibold text-success">
									{$_('lists.new_replies', {
										values: { count: view.newReplies, n: num(view.newReplies) }
									})}
								</span>
							{/if}
						</div>
					</div>

					<span
						class="col-start-2 text-[13px] tabular-nums min-[760px]:col-start-auto min-[760px]:text-end min-[760px]:text-[14px]"
					>
						<span aria-hidden="true">{num(view.replies)}</span>
						<span class="sr-only">
							{$_('front.replies_count', { values: { count: view.replies, n: num(view.replies) } })}
						</span>
					</span>

					<div
						class="col-start-2 flex min-w-0 items-center gap-1.5 text-[12.5px] text-muted-foreground min-[760px]:col-start-auto"
					>
						<span class="sr-only">{$_('classic.lists.col_last_post')}</span>
						{#if last}
							<Avatar user={last} size="sm" />
							<UserLink user={last} class="truncate text-foreground" />
						{/if}
						<time
							class="shrink-0 whitespace-nowrap"
							datetime={activity.toISOString()}
							title={formatDateTime(activity, i18n.locale)}
						>
							{formatRelative(activity, i18n.locale)}
						</time>
					</div>

					{#if below}
						<div class="col-span-full min-w-0 min-[760px]:col-start-2">
							{@render below(item, i)}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>
