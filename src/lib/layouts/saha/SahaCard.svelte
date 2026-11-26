<!--
  One Saha card (render inside ThreadTable's <ol>): the header line (avatar, name, time, category
  path, Pinned / Solved / Closed), the title (bold when unread; its link covers the card), the
  excerpt (two lines), the first picture, a reserved area for the extras (poll results or the
  accepted answer), and the footer (the reply count, 0 included, and "N new", the top reaction,
  Follow for members). The extras and the footer's reaction and follow state are read once, when
  the card comes into view; a failed read leaves the card as it is. Props: item (TableItem),
  view (CardView), focused? (false), showCategory? (true), below? (a snippet (item, index) drawn
  under the excerpt, above the title link's cover: search's hit snippet and reply hits), pick? (a
  snippet (item, index) at the start of the header line, above the cover: bulk moderation's
  checkbox), index? (0, passed to `below` and `pick`).
  Keeps the list contract: `data-testid="thread-row"`, the title link to the thread,
  `aria-current="true"` on the focused card.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import DuplicateChip from '$lib/components/lists/DuplicateChip.svelte';
	import { toast } from 'svelte-sonner';
	import BookmarkIcon from '@lucide/svelte/icons/bookmark';
	import BookmarkCheckIcon from '@lucide/svelte/icons/bookmark-check';
	import LockIcon from '@lucide/svelte/icons/lock';
	import PinIcon from '@lucide/svelte/icons/pin';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { formatDateTime, formatNumber, formatRelative } from '$lib/format';
	import { followsThread, setFollow } from '$lib/forum/follows';
	import { needsForumUpdate } from '$lib/forum/upgrade';
	import { i18n } from '$lib/i18n';
	import ReactionIcon from '$lib/components/post/ReactionIcon.svelte';
	import { reactionColorKey, reactionColorStyle } from '$lib/model/reactionColors';
	import { isBuiltinReactionKind } from '$lib/model/reactionIcons';
	import { threadKey, threadUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { invalidate } from '$lib/state/cache.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { followsPath } from '$lib/model/paths';
	import { inView } from '../inView';
	import { cardReactions, followRecords } from '../cardData';
	import type { TableItem } from '$lib/components/lists/rowView';
	import CardExtras from './CardExtras.svelte';
	import CategoryPath from '$lib/components/forum/CategoryPath.svelte';
	import EventDateBadge from '$lib/components/post/EventDateBadge.svelte';
	import { topReaction, type CardView } from './cardView';

	interface Props {
		item: TableItem;
		view: CardView;
		focused?: boolean;
		showCategory?: boolean;
		below?: Snippet<[TableItem, number]>;
		pick?: Snippet<[TableItem, number]>;
		index?: number;
	}
	let {
		item,
		view,
		focused = false,
		showCategory = true,
		below,
		pick,
		index = 0
	}: Props = $props();

	const thread = $derived(item.thread);
	const features = $derived(forum.settings?.features);
	const category = $derived(forum.category(thread.category));
	const me = $derived(session.isMember ? (session.user?.shortname ?? null) : null);
	const created = $derived(thread.createdAt);

	// The extras load once, when the card is first near the viewport.
	let seen = $state(false);
	const onEnter = () => (seen = true);

	const extra = $derived.by((): 'poll' | 'answer' | null => {
		if (view.extra === 'answer') return 'answer';
		if (view.extra === 'poll' && features?.polls && (thread.body.poll?.options.length ?? 0) > 0)
			return 'poll';
		return null;
	});
	// A reserved height (rem) so what follows the extras stays put while they load.
	const reserve = $derived(
		extra === 'poll'
			? (thread.body.poll?.options.length ?? 0) * 1.9 + 3.6
			: extra === 'answer'
				? 4.6
				: 0
	);

	const reactionsQ = $derived(seen && features?.reactions ? cardReactions(thread) : null);
	const top = $derived(
		reactionsQ?.data && !reactionsQ.error
			? topReaction(reactionsQ.data, me, features?.reaction_kinds ?? [])
			: null
	);
	const kindLabel = (kind: string) =>
		isBuiltinReactionKind(kind) ? $_(`engage.kind_${kind}`) : kind;

	// Follow: the record comes from the page's one followRecords entry.
	const followsQ = $derived(seen && me ? followRecords(me) : null);
	const key = $derived(threadKey(thread));
	const rec = $derived(followsQ?.data?.find((f) => f.key === key) ?? null);
	let want = $state<boolean | null>(null); // my toggle while it is being saved
	const following = $derived(
		want ?? (me && followsQ?.data ? followsThread(thread, rec, me) : null)
	);
	const canFollow = $derived(!!me && !!key);

	async function toggleFollow() {
		if (!me || following === null || want !== null) return;
		const next = !following;
		want = next;
		try {
			// known only when a record was found (none: setFollow reads, so a create never races one)
			await setFollow(me, thread, next ? 'following' : 'muted', rec ? { known: rec } : undefined);
			invalidate(followsPath(me));
			await followsQ?.refresh();
		} catch (e) {
			if (needsForumUpdate(e)) toast.error($_('upgrade.needed'));
			else toast.error($_('thread.follow_failed'));
		} finally {
			want = null;
		}
	}

	const num = (n: number) => formatNumber(n, i18n.locale);
	const newText = $derived((view.newReplies ?? 0) > 99 ? '99+' : num(view.newReplies ?? 0));
	const mark = 'inline-flex items-center gap-1 text-xs font-semibold';
</script>

<li
	class={cn(
		'relative flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground',
		focused ? 'bg-muted/60 ring-2 ring-ring/60' : 'hover:bg-muted/30',
		'has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring'
	)}
	data-testid="thread-row"
	aria-current={focused ? 'true' : undefined}
	{@attach inView(onEnter)}
>
	<div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
		{#if pick}<span class="-my-2 -ms-2">{@render pick(item, index)}</span>{/if}
		<span class="relative z-10 flex min-w-0 items-center gap-2">
			<Avatar user={thread.owner} size="sm" />
			<UserLink user={thread.owner} class="truncate font-medium text-foreground" />
		</span>
		<time
			datetime={created.toISOString()}
			title={formatDateTime(created, i18n.locale)}
			class="whitespace-nowrap"
		>
			{formatRelative(created, i18n.locale)}
		</time>
		{#if showCategory}
			<span class="relative z-10 min-w-0">
				<CategoryPath category={category ?? thread.category} />
			</span>
		{/if}
		<EventDateBadge {thread} />
		{#if view.pinned}
			<span class={cn(mark, 'text-foreground')}>
				<PinIcon class="size-3" aria-hidden="true" />{$_('lists.pinned')}
			</span>
		{/if}
		{#if view.solved}<span class={cn(mark, 'text-success')}>{$_('lists.solved')}</span>{/if}
		{#if view.duplicate}
			<DuplicateChip class={mark} />
		{:else if view.closed}
			<span class={mark}><LockIcon class="size-3" aria-hidden="true" />{$_('lists.closed')}</span>
		{/if}
	</div>

	<h2 class="m-0 text-base leading-snug break-words">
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

	{#if view.excerpt}
		<p class="m-0 line-clamp-2 text-sm break-words text-muted-foreground" dir="auto">
			{view.excerpt}
		</p>
	{/if}

	{#if below}
		<!-- above the title link's cover, so its links take their own clicks -->
		<div class="relative z-10 min-w-0">{@render below(item, index)}</div>
	{/if}

	{#if view.picture}
		<!-- the post's own rules decided this address (mediaSrc); decorative, the title says it -->
		<img
			src={view.picture}
			alt=""
			loading="lazy"
			decoding="async"
			class="aspect-video max-h-64 w-full rounded-lg bg-muted object-cover"
		/>
	{/if}

	{#if extra}
		<div class="min-w-0" style:min-height="{reserve}rem">
			{#if seen}<CardExtras {thread} kind={extra} {me} />{/if}
		</div>
	{/if}

	<div class="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
		<span class="tabular-nums">
			{$_('front.replies_count', { values: { count: view.replies, n: num(view.replies) } })}
		</span>
		{#if view.newReplies}
			<span class="font-semibold text-success">
				{$_('lists.new_replies', { values: { count: view.newReplies, n: newText } })}
			</span>
		{/if}
		{#if top}
			<!-- your own top reaction: a soft pill in its color (a plain kind: the primary icon) -->
			{@const tint = top.mine
				? reactionColorStyle(reactionColorKey(top.kind, features?.reaction_colors))
				: undefined}
			<span
				class={cn(
					'inline-flex items-center gap-1 tabular-nums',
					top.mine && 'font-semibold',
					tint && 'reaction-color rounded-full bg-(--reaction)/10 px-1.5 py-0.5'
				)}
				style={tint}
				title={kindLabel(top.kind)}
			>
				<ReactionIcon kind={top.kind} class={cn('size-4', top.mine && 'text-primary')} />
				<span aria-hidden="true">{num(top.count)}</span>
				<span class="sr-only">
					{$_('engage.reaction_label', {
						values: { kind: kindLabel(top.kind), count: top.count }
					})}
				</span>
			</span>
		{/if}
		{#if canFollow}
			<button
				type="button"
				class="relative z-10 ms-auto inline-flex min-h-11 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60 md:min-h-9"
				aria-pressed={following === null ? undefined : following}
				disabled={following === null || want !== null}
				onclick={toggleFollow}
				title={following ? $_('thread.unfollow_hint') : $_('thread.follow_hint')}
			>
				{#if following}
					<BookmarkCheckIcon class="size-4" aria-hidden="true" />{$_('thread.following')}
				{:else}
					<BookmarkIcon class="size-4" aria-hidden="true" />{$_('thread.follow')}
				{/if}
			</button>
		{/if}
	</div>
</li>
