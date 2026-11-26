<!--
  Scheduled posts (round 2, feature 13): the member's threads waiting for their publish time,
  soonest first (only they see them), each with Change time, Edit, Publish now and Delete
  (ScheduledRow). A thread the forum could not publish says why and waits for a new time. While
  the forum's scheduler (the montada_jobs plugin) isn't running, a note says the threads keep
  waiting. Visitors are sent to sign in. The heading is the layout's (listParts).
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import CalendarClockIcon from '@lucide/svelte/icons/calendar-clock';
	import LockIcon from '@lucide/svelte/icons/lock';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import ScheduledRow from '$lib/components/post/ScheduledRow.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { cachedJobs, cachedScheduled } from '$lib/forum/scheduled';
	import { pageLayout } from '$lib/layouts/current.svelte';
	import { listParts } from '$lib/layouts/listParts';
	import { href, loginUrl } from '$lib/nav';
	import { session } from '$lib/state/session.svelte';

	const parts = $derived(listParts(pageLayout.forum));
	const member = $derived(session.isMember ? (session.user?.shortname ?? null) : null);

	// Visitors have no scheduled posts: sign in first, then come back here.
	$effect(() => {
		if (!session.user) {
			void goto(href(loginUrl(page.url.pathname, page.url.search)), { replaceState: true });
		}
	});

	const list = $derived(member ? cachedScheduled(member) : null);
	const jobs = $derived(member ? cachedJobs() : null);
	const items = $derived(list?.data ?? []);
	const loading = $derived(!!list && !list.data && !list.error);
	/** The scheduler isn't running (known, not just not read yet). */
	const paused = $derived(jobs?.data === false);
</script>

<div class="flex flex-col gap-4">
	{#if parts}
		<parts.ListHeading title={$_('scheduled.page_title')} category={null} newHref={null} />
	{/if}

	{#if session.user && !member}
		<EmptyState
			title={$_('listpages.members_only')}
			description={$_('listpages.members_only_hint')}
			icon={LockIcon}
		/>
	{:else if list?.error && !list.data}
		<EmptyState title={$_('listpages.load_failed')} description={list.error.message}>
			<Button variant="outline" onclick={() => list?.refresh()}>{$_('common.retry')}</Button>
		</EmptyState>
	{:else if !member || loading}
		<div class="flex flex-col gap-2" aria-busy="true" aria-label={$_('common.loading')}>
			{#each { length: 3 }, i (i)}
				<Skeleton class="h-16 rounded-lg" />
			{/each}
		</div>
	{:else}
		<p class="text-sm text-muted-foreground">{$_('scheduled.page_hint')}</p>
		{#if paused && items.length}
			<p
				class="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
				role="status"
				data-testid="scheduled-paused"
			>
				{$_('scheduled.paused')}
			</p>
		{/if}
		{#if !items.length}
			<EmptyState
				title={$_('scheduled.empty')}
				description={$_('scheduled.empty_hint')}
				icon={CalendarClockIcon}
			/>
		{:else}
			<ul class="m-0 list-none border-t border-border p-0" data-testid="scheduled-list">
				{#each items as item (item.ref.subpath + '/' + item.ref.shortname)}
					<ScheduledRow {item} onchange={() => void list?.refresh()} />
				{/each}
			</ul>
		{/if}
	{/if}
</div>
