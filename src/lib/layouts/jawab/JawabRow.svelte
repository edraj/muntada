<!--
  One Jawab question row (render inside ThreadTable's <ol>): the stats column (the answers box:
  green and ticked when an answer is accepted, a green outline when answered, red when there are
  none, plain for a thread that isn't a question; and the helpful count) at the reading start,
  stacking under the text below 700px; the text: the title (bold when unread; its link covers the
  row), a two-line excerpt, the category and who acted last (rowView's `last`: "<name> asked /
  answered / replied <time>", or "Active <time>" while the newest reply's author is unknown).
  Props: item (TableItem), ctx ({ now, joinedAt }), qa (a question type), answers (main replies,
  null while unknown), poster? (the newest reply's author, null while unknown), focused? (false),
  showCategory? (true), below? (a snippet (item, index)
  drawn under the text, above the title link's cover: search's hit snippet and reply hits), pick?
  (a snippet (item, index) before the title, above the cover: bulk moderation's checkbox), index?
  (0, passed to `below` and `pick`).
  Keeps the list contract: `data-testid="thread-row"`, the title link to the thread,
  `aria-current="true"` on the focused row.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import DuplicateChip from '$lib/components/lists/DuplicateChip.svelte';
	import CheckIcon from '@lucide/svelte/icons/check';
	import LockIcon from '@lucide/svelte/icons/lock';
	import PinIcon from '@lucide/svelte/icons/pin';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import type { TableItem } from '$lib/components/lists/rowView';
	import EventDateBadge from '$lib/components/post/EventDateBadge.svelte';
	import { formatDateTime, formatNumber, formatRelative } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { threadUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import HelpfulCount from './HelpfulCount.svelte';
	import { jawabRow } from './rowView';

	interface Props {
		item: TableItem;
		ctx: { now: Date; joinedAt: Date | null; duplicates?: boolean };
		qa: boolean;
		answers: number | null;
		poster?: string | null;
		focused?: boolean;
		showCategory?: boolean;
		below?: Snippet<[TableItem, number]>;
		pick?: Snippet<[TableItem, number]>;
		index?: number;
	}
	let {
		item,
		ctx,
		qa,
		answers,
		poster = null,
		focused = false,
		showCategory = true,
		below,
		pick,
		index = 0
	}: Props = $props();

	const thread = $derived(item.thread);
	const view = $derived(jawabRow(item, { ...ctx, qa, answers, poster }));
	const category = $derived(forum.category(thread.category));
	const num = (n: number) => formatNumber(n, i18n.locale);
	const countText = $derived(
		view.count === null
			? null
			: $_(qa ? 'jawab.lists.answers' : 'jawab.lists.replies', {
					values: { count: view.count, n: num(view.count) }
				})
	);
	const mark = 'inline-flex items-center gap-1 text-xs font-semibold';

	// The states use the theme's success and destructive tokens on the page background, which
	// every preset keeps at AA in light and dark.
	const BOX = {
		accepted: 'border-success bg-success text-background',
		answered: 'border-success bg-transparent text-success',
		none: 'border-border bg-transparent text-foreground',
		plain: 'border-border bg-transparent text-foreground',
		pending: 'border-border bg-transparent text-muted-foreground'
	} as const;
</script>

<li
	class={cn(
		'relative flex flex-col gap-3 border-b border-border px-3 py-4 min-[700px]:flex-row min-[700px]:gap-4',
		focused ? 'bg-muted/60 ring-2 ring-ring/60 ring-inset' : 'hover:bg-muted/30',
		'has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-inset'
	)}
	data-testid="thread-row"
	aria-current={focused ? 'true' : undefined}
>
	<div class="flex min-w-0 flex-1 flex-col gap-1.5">
		<!-- the title and, while a moderator selects, its checkbox before it -->
		<div class={pick ? 'flex min-w-0 items-start gap-1' : 'contents'}>
			{#if pick}<span class="-my-2.5 -ms-2">{@render pick(item, index)}</span>{/if}
			<h2 class="m-0 min-w-0 text-base leading-snug break-words">
				<a
					href={href(threadUrl(thread) as `/${string}`)}
					class={cn(
						'after:absolute after:inset-0 after:content-[""] hover:underline focus-visible:outline-none',
						view.bold ? 'font-semibold' : 'font-medium'
					)}
					dir="auto"
				>
					{thread.body.title}
				</a>
				{#if view.bold}<span class="sr-only">{$_('lists.unread')}</span>{/if}
			</h2>
		</div>
		{#if view.excerpt}
			<p class="m-0 line-clamp-2 text-sm break-words text-muted-foreground" dir="auto">
				{view.excerpt}
			</p>
		{/if}
		<div
			class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground"
		>
			{#if showCategory}
				<span class="relative z-10 min-w-0">
					<CategoryChip category={category ?? thread.category} size="sm" />
				</span>
			{/if}
			<EventDateBadge {thread} />
			{#if view.pinned}
				<span class={cn(mark, 'text-foreground')}>
					<PinIcon class="size-3" aria-hidden="true" />{$_('lists.pinned')}
				</span>
			{/if}
			{#if view.duplicate}
				<DuplicateChip class={mark} />
			{:else if view.closed}
				<span class={mark}><LockIcon class="size-3" aria-hidden="true" />{$_('lists.closed')}</span>
			{/if}
			<span class="relative z-10 min-w-0">
				{#if view.last.user}
					<UserLink user={view.last.user} class="font-medium text-foreground" />
					{$_(`jawab.lists.${view.last.verb}`)}
				{:else}
					{$_('jawab.lists.last_active')}
				{/if}
				<time
					datetime={view.last.at.toISOString()}
					title={formatDateTime(view.last.at, i18n.locale)}
					class="whitespace-nowrap"
				>
					{formatRelative(view.last.at, i18n.locale, ctx.now)}
				</time>
			</span>
		</div>
		{#if below}
			<!-- above the title link's cover, so its links take their own clicks -->
			<div class="relative z-10 min-w-0">{@render below(item, index)}</div>
		{/if}
	</div>

	<div
		class="flex shrink-0 items-center gap-3 min-[700px]:order-first min-[700px]:w-24 min-[700px]:flex-col min-[700px]:items-stretch min-[700px]:gap-1.5"
	>
		<span
			class={cn(
				'inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border-2 px-3 py-1 text-center text-sm leading-tight font-semibold tabular-nums',
				BOX[view.box]
			)}
			data-box={view.box}
		>
			{#if view.box === 'accepted'}
				<CheckIcon class="size-4 shrink-0" aria-hidden="true" />
				<span class="sr-only">{$_('jawab.lists.accepted')}</span>
			{/if}
			{#if countText !== null}
				{countText}
			{:else if view.box === 'pending'}
				<span aria-hidden="true">&ndash;</span>
				<span class="sr-only">{$_('jawab.lists.counting')}</span>
			{/if}
		</span>
		<span class="min-[700px]:text-center"><HelpfulCount {thread} /></span>
	</div>
</li>
