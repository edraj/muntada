<!-- The home page: a member's What-you-missed banner (round 3), a new member's welcome checklist
     (where the layout has no side column for it), Top contributors (CommunityPanel), then Latest,
     Top this week or the categories index, by home.default_view. -->
<script lang="ts">
	import CategoryIndexSkeleton from '$lib/components/lists/CategoryIndexSkeleton.svelte';
	import CommunityPanel from '$lib/components/forum/community/CommunityPanel.svelte';
	import MissedBanner from '$lib/components/forum/missed/MissedBanner.svelte';
	import WelcomeChecklist from '$lib/components/forum/welcome/WelcomeChecklist.svelte';
	import ListPage from '$lib/components/lists/ListPage.svelte';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { indexParts } from '$lib/layouts/indexParts';
	import { forum } from '$lib/state/forum.svelte';

	const parts = $derived(indexParts(pageLayout.forum));
</script>

<MissedBanner />
<WelcomeChecklist spot="main" />
<CommunityPanel />

{#if forum.settings?.home.default_view === 'categories'}
	{#if parts}<parts.CategoryIndex />{:else}<CategoryIndexSkeleton />{/if}
{:else if forum.settings?.home.default_view === 'top'}
	<ListPage list="top" />
{:else if forum.settings}
	<ListPage list="latest" />
{/if}
