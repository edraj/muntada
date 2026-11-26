<!--
  Members (/members): the forum's members, for signed-in members only (visitors get the sign-in
  prompt, a signed-in account that is not a member the members-only note; nothing here for
  crawlers). Each row: the avatar, the display name (linking to the
  profile) and username, the member tags, when they joined and how many posts they have where
  the reader can read (one count query per page: postCounts). Search by name (typing pauses
  300 ms), sorted newest joined first (default), oldest first or by name, MEMBERS_PAGE at a time
  with "Load more". Not a list page: its own heading, in every layout and at every width.
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import LockIcon from '@lucide/svelte/icons/lock';
	import SearchIcon from '@lucide/svelte/icons/search';
	import UsersIcon from '@lucide/svelte/icons/users';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import LoadMore from '$lib/components/forum/LoadMore.svelte';
	import MemberRank from '$lib/components/forum/MemberRank.svelte';
	import MemberTags from '$lib/components/forum/MemberTags.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber, formatShortDate } from '$lib/format';
	import { primeBadges } from '$lib/forum/badges/public';
	import {
		isMemberSort,
		MEMBER_SORTS,
		MEMBERS_PAGE,
		membersPage,
		type MemberSort
	} from '$lib/forum/members';
	import { cachedPostCount, primePostCounts } from '$lib/forum/postCounts';
	import { qaSchemas } from '$lib/forum/qaCounts';
	import { primeRanks } from '$lib/forum/ranks';
	import { i18n } from '$lib/i18n';
	import { SUB, userUrl } from '$lib/model/paths';
	import { ranksShown } from '$lib/model/ranks';
	import { href, loginUrl } from '$lib/nav';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	const uid = $props.id();
	const member = $derived(session.isMember);
	const scopes = $derived(forum.settings ? session.access.scopes : []);

	const initialSort = untrack(() => page.url.searchParams.get('sort'));
	let sort = $state<MemberSort>(isMemberSort(initialSort) ? initialSort : 'newest');
	let typed = $state(untrack(() => page.url.searchParams.get('q') ?? ''));
	/** The name searched for: what was typed, once typing pauses. */
	let text = $state(untrack(() => typed.trim()));
	let timer: ReturnType<typeof setTimeout> | null = null;
	onDestroy(() => {
		if (timer) clearTimeout(timer);
	});
	function onInput(): void {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = null;
			text = typed.trim();
		}, 300);
	}

	// ── Paging: the first page, then one more per "Load more"; a new search or sort starts over.
	let pageCount = $state(1);
	$effect(() => {
		void sort;
		void text;
		pageCount = 1;
	});
	const pages = $derived.by(() => {
		if (!member) return [];
		const s = sort;
		const q = text;
		return Array.from({ length: pageCount }, (_v, i) =>
			cached(
				`members:${s}:${q}:${i * MEMBERS_PAGE}`,
				[SUB.profiles],
				() => membersPage({ sort: s, text: q, offset: i * MEMBERS_PAGE }),
				{ onInvalidate: i === 0 ? 'refetch' : 'mark' }
			)
		);
	});
	const first = $derived(pages[0]);
	const last = $derived(pages.at(-1));
	const rows = $derived.by(() => {
		const seen: Record<string, true> = {};
		return pages
			.flatMap((p) => p.data?.rows ?? [])
			.filter((r) => !seen[r.user] && (seen[r.user] = true));
	});
	const total = $derived(first?.data?.total ?? 0);
	const loading = $derived(!!first && !first.data && !first.error);
	const loadingMore = $derived(pageCount > 1 && !!last && !last.data && !last.error);
	const remaining = $derived(Math.max(0, total - rows.length));

	// The rows' member tags in one query and their post counts in one per scope, before they mount;
	// while ranks are on, their accepted answers too (one more per scope: primeRanks).
	const users = $derived(rows.map((r) => r.user));
	const rankSchemas = $derived(
		ranksShown(forum.settings?.ranks) ? qaSchemas(forum.settings) : null
	);
	$effect.pre(() => {
		const list = users;
		const sc = scopes;
		const schemas = rankSchemas;
		untrack(() => {
			void primeBadges(list);
			if (!sc.length) return;
			if (schemas) primeRanks(list, sc, schemas, session.user?.shortname ?? null);
			else primePostCounts(list, sc);
		});
	});

	const now = new Date();
	const sortLabel: Record<MemberSort, string> = {
		newest: 'members.sort_newest',
		oldest: 'members.sort_oldest',
		name: 'members.sort_name'
	};
	const selectClass =
		'h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30';
</script>

<div class="flex flex-col gap-4" data-testid="members-page">
	<h1 class="text-xl font-semibold md:text-[22px] md:leading-tight">{$_('members.title')}</h1>

	{#if !session.user}
		<EmptyState
			title={$_('members.signed_out')}
			description={$_('members.signed_out_hint')}
			icon={UsersIcon}
		>
			<Button href={href(loginUrl(page.url.pathname, page.url.search))}>
				{$_('common.sign_in')}
			</Button>
		</EmptyState>
	{:else if !member}
		<!-- signed in, but not a member of this forum: as on the other members-only pages -->
		<EmptyState
			title={$_('listpages.members_only')}
			description={$_('listpages.members_only_hint')}
			icon={LockIcon}
		/>
	{:else}
		<div class="flex flex-col gap-2 sm:flex-row sm:items-end">
			<div class="flex min-w-0 flex-1 flex-col gap-1.5">
				<label for="{uid}-q" class="text-sm font-medium">{$_('members.search_label')}</label>
				<div class="relative">
					<SearchIcon
						class="pointer-events-none absolute inset-s-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
						aria-hidden="true"
					/>
					<input
						id="{uid}-q"
						type="search"
						bind:value={typed}
						oninput={onInput}
						placeholder={$_('members.search_placeholder')}
						autocomplete="off"
						dir="auto"
						class="h-9 w-full rounded-lg border border-input bg-transparent ps-8 pe-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
					/>
				</div>
			</div>
			<div class="flex flex-col gap-1.5">
				<label for="{uid}-sort" class="text-sm font-medium">{$_('members.sort_label')}</label>
				<select id="{uid}-sort" bind:value={sort} class={selectClass}>
					{#each MEMBER_SORTS as s (s)}
						<option value={s}>{$_(sortLabel[s])}</option>
					{/each}
				</select>
			</div>
		</div>

		{#if first?.error && !first.data}
			<EmptyState title={$_('members.load_failed')} description={first.error.message}>
				<Button variant="outline" onclick={() => first?.refresh()}>{$_('common.retry')}</Button>
			</EmptyState>
		{:else if loading}
			<div class="flex flex-col gap-2" aria-busy="true" aria-label={$_('common.loading')}>
				{#each { length: 4 }, i (i)}
					<Skeleton class="h-16 rounded-lg" />
				{/each}
			</div>
		{:else if !rows.length}
			<EmptyState
				title={text ? $_('members.no_match') : $_('members.empty')}
				description={text ? $_('members.no_match_hint') : undefined}
				icon={UsersIcon}
			/>
		{:else}
			<p class="text-sm text-muted-foreground" aria-live="polite">
				{$_('members.count', { values: { count: total, n: formatNumber(total, i18n.locale) } })}
			</p>
			<ul class="m-0 list-none border-t border-border p-0" data-testid="members-list">
				{#each rows as r (r.user)}
					{@const posts = cachedPostCount(r.user)}
					<li
						class="flex items-center gap-3 border-b border-border px-1 py-3"
						data-testid="member-row"
					>
						<a href={href(userUrl(r.user) as `/${string}`)} tabindex="-1" aria-hidden="true">
							<Avatar user={r.user} profile={r.profile} size="lg" />
						</a>
						<div class="flex min-w-0 flex-1 flex-col gap-1">
							<div class="flex min-w-0 flex-wrap items-baseline gap-x-2">
								<a
									href={href(userUrl(r.user) as `/${string}`)}
									class="truncate font-medium text-foreground hover:underline"
								>
									<bdi>{r.profile.displayname || r.user}</bdi>
								</a>
								<span class="truncate text-xs text-muted-foreground" dir="ltr">@{r.user}</span>
								<MemberRank user={r.user} profile={r.profile} />
							</div>
							<MemberTags user={r.user} />
							<div class="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
								{#if r.joined}
									<time datetime={r.joined.toISOString()}>
										{$_('members.joined', {
											values: { date: formatShortDate(r.joined, i18n.locale, now) }
										})}
									</time>
								{/if}
								{#if posts !== undefined}
									<span class="tabular-nums">
										{$_('members.posts', {
											values: { count: posts, n: formatNumber(posts, i18n.locale) }
										})}
									</span>
								{/if}
							</div>
						</div>
					</li>
				{/each}
			</ul>
			{#if remaining > 0 || loadingMore}
				<LoadMore
					onclick={() => {
						if (!loadingMore) pageCount++;
					}}
					loading={loadingMore}
					{remaining}
				/>
			{/if}
		{/if}
	{/if}
</div>
