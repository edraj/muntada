<!--
  A category's RSS feed link, small, under its intro, in every layout (the category page draws
  it): only for a category a visitor reads, while the forum doesn't require sign-in, and once the
  site is known to serve the generator's feeds (feeds.svelte.ts: one HEAD a session). The feed is
  a file, not a page of the app: the browser opens it itself. Props: category.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import RssIcon from '@lucide/svelte/icons/rss';
	import type { Category } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { feeds } from './feeds.svelte';
	import { categoryFeedPath, FEED_TYPE, visitorCanRead } from './head';

	let { category }: { category: Category } = $props();

	const settings = $derived(forum.settings);
	const named = $derived(
		!!settings && visitorCanRead(category.tier, settings.access.require_login_to_read)
	);
	$effect(() => {
		if (named) void feeds.ask();
	});
</script>

{#if named && feeds.available}
	<a
		href={categoryFeedPath(category.key)}
		type={FEED_TYPE}
		rel="external"
		title={$_('feeds.link_hint')}
		data-testid="category-feed"
		class="inline-flex min-h-11 items-center gap-1.5 self-start rounded-sm text-xs text-muted-foreground hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:min-h-6"
	>
		<RssIcon class="size-3.5 shrink-0" aria-hidden="true" />
		<span>{$_('feeds.link')}</span>
	</a>
{/if}
