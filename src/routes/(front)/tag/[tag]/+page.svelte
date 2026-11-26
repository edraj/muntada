<!--
  A tag's page: the threads that carry it, newest first, from the same search the search page runs
  with a tag filter (so the member's mutes apply, and a muted thread never shows: a signed-in
  member's page waits for their mute list). Members follow the tag here (round 2: its new threads
  join their Following list). A tag the tag rule does not allow (an old one like `c++`) has no
  page: it shows the empty state and asks dmart nothing. Not in the navigation.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import SearchIcon from '@lucide/svelte/icons/search';
	import TagIcon from '@lucide/svelte/icons/tag';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import FollowTopicButton from '$lib/components/forum/FollowTopicButton.svelte';
	import HitSnippet from '$lib/components/forum/HitSnippet.svelte';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import { Button } from '$lib/components/ui/button';
	import type { TableItem } from '$lib/components/lists/rowView';
	import ThreadTable from '$lib/components/lists/ThreadTable.svelte';
	import { listMutes, listMutesKey, type ListMutes } from '$lib/forum/mutes';
	import { SEARCH_PAGE, searchPosts } from '$lib/forum/search';
	import { groupHits, resolveHits } from '$lib/forum/searchResults';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { listParts } from '$lib/layouts/listParts';
	import { isSafeTag } from '$lib/model/tags';
	import { canonicalOrigin } from '$lib/model/seo';
	import { href } from '$lib/nav';
	import { absoluteUrl, tagPagePath, threadPath } from '$lib/seo/head';
	import { useSeo } from '$lib/seo/page.svelte';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';

	const tag = $derived(page.params.tag ?? '');
	const safe = $derived(isSafeTag(tag));
	const parts = $derived(listParts(pageLayout.forum));
	const scopes = $derived(forum.settings ? session.access.scopes : []);
	const member = $derived(session.isMember ? (session.user?.shortname ?? null) : null);
	/**
	 * What the page leaves out for the member, as a forum-wide list does (ListPage): ignored
	 * members' threads and muted categories. Null while a signed-in member's mutes are read.
	 */
	const muted = $derived.by((): ListMutes | null => {
		const m = mutes.list;
		if (!m) return null;
		return listMutes(m, (k) => forum.category(k), { me: member });
	});
	const me = $derived(session.user?.shortname ?? null);
	const active = $derived(safe && scopes.length > 0 && muted !== null);
	const queryKey = $derived(
		JSON.stringify([tag, scopes.join(','), me, muted ? listMutesKey(muted) : ''])
	);

	let paging = $state<{ key: string; count: number }>({ key: '', count: 1 });
	const count = $derived(paging.key === queryKey ? paging.count : 1);
	const pages = $derived.by(() => {
		if (!active) return [];
		const t = tag;
		const m = muted ?? undefined;
		const user = me;
		const tags = [...scopes];
		return Array.from({ length: count }, (_, i) =>
			cached(`tag:${queryKey}:${i}`, tags, () =>
				searchPosts('', {
					scopes,
					filters: { tag: t },
					mutes: m,
					offset: i * SEARCH_PAGE,
					limit: SEARCH_PAGE
				}).then((found) => resolveHits(found, user, (c) => forum.category(c), { joined: i === 0 }))
			)
		);
	});
	const groups = $derived.by(() => {
		const items: Record<string, TableItem> = {};
		for (const p of pages) Object.assign(items, p.data?.items);
		return groupHits(
			pages.flatMap((p) => p.data?.hits ?? []),
			items
		);
	});
	const tableItems = $derived(groups.map((g) => g.item));
	const joined = $derived(pages.find((p) => p.data)?.data?.joined ?? null);
	const ctx = $derived({ now: new Date(), joinedAt: joined });
	const first = $derived(pages[0]);
	const last = $derived(pages.at(-1));
	const hasMore = $derived(!!last?.data && last.data.hits.length >= SEARCH_PAGE);

	// The tab shows the tag ($lib/seo's head, from the route), plus ItemList & threshold check.
	const heading = $derived($_('pages.tag_title', { values: { tag } }));
	useSeo(() => {
		if (!safe) return null;
		const origin = canonicalOrigin(
			forum.settings?.seo,
			typeof location !== 'undefined' ? location.origin : ''
		);
		return {
			kind: 'tag',
			path: tagPagePath(tag),
			total: first?.data ? tableItems.length + (hasMore ? 1 : 0) : null,
			items: tableItems.map((x) => ({
				name: x.thread.body.title,
				url: absoluteUrl(origin, threadPath(x.thread.category, x.thread.shortname))
			}))
		};
	});
</script>

<div class="flex flex-col gap-4">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h1 class="text-xl font-semibold" dir="auto">{heading}</h1>
		{#if safe}
			<div class="flex flex-wrap items-center gap-2">
				<FollowTopicButton kind="tag" target={tag} name={tag} size="sm" />
				<Button variant="outline" size="sm" href={href(`/search?tag=${encodeURIComponent(tag)}`)}>
					<SearchIcon aria-hidden="true" />
					{$_('pages.tag_search_in')}
				</Button>
			</div>
		{/if}
	</div>

	{#if !safe}
		<EmptyState
			title={$_('pages.tag_empty')}
			description={$_('pages.tag_empty_hint')}
			icon={TagIcon}
		/>
	{:else if first?.error && !first.data}
		<EmptyState title={$_('front.load_failed')} description={first.error.message}>
			<Button variant="outline" onclick={() => first?.refresh()}>{$_('common.retry')}</Button>
		</EmptyState>
	{:else if groups.length > 0}
		<div aria-live="polite">
			{#if parts}
				<parts.ThreadTable items={tableItems} {ctx}>
					{#snippet below(item)}
						{@const g = groups.find((x) => x.item === item)}
						{#if g}
							<HitSnippet text={g.hit.snippet} />
						{/if}
					{/snippet}
				</parts.ThreadTable>
			{:else}
				<ThreadTable items={[]} {ctx} loading />
			{/if}
		</div>
		{#if hasMore}
			<LoadMore
				onclick={() => (paging = { key: queryKey, count: count + 1 })}
				loading={!!last?.loading}
			/>
		{/if}
	{:else if !active || first?.loading || !first?.data}
		{#if parts}
			<parts.ThreadTable items={[]} {ctx} loading />
		{:else}
			<ThreadTable items={[]} {ctx} loading />
		{/if}
	{:else}
		<EmptyState
			title={$_('pages.tag_empty')}
			description={$_('pages.tag_empty_hint')}
			icon={TagIcon}
		/>
	{/if}
</div>
