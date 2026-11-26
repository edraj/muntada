<!--
  One Daftar row (render inside ThreadTable's <ul>): a 44px starter avatar, the title and a meta
  line (Pinned, category, an event's date, "by <name>", Solved or Closed), the replies count and the activity time.
  The current row (`focused`: the one `j`/`k` reached) gets a quiet neutral tint, and a focus
  ring while the keyboard focus is on one of its links; hover is a lighter tint.
  Props: item (TableItem), view (RowView), focused? (false), showCategory? (true), class?,
  below? (snippet (item, index) rendered under the topic), pick? (snippet (item, index) before
  the avatar: bulk moderation's checkbox), index?.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import DuplicateChip from '$lib/components/lists/DuplicateChip.svelte';
	import PinIcon from '@lucide/svelte/icons/pin';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import CategoryPath from '$lib/components/forum/CategoryPath.svelte';
	import EventDateBadge from '$lib/components/post/EventDateBadge.svelte';
	import { formatDateTime, formatNumber, formatRelative } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { threadUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import type { RowView, TableItem } from './rowView';

	interface Props {
		item: TableItem;
		view: RowView;
		focused?: boolean;
		showCategory?: boolean;
		class?: string;
		/** Extra content under the topic, spanning the row from the title's start edge. */
		below?: Snippet<[TableItem, number]>;
		/** Before the avatar (bulk moderation's checkbox). */
		pick?: Snippet<[TableItem, number]>;
		/** This row's position, passed to `below` and `pick`. */
		index?: number;
	}

	let {
		item,
		view,
		focused = false,
		showCategory = true,
		class: className,
		below,
		pick,
		index = 0
	}: Props = $props();

	const thread = $derived(item.thread);
	const category = $derived(forum.category(thread.category));
	const activity = $derived(item.stats.lastActivity);
	const absolute = $derived(formatDateTime(activity, i18n.locale));
	const repliesText = $derived(view.replies > 99 ? '99+' : formatNumber(view.replies, i18n.locale));
	const newText = $derived(
		(view.newReplies ?? 0) > 99 ? '99+' : formatNumber(view.newReplies ?? 0, i18n.locale)
	);
</script>

<li
	class={cn(
		'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-border px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_5.75rem_7.5rem] md:px-8',
		focused ? 'bg-muted' : 'hover:bg-muted/50',
		'has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-ring',
		className
	)}
	data-testid="thread-row"
	aria-current={focused ? 'true' : undefined}
>
	<div class="flex min-w-0 items-center gap-3.5">
		{#if pick}{@render pick(item, index)}{/if}
		<Avatar user={thread.owner} class="size-11 shrink-0" />
		<div class="min-w-0">
			<a
				href={href(threadUrl(thread) as `/${string}`)}
				class={cn(
					// the row's ring shows its keyboard focus
					'text-[15.5px] leading-snug break-words hover:underline focus-visible:outline-none',
					view.bold ? 'font-semibold' : 'font-normal'
				)}
				dir="auto"
			>
				{thread.body.title}
			</a>
			{#if view.bold}<span class="sr-only">{$_('lists.unread')}</span>{/if}
			<div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
				{#if view.pinned}
					<span class="inline-flex items-center gap-1 font-semibold">
						<PinIcon class="size-3" aria-hidden="true" />{$_('lists.pinned')}
					</span>
				{/if}
				{#if showCategory}
					<CategoryPath category={category ?? thread.category} />
				{/if}
				<EventDateBadge {thread} />
				<span dir="auto">{$_('lists.by', { values: { name: thread.owner } })}</span>
				{#if view.solved}
					<span class="font-semibold text-success">{$_('lists.solved')}</span>
				{/if}
				{#if view.duplicate}<DuplicateChip />{:else if view.closed}<span>{$_('lists.closed')}</span
					>{/if}
			</div>
		</div>
	</div>

	<div class="flex flex-col items-end gap-0.5 tabular-nums">
		<span
			class="text-[15px]"
			title={$_('front.replies_count', {
				values: { count: view.replies, n: formatNumber(view.replies, i18n.locale) }
			})}
		>
			<span aria-hidden="true">{repliesText}</span>
			<span class="sr-only">
				{$_('front.replies_count', {
					values: { count: view.replies, n: formatNumber(view.replies, i18n.locale) }
				})}
			</span>
		</span>
		{#if view.newReplies}
			<span class="text-xs font-semibold text-success">
				{$_('lists.new_replies', { values: { count: view.newReplies, n: newText } })}
			</span>
		{/if}
	</div>

	<time
		class="col-span-2 text-xs whitespace-nowrap text-muted-foreground md:col-span-1 md:text-end md:text-[13.5px]"
		datetime={activity.toISOString()}
		title={absolute}
	>
		{formatRelative(activity, i18n.locale)}
	</time>

	{#if below}
		<div class="col-span-full min-w-0 ps-[3.625rem]">{@render below(item, index)}</div>
	{/if}
</li>
