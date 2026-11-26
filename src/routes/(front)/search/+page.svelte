<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import SearchIcon from '@lucide/svelte/icons/search';
	import SearchXIcon from '@lucide/svelte/icons/search-x';
	import XIcon from '@lucide/svelte/icons/x';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import HitSnippet from '$lib/components/forum/HitSnippet.svelte';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import SearchAlertButton from '$lib/components/forum/SearchAlertButton.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import type { TableItem } from '$lib/components/lists/rowView';
	import ThreadTable from '$lib/components/lists/ThreadTable.svelte';
	import { formatRelative, pickText } from '$lib/format';
	import {
		cleanSearchText,
		hitUrl,
		SEARCH_PAGE,
		searchPosts,
		type SearchHit
	} from '$lib/forum/search';
	import { qaSchemas } from '$lib/forum/qaCounts';
	import {
		cleanAuthor,
		hasFilters,
		parseSearchFilters,
		type SearchFilters
	} from '$lib/forum/searchFilters';
	import { groupHits, resolveHits } from '$lib/forum/searchResults';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { listParts } from '$lib/layouts/listParts';
	import { i18n } from '$lib/i18n';
	import { categoryPath } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import FilterFields from './_components/FilterFields.svelte';

	// The URL is the source of truth: ?q=&category=&type=&author=&date=&tag=&status=
	const q = $derived(page.url.searchParams.get('q') ?? '');
	const categoryKey = $derived(page.url.searchParams.get('category') ?? '');
	const postType = $derived(page.url.searchParams.get('type') ?? '');

	let text = $state('');
	let categoryInput = $state('');
	let typeInput = $state('');
	let authorInput = $state('');
	let dateInput = $state('');
	let tagInput = $state('');
	let statusInput = $state('');
	$effect(() => {
		text = q;
		categoryInput = categoryKey;
		typeInput = postType;
		authorInput = urlFilters.author ?? '';
		dateInput = urlFilters.date ?? '';
		tagInput = urlFilters.tag ?? '';
		statusInput = urlFilters.status ?? '';
	});

	const urlFilters = $derived(parseSearchFilters(page.url.searchParams));

	const parts = $derived(listParts(pageLayout.forum));
	const scopes = $derived(forum.settings ? session.access.scopes : []);
	const categories = $derived(forum.visibleCategories());
	const postTypes = $derived(forum.settings?.post_types ?? []);
	const category = $derived(
		categoryKey ? categories.find((c) => c.key === categoryKey) : undefined
	);
	/**
	 * Narrowed to the category's folder when one is picked (one only the readable categories offer;
	 * an unreadable or unknown one finds nothing), else the person's scopes.
	 */
	const searchScopes = $derived<string[]>(
		categoryKey
			? category && session.access.canRead(category)
				? [categoryPath(category.tier, category.key)]
				: []
			: scopes
	);
	const qa = $derived(qaSchemas(forum.settings));
	/** Solved applies to Q&A threads: a Q&A type exists and the picked type, if any, is one. */
	const statusAllowed = (typeKey: string) =>
		qa.length > 0 && (!typeKey || !!postTypes.find((pt) => pt.key === typeKey)?.qa);
	/** The filters the search runs with: the URL's, less a status that cannot apply. */
	const filters = $derived.by<SearchFilters>(() => {
		const { status, ...rest } = urlFilters;
		return status && statusAllowed(postType) ? { ...rest, status } : rest;
	});
	const active = $derived(
		(cleanSearchText(q) !== '' || hasFilters(filters)) && searchScopes.length > 0
	);
	const me = $derived(session.user?.shortname ?? null);
	const queryKey = $derived(
		JSON.stringify([q, categoryKey, postType, filters, searchScopes.join(','), me])
	);
	/** One entry per filter in the URL: its name, how it reads on a chip, and the param to drop. */
	const chips = $derived.by(() => {
		const f = urlFilters;
		const out: { param: string; label: string }[] = [];
		if (f.author) out.push({ param: 'author', label: `${$_('front.filter_author')}: ${f.author}` });
		if (f.date)
			out.push({
				param: 'date',
				label: `${$_('front.filter_date')}: ${$_(`front.date_${f.date}`)}`
			});
		if (f.tag) out.push({ param: 'tag', label: `${$_('front.filter_tag')}: ${f.tag}` });
		if (f.status)
			out.push({
				param: 'status',
				label: `${$_('front.filter_status')}: ${$_(`front.status_${f.status}`)}`
			});
		return out;
	});

	let paging = $state<{ key: string; count: number }>({ key: '', count: 1 });
	const count = $derived(paging.key === queryKey ? paging.count : 1);
	const pages = $derived.by(() => {
		if (!active) return [];
		const text = q;
		const opts = {
			scopes: searchScopes,
			postType: postType || undefined,
			filters: filters,
			qaSchemas: qa
		};
		const tags = [...searchScopes];
		const user = me;
		return Array.from({ length: count }, (_, i) =>
			cached(`search:${queryKey}:${i}`, tags, () =>
				searchPosts(text, { ...opts, offset: i * SEARCH_PAGE, limit: SEARCH_PAGE }).then((found) =>
					resolveHits(found, user, (c) => forum.category(c), { joined: i === 0 })
				)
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
	const hasHits = $derived(groups.length > 0);
	const first = $derived(pages[0]);
	const last = $derived(pages.at(-1));
	const hasMore = $derived(!!last?.data && last.data.hits.length >= SEARCH_PAGE);

	function submit(e: SubmitEvent) {
		e.preventDefault();
		const params: [string, string][] = [
			['q', text.trim()],
			['category', categoryInput],
			['type', typeInput],
			['author', cleanAuthor(authorInput)],
			['date', dateInput],
			['tag', tagInput.trim()],
			['status', statusAllowed(typeInput) ? statusInput : '']
		];
		const qs = params
			.filter(([, v]) => v !== '')
			.map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
			.join('&');
		void goto(href(qs ? `/search?${qs}` : '/search'), { keepFocus: true });
	}

	/** Drops one filter (or, with no name, every filter) from the URL and keeps the rest. */
	function dropFilter(param?: string) {
		const next = new URL(page.url).searchParams;
		for (const k of param ? [param] : ['author', 'date', 'tag', 'status']) next.delete(k);
		const qs = next.toString();
		void goto(href(qs ? `/search?${qs}` : '/search'), { keepFocus: true });
	}

	const hitHref = (h: SearchHit) => href(hitUrl(h) as `/${string}`);
	const selectClass =
		'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm dark:bg-input/30';
</script>

<div class="flex flex-col gap-4">
	<h1 class="text-xl font-semibold">{$_('front.search_title')}</h1>

	<form
		role="search"
		class="grid gap-3 rounded-[10px] border border-border bg-card p-4 md:grid-cols-[minmax(0,1fr)_12rem_10rem_auto] md:items-end"
		onsubmit={submit}
	>
		<div class="flex flex-col gap-1.5">
			<Label for="search-q">{$_('front.search_label')}</Label>
			<div class="relative">
				<SearchIcon
					class="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
					aria-hidden="true"
				/>
				<Input
					id="search-q"
					type="search"
					bind:value={text}
					placeholder={$_('front.search_placeholder')}
					class="ps-8"
					dir="auto"
				/>
			</div>
		</div>
		<div class="flex flex-col gap-1.5">
			<Label for="search-category">{$_('front.filter_category')}</Label>
			<select id="search-category" bind:value={categoryInput} class={selectClass}>
				<option value="">{$_('front.all_categories')}</option>
				{#each categories as c (c.key)}
					<option value={c.key}>
						{c.parent ? '— ' : ''}{pickText(c.name, i18n.locale) || c.key}
					</option>
				{/each}
			</select>
		</div>
		<div class="flex flex-col gap-1.5">
			<Label for="search-type">{$_('front.filter_type')}</Label>
			<select id="search-type" bind:value={typeInput} class={selectClass}>
				<option value="">{$_('front.all_types')}</option>
				{#each postTypes as pt (pt.key)}
					<option value={pt.key}>{pickText(pt.label, i18n.locale) || pt.key}</option>
				{/each}
			</select>
		</div>
		<div class="flex flex-col gap-3 md:col-span-full md:row-start-2">
			<FilterFields
				bind:author={authorInput}
				bind:date={dateInput}
				bind:tag={tagInput}
				bind:status={statusInput}
				showStatus={qa.length > 0}
				statusDisabled={!statusAllowed(typeInput)}
				count={chips.length}
			/>
		</div>
		<!-- last on phones, under the folded filters; beside the post type from 768px up -->
		<Button type="submit" class="md:col-start-4 md:row-start-1">
			<SearchIcon aria-hidden="true" />
			{$_('front.search_submit')}
		</Button>
	</form>

	{#if chips.length}
		<ul class="m-0 flex list-none flex-wrap items-center gap-2 p-0">
			{#each chips as c (c.param)}
				<li
					class="flex items-center gap-1 rounded-full border border-border bg-card py-0.5 ps-3 pe-1 text-sm"
				>
					<bdi>{c.label}</bdi>
					<button
						type="button"
						class="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
						aria-label={$_('front.filter_clear_one', { values: { name: c.label } })}
						onclick={() => dropFilter(c.param)}
					>
						<XIcon class="size-3.5" aria-hidden="true" />
					</button>
				</li>
			{/each}
			<li>
				<Button type="button" variant="ghost" size="sm" onclick={() => dropFilter()}>
					{$_('front.filters_clear')}
				</Button>
			</li>
		</ul>
	{/if}

	{#if active && !urlFilters.author && !postType && !filters.status}
		<!-- an alert keeps the words, the category and the tag (a date window means nothing for
		     threads yet to come); a search narrowed otherwise offers none -->
		<SearchAlertButton query={q} category={category ? categoryKey : ''} tag={filters.tag ?? ''} />
	{/if}

	{#if !active}
		<EmptyState
			title={$_('front.search_prompt')}
			description={$_('front.search_prompt_hint')}
			icon={SearchIcon}
		/>
	{:else if first?.error && !first.data}
		<EmptyState title={$_('front.load_failed')} description={first.error.message}>
			<Button variant="outline" onclick={() => first?.refresh()}>{$_('common.retry')}</Button>
		</EmptyState>
	{:else if hasHits}
		<div aria-live="polite">
			{#if parts}
				<parts.ThreadTable items={tableItems} {ctx}>
					{#snippet below(item)}
						{@const g = groups.find((x) => x.item === item)}
						{#if g && g.hit.kind === 'thread'}
							<HitSnippet text={g.hit.snippet} />
						{/if}
						{#if g && g.replies.length}
							<ul class="m-0 mt-1 list-none p-0" aria-label={$_('pages.reply_hits')}>
								{#each g.replies as r, j (j)}
									<li class="flex flex-col gap-0.5 border-s-2 border-border py-1 ps-3 text-sm">
										<a href={hitHref(r)} class="text-foreground hover:underline"
											><bdi>{r.snippet}</bdi></a
										>
										<span class="flex gap-3 text-xs text-muted-foreground">
											<UserLink user={r.owner} class="text-xs font-normal text-muted-foreground" />
											<time class="tabular-nums" datetime={r.createdAt.toISOString()}>
												{formatRelative(r.createdAt, i18n.locale)}
											</time>
										</span>
									</li>
								{/each}
							</ul>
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
	{:else if first?.loading}
		{#if parts}
			<parts.ThreadTable items={[]} {ctx} loading />
		{:else}
			<ThreadTable items={[]} {ctx} loading />
		{/if}
	{:else}
		<EmptyState
			title={$_('front.no_results')}
			description={$_('front.no_results_hint')}
			icon={SearchXIcon}
		/>
	{/if}
</div>
