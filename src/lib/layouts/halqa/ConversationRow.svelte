<!--
  One conversation of Halqa's list (render inside ThreadTable's <ol>), as the mockup draws it: the
  starter's avatar with the category's colour on its corner (on lists that span categories), the
  title (bold when unread; Pinned and Solved marks, an event's date badge), the preview line ("Name:
  what they wrote last", the opening post while there are no replies), and at the end the time of
  the last activity and one badge ("N new", Closed, "N today", "New", else the plain reply count, 0
  included). The whole row is the link to the thread; `open` marks the thread open beside the list
  (`aria-current="page"` on its link), whose accent tint takes the muted and primary text to its
  own foreground (AA in every preset). Props: item, view (ConversationView), now (the list's
  clock: the time moves on with it), focused? (false), open? (false), showCategory? (true), below?
  (snippet (item, index) under the link: search's hits), pick? (snippet (item, index) before the
  link, its sibling rather than inside it: bulk moderation's checkbox), index? (0).
  Keeps the list contract: `data-testid="thread-row"`, the link to the thread, `aria-current="true"`
  on the focused row.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import DuplicateChip from '$lib/components/lists/DuplicateChip.svelte';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import LockIcon from '@lucide/svelte/icons/lock';
	import MessageCircleIcon from '@lucide/svelte/icons/message-circle';
	import PinIcon from '@lucide/svelte/icons/pin';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import EventDateBadge from '$lib/components/post/EventDateBadge.svelte';
	import type { TableItem } from '$lib/components/lists/rowView';
	import { formatDateTime, formatNumber, pickText } from '$lib/format';
	import { cachedProfile } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { threadUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import type { ConversationView } from './conversationView';
	import { shortWhen } from './time';

	interface Props {
		item: TableItem;
		view: ConversationView;
		/** The list's clock (its rows' times move on with it). */
		now: Date;
		focused?: boolean;
		open?: boolean;
		showCategory?: boolean;
		below?: Snippet<[TableItem, number]>;
		pick?: Snippet<[TableItem, number]>;
		index?: number;
	}

	let {
		item,
		view,
		now,
		focused = false,
		open = false,
		showCategory = true,
		below,
		pick,
		index = 0
	}: Props = $props();

	const thread = $derived(item.thread);
	const category = $derived(forum.category(thread.category));
	const categoryName = $derived(
		category ? pickText(category.name, i18n.locale) || category.key : thread.category
	);
	const when = $derived(item.stats.lastActivity);
	const num = (n: number) => formatNumber(n, i18n.locale);
	const capped = (n: number) => (n > 99 ? `${num(99)}+` : num(n));

	// The preview's name: the author's display name (primed for the page), else their username.
	const who = $derived('who' in view.preview ? view.preview.who : null);
	const whoProfile = $derived(who ? cachedProfile(who) : null);
	const whoName = $derived(who ? whoProfile?.data?.displayname || who : '');

	const pill =
		'inline-flex h-5.5 items-center gap-1 rounded-full px-2 text-[11.5px] font-bold whitespace-nowrap tabular-nums';
</script>

<li
	class={cn(
		'relative rounded-[14px]',
		open
			? 'bg-accent text-accent-foreground [--muted-foreground:var(--accent-foreground)] [--primary:var(--accent-foreground)]'
			: 'hover:bg-muted/30',
		focused && 'ring-2 ring-ring/60',
		// the checkbox beside the link (a search's `below` and a moderator's `pick` never meet)
		pick && 'flex items-center ps-1'
	)}
	data-testid="thread-row"
	aria-current={focused ? 'true' : undefined}
>
	{#if pick}{@render pick(item, index)}{/if}
	<a
		href={href(threadUrl(thread) as `/${string}`)}
		aria-current={open ? 'page' : undefined}
		data-open-conversation={open || undefined}
		class={cn(
			'grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-3 rounded-[14px] px-3 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring',
			pick && 'min-w-0 flex-1 ps-1'
		)}
	>
		<span class="relative size-12" aria-hidden="true">
			<Avatar user={thread.owner} class="size-12 text-[15px] font-bold" />
			{#if showCategory}
				<span
					class={cn(
						'absolute -end-px -bottom-px size-3.5 rounded-full border-2 bg-muted-foreground',
						open ? 'border-accent' : 'border-card'
					)}
					style:background-color={category?.color || null}
				></span>
			{/if}
		</span>

		<span class="min-w-0">
			<span class="flex min-w-0 items-center gap-1.5">
				<bdi
					class={cn(
						'min-w-0 truncate text-[15px] leading-snug',
						view.bold ? 'font-bold' : 'font-medium'
					)}
					dir="auto"
					>{thread.body.deleted && !thread.body.title
						? $_('front.deleted')
						: thread.body.title}</bdi
				>
				{#if view.pinned}
					<PinIcon class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
					<span class="sr-only">{$_('front.pinned')}</span>
				{/if}
				{#if view.solved}
					<CircleCheckIcon class="size-3.5 shrink-0 text-success" aria-hidden="true" />
					<span class="sr-only">{$_('front.solved')}</span>
				{/if}
				<EventDateBadge {thread} class="shrink-0" />
			</span>
			<span class="mt-0.5 block truncate text-[13.5px] text-muted-foreground" dir="auto">
				{#if view.preview.kind === 'reply' || view.preview.kind === 'opening'}
					<b class="font-semibold text-foreground"
						>{$_('halqa.lists.who', { values: { name: whoName } })}</b
					>
					{view.preview.text}
				{:else if view.preview.kind === 'deleted'}
					<b class="font-semibold text-foreground"
						>{$_('halqa.lists.who', { values: { name: whoName } })}</b
					>
					<i
						>{$_(
							view.preview.post === 'opening'
								? 'halqa.lists.deleted_post'
								: 'halqa.lists.deleted_reply'
						)}</i
					>
				{:else if view.preview.kind === 'ignored'}
					{$_('halqa.lists.ignored_reply')}
				{:else}
					{$_('front.replies_count', { values: { count: view.replies, n: num(view.replies) } })}
				{/if}
			</span>
			{#if showCategory}
				<span class="sr-only"
					>, {$_('halqa.lists.in_category', { values: { name: categoryName } })}</span
				>
			{/if}
		</span>

		<span class="flex flex-col items-end gap-1.5">
			<time
				datetime={when.toISOString()}
				title={formatDateTime(when, i18n.locale)}
				class={cn('text-xs', view.bold ? 'font-bold text-foreground' : 'text-muted-foreground')}
			>
				{shortWhen(when, i18n.locale, now, $_('halqa.lists.now'))}
			</time>
			{#if view.badge.kind === 'new'}
				<span class={cn(pill, 'bg-primary text-primary-foreground')} data-badge="new">
					{$_('halqa.lists.new_count', {
						values: { count: view.badge.n, n: capped(view.badge.n) }
					})}
				</span>
			{:else if view.badge.kind === 'fresh'}
				<span class={cn(pill, 'bg-primary text-primary-foreground')} data-badge="fresh">
					{$_('halqa.lists.fresh')}
				</span>
			{:else if view.badge.kind === 'duplicate'}
				<DuplicateChip class={cn(pill, 'border border-border text-muted-foreground')} />
			{:else if view.badge.kind === 'closed'}
				<span class={cn(pill, 'border border-border text-muted-foreground')} data-badge="closed">
					<LockIcon class="size-3" aria-hidden="true" />{$_('lists.closed')}
				</span>
			{:else if view.badge.kind === 'today'}
				<span class={cn(pill, 'bg-muted text-foreground')} data-badge="today">
					{$_('halqa.lists.today_count', {
						values: { count: view.badge.n, n: capped(view.badge.n) }
					})}
				</span>
			{:else}
				<span
					class="inline-flex h-5.5 items-center gap-1 text-xs text-muted-foreground tabular-nums"
					data-badge="count"
				>
					<MessageCircleIcon class="size-3.5" aria-hidden="true" />
					<span aria-hidden="true">{num(view.badge.n)}</span>
					<span class="sr-only"
						>{$_('front.replies_count', {
							values: { count: view.badge.n, n: num(view.badge.n) }
						})}</span
					>
				</span>
			{/if}
		</span>
	</a>
	{#if below}
		<div class="ps-[4.75rem] pe-3 pb-2.5">{@render below(item, index)}</div>
	{/if}
</li>
