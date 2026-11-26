<!--
  What you missed (round 3): a member's digest of what is new since their last visit (kept in this
  browser: forum/visits.ts), at most 30 days back. Two ranked sections of at most ten threads:
  New in what you follow (the categories and tags they follow; left out on a forum without
  category and tag follows) and Popular since your visit (anywhere they read), ranked by replies
  and reactions (forum/missed.ts). A digest, not an Unread list: no marks, no counts, nothing to
  mark as read. Opening it hides the home banner for the rest of the visit. A first visit has
  nothing to show yet. Visitors are sent to sign in, as on Saved. The heading is the layout's
  (listParts).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import HistoryIcon from '@lucide/svelte/icons/history';
	import LockIcon from '@lucide/svelte/icons/lock';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import MissedSection from '$lib/components/forum/missed/MissedSection.svelte';
	import { MissedSource } from '$lib/components/forum/missed/source.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber, formatRelative } from '$lib/format';
	import { cachedMissedDigest } from '$lib/forum/missed';
	import { primeProfiles } from '$lib/forum/profiles';
	import { WINDOW_MAX_MS, windowCapped } from '$lib/forum/visits';
	import { i18n } from '$lib/i18n';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { listParts } from '$lib/layouts/listParts';
	import { href, loginUrl } from '$lib/nav';
	import { session } from '$lib/state/session.svelte';
	import { visits } from '$lib/state/visits.svelte';

	const parts = $derived(listParts(pageLayout.forum));
	const member = $derived(session.isMember ? (session.user?.shortname ?? null) : null);
	const visit = $derived(visits.current);

	// Visitors have no visits: sign in first, then come back here.
	$effect(() => {
		if (!session.user) {
			void goto(href(loginUrl(page.url.pathname, page.url.search)), { replaceState: true });
		}
	});

	const source = new MissedSource(() => true);
	const digestQ = $derived.by(() => {
		const i = source.input;
		return i ? cachedMissedDigest(i) : null;
	});
	const digest = $derived(digestQ?.data);

	// Seen: the home banner stays away for the rest of this visit.
	$effect(() => {
		if (visit && visit.lastVisit !== null && !visit.dismissed) untrack(() => visits.dismiss());
	});

	// The authors' names and avatars in one query, before the rows mount.
	const authors = $derived(
		digest
			? [...(digest.followed ?? []), ...digest.popular].map((x) => x.thread.owner)
			: ([] as string[])
	);
	$effect.pre(() => {
		const users = authors;
		untrack(() => void primeProfiles(users));
	});

	const days = $derived(formatNumber(Math.round(WINDOW_MAX_MS / 86_400_000), i18n.locale));
</script>

<div class="flex flex-col gap-6" data-testid="missed-page">
	{#if parts}
		<parts.ListHeading title={$_('missed.title')} category={null} newHref={null} />
	{/if}

	{#if session.user && !member}
		<EmptyState
			title={$_('listpages.members_only')}
			description={$_('listpages.members_only_hint')}
			icon={LockIcon}
		/>
	{:else if !member || !visit}
		<div class="flex flex-col gap-2" aria-busy="true" aria-label={$_('common.loading')}>
			{#each { length: 3 }, i (i)}
				<Skeleton class="h-16 rounded-lg" />
			{/each}
		</div>
	{:else if visit.lastVisit === null}
		<EmptyState
			title={$_('missed.first_title')}
			description={$_('missed.first_hint')}
			icon={HistoryIcon}
		/>
	{:else}
		<p class="m-0 text-sm text-muted-foreground" data-testid="missed-since">
			{#if windowCapped(visit)}
				{$_('missed.capped', { values: { days } })}
			{:else}
				{$_('missed.last_visit', {
					values: { when: formatRelative(new Date(visit.lastVisit), i18n.locale) }
				})}
			{/if}
		</p>
		{#if digestQ?.error && !digest}
			<EmptyState title={$_('missed.load_failed')} description={digestQ.error.message}>
				<Button variant="outline" onclick={() => digestQ?.refresh()}>{$_('common.retry')}</Button>
			</EmptyState>
		{:else if !digest}
			<div class="flex flex-col gap-2" aria-busy="true" aria-label={$_('common.loading')}>
				{#each { length: 4 }, i (i)}
					<Skeleton class="h-14 rounded-lg" />
				{/each}
			</div>
		{:else}
			{#if digest.followed !== null}
				<MissedSection
					id="missed-followed"
					title={$_('missed.followed_title')}
					items={digest.followed}
					empty={source.topics?.length ? $_('missed.followed_empty') : $_('missed.followed_none')}
				/>
			{/if}
			<MissedSection
				id="missed-popular"
				title={$_('missed.popular_title')}
				items={digest.popular}
				empty={$_('missed.popular_empty')}
			/>
		{/if}
	{/if}
</div>
