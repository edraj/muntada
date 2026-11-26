<!--
  Saved (quick wins §1): the posts the member bookmarked, threads and replies, newest saved first,
  SAVED_PAGE at a time with "Load more". A saved thread shows its title; a saved reply its
  thread's title, who wrote it and a short excerpt, and links to the reply. A post that is gone,
  deleted or no longer readable shows as "No longer available"; every row can be unsaved here.
  Visitors are sent to sign in, as on Following. The heading is the layout's (listParts).
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import BookmarkIcon from '@lucide/svelte/icons/bookmark';
	import LockIcon from '@lucide/svelte/icons/lock';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatRelative } from '$lib/format';
	import { primeProfiles } from '$lib/forum/profiles';
	import { SAVED_PAGE, savedPage, unsave, type SavedItem } from '$lib/forum/saved';
	import { i18n } from '$lib/i18n';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { listParts } from '$lib/layouts/listParts';
	import { excerpt } from '$lib/markdown';
	import { savedPath, threadUrl } from '$lib/model/paths';
	import { href, loginUrl } from '$lib/nav';
	import { cached, onRefocus } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	const parts = $derived(listParts(pageLayout.forum));
	/** What the saved posts are looked for in: the readable tiers, plus the categories roles read. */
	const scopes = $derived(forum.settings ? session.access.scopes : []);
	const scopeKey = $derived(scopes.join(','));
	const member = $derived(session.isMember ? (session.user?.shortname ?? null) : null);

	// Visitors have no Saved list: sign in first, then come back here.
	$effect(() => {
		if (!session.user) {
			void goto(href(loginUrl(page.url.pathname, page.url.search)), { replaceState: true });
		}
	});

	// ── Paging: the first page, then one more per "Load more". An unsave or a write in a scope
	// refetches every page shown (offsets move up when a row leaves).
	let pageCount = $state(1);
	const pages = $derived.by(() => {
		const user = member;
		const sc = scopes;
		if (!user || !sc.length) return [];
		return Array.from({ length: pageCount }, (_v, i) =>
			cached(`saved:${user}:${scopeKey}:${i * SAVED_PAGE}`, [savedPath(user), ...sc], () =>
				savedPage(user, sc, i * SAVED_PAGE)
			)
		);
	});
	const first = $derived(pages[0]);
	const last = $derived(pages.at(-1));

	/** Rows unsaved here: they leave at once, before the refetch. */
	let gone = $state<Record<string, true>>({});
	let busy = $state<Record<string, true>>({});

	const items = $derived.by(() => {
		const seen: Record<string, true> = {};
		const out: SavedItem[] = [];
		for (const p of pages) {
			for (const x of p.data?.items ?? []) {
				if (seen[x.record.key] || gone[x.record.key]) continue;
				seen[x.record.key] = true;
				out.push(x);
			}
		}
		return out;
	});
	const next = $derived(last?.data?.next ?? null);
	const loading = $derived(!first?.data && !first?.error);
	/** "Load more" under the rows: a next page, or the one asked for on its way. */
	const showMore = $derived(next !== null || (pageCount > 1 && !last?.data));

	// The reply authors' profiles in one query, before the rows mount, and on refocus.
	const authors = $derived(
		items.flatMap((x) => (x.post?.kind === 'reply' ? [x.post.reply.owner] : []))
	);
	$effect.pre(() => {
		const users = authors;
		untrack(() => void primeProfiles(users));
	});
	onMount(() => onRefocus(() => void primeProfiles(authors)));

	function loadMore() {
		if (next !== null && !last?.loading) pageCount++;
	}

	async function doUnsave(key: string) {
		const user = member;
		if (!user || busy[key]) return;
		busy = { ...busy, [key]: true };
		try {
			await unsave(user, key);
			gone = { ...gone, [key]: true };
			toast.success($_('post.bookmark_removed'));
		} catch (e) {
			toast.error($_('post.bookmark_failed'), {
				description: e instanceof Error ? e.message : undefined
			});
		} finally {
			const rest = { ...busy };
			delete rest[key];
			busy = rest;
		}
	}

	const link = (p: string) => href(p as `/${string}`);
	function postUrl(x: SavedItem): string | null {
		const p = x.post;
		if (!p) return null;
		if (p.kind === 'thread') return threadUrl(p.thread);
		return (
			threadUrl({ category: p.category, shortname: p.reply.thread.shortname }) +
			`#${encodeURIComponent(p.reply.shortname)}`
		);
	}
	const title = (x: SavedItem) =>
		x.post?.kind === 'thread'
			? x.post.thread.body.title
			: x.post?.kind === 'reply'
				? x.post.title
				: '';
	const categoryOf = (x: SavedItem) =>
		x.post?.kind === 'thread'
			? x.post.thread.category
			: x.post?.kind === 'reply'
				? x.post.category
				: '';
</script>

<div class="flex flex-col gap-4">
	{#if parts}
		<parts.ListHeading title={$_('shell.list_saved')} category={null} newHref={null} />
	{/if}

	{#if session.user && !member}
		<EmptyState
			title={$_('listpages.members_only')}
			description={$_('listpages.members_only_hint')}
			icon={LockIcon}
		/>
	{:else if first?.error && !first.data}
		<EmptyState title={$_('listpages.load_failed')} description={first.error.message}>
			<Button variant="outline" onclick={() => first?.refresh()}>{$_('common.retry')}</Button>
		</EmptyState>
	{:else if !member || loading}
		<div class="flex flex-col gap-2" aria-busy="true" aria-label={$_('common.loading')}>
			{#each { length: 3 }, i (i)}
				<Skeleton class="h-16 rounded-lg" />
			{/each}
		</div>
	{:else if !items.length}
		<EmptyState
			title={$_('listpages.empty_saved')}
			description={$_('listpages.empty_saved_hint')}
			icon={BookmarkIcon}
		/>
	{:else}
		<ul class="m-0 list-none border-t border-border p-0" data-testid="saved-list">
			{#each items as x (x.record.key)}
				{@const url = postUrl(x)}
				{@const category = categoryOf(x)}
				<li class="flex items-start gap-3 border-b border-border px-1 py-3" data-testid="saved-row">
					<div class="flex min-w-0 flex-1 flex-col gap-1">
						{#if url}
							<a href={link(url)} class="font-medium text-foreground hover:underline"
								><bdi>{title(x) || $_('front.untitled_thread')}</bdi></a
							>
						{:else}
							<p class="font-medium text-muted-foreground">{$_('listpages.saved_unavailable')}</p>
							<p class="text-sm text-muted-foreground">{$_('listpages.saved_unavailable_hint')}</p>
						{/if}
						{#if x.post?.kind === 'reply'}
							{@const r = x.post.reply}
							<p class="text-sm text-muted-foreground">
								{$_('listpages.saved_reply_by')}
								<UserLink user={r.owner} class="font-medium text-foreground" />
							</p>
							<p class="line-clamp-2 text-sm break-words text-muted-foreground" dir="auto">
								{excerpt(r.body.body, 160)}
							</p>
						{/if}
						<div class="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
							{#if category}
								<CategoryChip category={forum.category(category) ?? category} size="sm" />
							{/if}
							<time class="tabular-nums" datetime={x.record.savedAt.toISOString()}>
								{$_('listpages.saved_at', {
									values: { when: formatRelative(x.record.savedAt, i18n.locale) }
								})}
							</time>
						</div>
					</div>
					<Button
						variant="ghost"
						size="sm"
						class="shrink-0 text-muted-foreground hover:text-foreground"
						disabled={!!busy[x.record.key]}
						onclick={() => doUnsave(x.record.key)}
					>
						{$_('listpages.saved_unsave')}
						<span class="sr-only"
							>, <bdi>{url ? title(x) : $_('listpages.saved_unavailable')}</bdi></span
						>
					</Button>
				</li>
			{/each}
		</ul>
		{#if showMore}
			<LoadMore onclick={loadMore} loading={!!last?.loading} remaining={last?.data?.remaining} />
		{/if}
	{/if}
</div>
