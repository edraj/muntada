<!--
  Top contributors: this month's most active members ranked by posts (UTC calendar month), as one
  wrapping row of numbered entries with avatars (it sits above the home page's list). A one-line
  placeholder while loading, so the list under it doesn't jump; nothing when the query failed (it
  rejects as a whole, so a partial sum never mis-ranks). A deleted account (its profile marked
  deleted) is left out and the next one moves up. No props.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { formatNumber } from '$lib/format';
	import { monthStart, fetchTopContributors, TOP_SHOWN } from '$lib/forum/topContributors';
	import { getProfile, primeProfiles } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { cached } from '$lib/state/cache.svelte';
	import { session } from '$lib/state/session.svelte';
	import CommunityBlock from './CommunityBlock.svelte';
	import UserLink from '../UserLink.svelte';

	const MAX_AGE_MS = 5 * 60_000;
	/** Ranked past TOP_SHOWN, so deleted accounts left out still leave a full list. */
	const SPARE = 5;

	/** The month's top TOP_SHOWN, deleted accounts left out (their profiles, read at once, say so). */
	async function topLiving(sc: readonly string[], start: Date) {
		const rows = await fetchTopContributors(sc, start, TOP_SHOWN + SPARE);
		await primeProfiles(rows.map((r) => r.user));
		const gone = await Promise.all(
			rows.map((r) =>
				getProfile(r.user).then(
					(p) => p?.deleted === true,
					() => false
				)
			)
		);
		return rows.filter((_, i) => !gone[i]).slice(0, TOP_SHOWN);
	}

	// The month shown: its label, its cache key and its query all come from this one value, so
	// they agree across the 1st; the refresh tick moves it on when the month turns.
	let since = $state(monthStart(new Date()));
	const scopes = $derived(session.access.scopes);
	const topQ = $derived.by(() => {
		const start = since;
		const sc = scopes;
		const key = `top:${start.toISOString().slice(0, 7)}:${sc.join('|')}`;
		return cached(key, [], () => topLiving(sc, start), { maxAgeMs: MAX_AGE_MS });
	});
	// topLiving read every row's avatar and name in one batch (primeProfiles)
	const rows = $derived(topQ.data);
	// Re-read every few minutes while the tab is visible, as who's online does; a new month is a
	// new key, which reads by itself.
	onMount(() => {
		const id = setInterval(() => {
			if (document.visibilityState !== 'visible') return;
			const start = monthStart(new Date());
			if (start.getTime() !== since.getTime()) since = start;
			else void topQ.refresh();
		}, MAX_AGE_MS);
		return () => clearInterval(id);
	});
	const month = $derived(
		new Intl.DateTimeFormat(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
			month: 'long',
			timeZone: 'UTC'
		}).format(since)
	);
	const num = (n: number) => formatNumber(n, i18n.locale);
</script>

<!-- failed: `rows` is undefined and nothing renders (no toast, no error text) -->
{#if rows}
	<CommunityBlock title={$_('front.top_title', { values: { month } })}>
		{#if rows.length === 0}
			<p class="text-sm text-muted-foreground">{$_('front.top_none')}</p>
		{:else}
			<ol class="m-0 flex list-none flex-wrap gap-x-6 gap-y-2 p-0">
				{#each rows as r, i (r.user)}
					<li class="flex min-w-0 items-center gap-2 text-sm">
						<span class="shrink-0 text-xs text-muted-foreground tabular-nums">
							{num(i + 1)}
						</span>
						<UserLink user={r.user} avatar class="min-w-0" />
						<span class="shrink-0 text-xs text-muted-foreground tabular-nums">
							{$_('front.top_posts', { values: { count: r.posts, n: num(r.posts) } })}
						</span>
					</li>
				{/each}
			</ol>
		{/if}
	</CommunityBlock>
{:else if topQ.loading}
	<div class="flex flex-col gap-2" aria-hidden="true">
		<span class="block h-5 w-56 animate-pulse rounded bg-muted"></span>
		<span class="block h-7 w-72 max-w-full animate-pulse rounded bg-muted"></span>
	</div>
{/if}
