<!--
  Who's online: how many members were active in the last few minutes ("100+" once the list is
  full), then up to 24 of them as avatars linking to their profiles ("+N" for the rest). Nothing at
  all while loading or when the query failed: a side block is not worth an error. No props.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { formatNumber } from '$lib/format';
	import { ONLINE_KEY, ONLINE_LIMIT, fetchOnline } from '$lib/forum/presence';
	import { primeProfiles } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { cached } from '$lib/state/cache.svelte';
	import CommunityBlock from './CommunityBlock.svelte';
	import OnlineAvatar from './OnlineAvatar.svelte';

	const SHOWN = 24;
	const REFRESH_MS = 60_000;

	const onlineQ = $derived(cached(ONLINE_KEY, [], () => fetchOnline(), { maxAgeMs: REFRESH_MS }));
	const users = $derived(onlineQ.data);
	const more = $derived(users ? Math.max(0, users.length - SHOWN) : 0);
	// A full list may have left members out: its count reads "100+".
	const countKey = $derived(
		users && users.length >= ONLINE_LIMIT ? 'front.online_count_max' : 'front.online_count'
	);
	// One batched read for the shown avatars' names instead of a GET each.
	$effect(() => {
		if (users?.length) void primeProfiles(users.slice(0, SHOWN));
	});
	// The cache only re-reads when asked again or when the tab regains focus, so an open page
	// re-reads once a minute itself, while the tab is visible.
	onMount(() => {
		const id = setInterval(() => {
			if (document.visibilityState === 'visible') void onlineQ.refresh();
		}, REFRESH_MS);
		return () => clearInterval(id);
	});
	const num = (n: number) => formatNumber(n, i18n.locale);
</script>

<!-- loading or failed: `users` is undefined, so nothing renders (no toast, no error text) -->
{#if users}
	<CommunityBlock title={$_('front.online_title')}>
		{#if users.length === 0}
			<p class="text-sm text-muted-foreground">{$_('front.online_none')}</p>
		{:else}
			<div class="flex flex-col gap-2">
				<p class="text-sm text-muted-foreground">
					{$_(countKey, { values: { count: users.length, n: num(users.length) } })}
				</p>
				<ul class="m-0 flex list-none flex-wrap items-center gap-1.5 p-0">
					{#each users.slice(0, SHOWN) as u (u)}
						<li><OnlineAvatar user={u} /></li>
					{/each}
					{#if more > 0}
						<li class="ms-1 text-xs text-muted-foreground tabular-nums">
							{$_('front.online_more', { values: { count: num(more) } })}
						</li>
					{/if}
				</ul>
			</div>
		{/if}
	</CommunityBlock>
{/if}
