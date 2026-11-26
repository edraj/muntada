<!--
  Saha's right column on a thread page (spec §6.3; the shell leaves it to the thread view, ruling
  R6): the category's card (its parent's chip on a sub-category, its name, description and thread
  count), "In this thread" (how many
  people have posted, when the last reply came, and up to six of their avatars with "+N", from the
  reply index the page already loads), and "More in <category>" (its three most recent other
  threads with their reply counts and times: one cached entry per category, moreInCategory). The
  view puts it beside the posts from 1100px, below the reply box otherwise.
  Props: cat, thread, index (the reply index; undefined while it loads), class?.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import { formatDateTime, formatNumber, formatRelative, pickText } from '$lib/format';
	import { cachedThreadCounts } from '$lib/forum/categoryCounts';
	import { primeProfiles } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { categoryPath, threadUrl } from '$lib/model/paths';
	import type { Category, IndexedReply, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { onRefocus } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { moreInCategory, pickMore } from './moreIn';
	import { lastReplyAt, threadPeople } from '../people';

	interface Props {
		cat: Category;
		thread: Thread;
		index: readonly IndexedReply[] | undefined;
		class?: string;
	}

	let { cat, thread, index, class: className }: Props = $props();

	const num = (n: number) => formatNumber(n, i18n.locale);
	const name = $derived(pickText(cat.name, i18n.locale) || cat.key);
	const description = $derived(pickText(cat.description, i18n.locale));
	const parent = $derived(
		cat.parent && cat.parent !== cat.key ? (forum.category(cat.parent) ?? null) : null
	);

	// The thread count: the categories table's entry (and Saha's side column's).
	const scopes = $derived(forum.settings ? session.access.scopes : []);
	const counts = $derived(scopes.length ? cachedThreadCounts(scopes) : null);
	const threads = $derived(
		counts?.data ? (counts.data.get(categoryPath(cat.tier, cat.key)) ?? 0) : null
	);

	// "In this thread", from the reply index.
	const people = $derived(index ? threadPeople(index, thread.owner) : null);
	const last = $derived(index ? lastReplyAt(index) : null);
	const others = $derived(people ? people.count - people.recent.length : 0);
	// The avatars' profiles in one query, not one read each (primeProfiles skips those it has).
	$effect.pre(() => {
		const users = people?.recent ?? [];
		untrack(() => void primeProfiles(users));
	});
	onMount(() => onRefocus(() => void primeProfiles(people?.recent ?? [])));

	// "More in <category>": the category's entry (shared by its thread pages), less this thread.
	const moreQ = $derived(moreInCategory(cat));
	const more = $derived(moreQ.data ? pickMore(moreQ.data, thread.shortname) : null);

	const card = 'rounded-xl border border-border bg-card p-4 text-card-foreground';
	const bar = 'block h-4 animate-pulse rounded bg-muted';
</script>

<aside
	class={cn('flex flex-col gap-4', className)}
	aria-label={$_('saha.thread.side')}
	data-testid="saha-thread-side"
>
	<section class={card}>
		{#if parent}
			<!-- the parent the category sits in, linked when the reader may open it -->
			<CategoryChip
				category={parent}
				size="sm"
				link={session.access.canRead(parent)}
				class="mb-1.5 max-md:min-h-11"
			/>
		{/if}
		<h2 class="flex min-w-0 items-center gap-2 text-base font-semibold">
			<span
				class="size-3 shrink-0 rounded-[3px] bg-muted-foreground"
				style:background-color={cat.color || null}
				aria-hidden="true"
			></span>
			<a
				href={href(`/c/${encodeURIComponent(cat.key)}`)}
				class="inline-flex min-h-11 min-w-0 items-center hover:underline md:min-h-0"
			>
				<bdi class="truncate">{name}</bdi>
			</a>
		</h2>
		{#if description}
			<p class="mt-1 text-sm text-muted-foreground" dir="auto">{description}</p>
		{/if}
		<dl class="mt-3 flex flex-col gap-0.5 text-sm tabular-nums">
			<dt class="text-xs text-muted-foreground">{$_('saha.shell.threads')}</dt>
			<dd class="m-0 text-lg font-semibold">
				{#if threads !== null}
					{num(threads)}
				{:else}
					<span class="block h-5 w-8 animate-pulse rounded bg-muted" aria-hidden="true"></span>
				{/if}
			</dd>
		</dl>
	</section>

	<section class={card} data-testid="saha-in-thread">
		<h2 class="mb-2 text-sm font-semibold">{$_('saha.thread.in_thread')}</h2>
		{#if people}
			<p class="text-sm">
				{$_('saha.thread.people', { values: { count: people.count, n: num(people.count) } })}
			</p>
			<p class="mt-0.5 text-sm text-muted-foreground">
				{#if last}
					<span title={formatDateTime(last, i18n.locale)}>
						{$_('saha.thread.last_reply', {
							values: { when: formatRelative(last, i18n.locale) }
						})}
					</span>
				{:else}
					{$_('front.no_replies')}
				{/if}
			</p>
			<div class="mt-3 flex items-center gap-2">
				<ul class="m-0 flex list-none items-center p-0" aria-label={$_('saha.thread.posters')}>
					{#each people.recent as user (user)}
						<li class="-ms-2 rounded-full ring-2 ring-card first:ms-0">
							<Avatar {user} />
						</li>
					{/each}
				</ul>
				{#if others > 0}
					<span class="text-sm font-semibold text-muted-foreground tabular-nums">
						<span aria-hidden="true">+{num(others)}</span>
						<span class="sr-only">
							{$_('saha.thread.more_people', { values: { count: others, n: num(others) } })}
						</span>
					</span>
				{/if}
			</div>
		{:else}
			<div class="flex flex-col gap-2" aria-hidden="true">
				<span class={cn(bar, 'w-32')}></span>
				<span class={cn(bar, 'w-24')}></span>
				<span class="block h-8 w-28 animate-pulse rounded-full bg-muted"></span>
			</div>
		{/if}
	</section>

	{#if !(moreQ.error && !moreQ.data)}
		<!-- a failed read leaves the card out: nothing here is needed to read the thread -->
		<section class={card} data-testid="saha-more-in">
			<h2 class="mb-2 text-sm font-semibold">
				{$_('saha.thread.more_in', { values: { name } })}
			</h2>
			{#if more}
				{#if more.length}
					<ul class="m-0 -mx-2 flex list-none flex-col p-0">
						{#each more as { thread: o, replies } (o.shortname)}
							<li>
								<a
									href={href(threadUrl(o) as `/${string}`)}
									class="flex min-h-11 flex-col justify-center gap-0.5 rounded-md px-2 py-1.5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
								>
									<span class="line-clamp-2 text-sm font-medium break-words" dir="auto">
										{o.body.title}
									</span>
									<span class="text-xs text-muted-foreground tabular-nums">
										{$_('front.replies_count', { values: { count: replies, n: num(replies) } })}
										·
										<time
											datetime={o.createdAt.toISOString()}
											title={formatDateTime(o.createdAt, i18n.locale)}
										>
											{formatRelative(o.createdAt, i18n.locale)}
										</time>
									</span>
								</a>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-sm text-muted-foreground">{$_('saha.thread.none_more')}</p>
				{/if}
			{:else}
				<div class="flex flex-col gap-3" aria-hidden="true">
					{#each { length: 3 }, i (i)}
						<span class={cn(bar, 'w-full')}></span>
					{/each}
				</div>
			{/if}
		</section>
	{/if}
</aside>
