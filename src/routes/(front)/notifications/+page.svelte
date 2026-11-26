<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import BellIcon from '@lucide/svelte/icons/bell';
	import BellOffIcon from '@lucide/svelte/icons/bell-off';
	import CheckIcon from '@lucide/svelte/icons/check';
	import CheckCheckIcon from '@lucide/svelte/icons/check-check';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber, formatRelative } from '$lib/format';
	import { groupInbox, type InboxRow } from '$lib/forum/inboxRows';
	import { notificationPath } from '$lib/forum/notifications';
	import { cachedProfile, primeProfiles } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { onRefocus } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { notificationPhraseKey, notifications } from '$lib/state/notifications.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	const enabled = $derived(forum.settings?.features.notifications !== false);
	const me = $derived(session.user?.shortname ?? null);
	let marking = $state(false);

	// Refresh on arrival (the bell keeps it live afterwards). Untracked: load() reads the list.
	$effect(() => {
		if (me && enabled) untrack(() => void notifications.load());
	});

	const loginHref = $derived(
		href(`/login?next=${encodeURIComponent(page.url.pathname + page.url.search)}`)
	);

	function failed(e: unknown) {
		toast.error($_('engage.mark_failed'), {
			description: e instanceof Error ? e.message : String(e)
		});
	}

	async function markAll() {
		if (marking) return;
		marking = true;
		try {
			await notifications.markAllRead();
		} catch (e) {
			failed(e);
		} finally {
			marking = false;
		}
	}

	const rows = $derived(groupInbox(notifications.items));

	// The actors' profiles (avatar, name) in one query, before the rows mount, and again on
	// refocus before their own refetches run (primeProfiles skips those read in the last minutes).
	const actors = $derived(rows.map((row) => row.items[0].actor));
	$effect.pre(() => {
		const users = actors;
		untrack(() => void primeProfiles(users));
	});
	onMount(() => onRefocus(() => void primeProfiles(actors)));

	// a merged row (several follow alerts of one thread) is marked in one request
	function markRow(row: InboxRow) {
		notifications.markManyRead(row.items).catch(failed);
	}

	async function more() {
		try {
			await notifications.more();
		} catch (e) {
			toast.error($_('engage.load_failed'), {
				description: e instanceof Error ? e.message : String(e)
			});
		}
	}

	function actorName(user: string): string {
		return cachedProfile(user).data?.displayname || user;
	}
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<h1 class="text-xl font-semibold">{$_('engage.notifications')}</h1>
		{#if me && enabled && notifications.items.length}
			<Button
				variant="outline"
				size="sm"
				disabled={marking || notifications.unread === 0}
				onclick={markAll}
			>
				<CheckCheckIcon />
				{$_('engage.mark_all_read')}
			</Button>
		{/if}
	</div>

	{#if !me}
		<EmptyState title={$_('engage.signed_out')} icon={BellIcon}>
			<Button href={loginHref}>{$_('common.sign_in')}</Button>
		</EmptyState>
	{:else if !enabled}
		<EmptyState title={$_('engage.disabled')} icon={BellOffIcon} />
	{:else if !notifications.loaded && notifications.error}
		<div
			class="flex flex-col items-center gap-3 rounded-lg border border-border p-6 text-center"
			role="alert"
		>
			<p class="text-sm text-muted-foreground">{$_('engage.load_failed')}</p>
			<Button variant="outline" size="sm" onclick={() => notifications.load()}>
				{$_('common.retry')}
			</Button>
		</div>
	{:else if !notifications.loaded}
		<ul
			class="m-0 list-none border-t border-border p-0"
			aria-busy="true"
			aria-label={$_('common.loading')}
		>
			{#each { length: 5 }, i (i)}
				<li class="flex items-start gap-3.5 border-b border-border px-4 py-3.5 md:px-8">
					<Skeleton class="size-11 shrink-0 rounded-full" />
					<div class="flex flex-1 flex-col gap-2">
						<Skeleton class="h-4 w-2/3" />
						<Skeleton class="h-3 w-1/2" />
					</div>
				</li>
			{/each}
		</ul>
	{:else if !notifications.items.length}
		<EmptyState title={$_('engage.empty')} description={$_('engage.empty_hint')} icon={BellIcon} />
		{#if notifications.hasMore}
			<!-- everything read so far is hidden by the member's mutes: older alerts may still show -->
			{@render loadMore()}
		{/if}
	{:else}
		<ul class="m-0 list-none border-t border-border p-0">
			{#each rows as row (row.key)}
				{@const n = row.items[0]}
				{@const unread = !n.read}
				{@const path = notificationPath(n)}
				{@const phrase =
					row.count > 1
						? $_('pages.follow_group', {
								values: { count: row.count, n: formatNumber(row.count, i18n.locale) }
							})
						: $_(notificationPhraseKey(n))}
				<li
					class={cn(
						'flex items-start gap-3.5 border-b border-border px-4 py-3.5 md:px-8',
						unread && 'bg-highlight/40'
					)}
				>
					<Avatar user={n.actor} class="mt-0.5 size-11 shrink-0" />
					<div class="flex min-w-0 flex-1 flex-col gap-1">
						{#if path}
							<a
								href={href(path as `/${string}`)}
								class="text-[15px] text-foreground hover:underline"
								onclick={() => markRow(row)}
							>
								<bdi class="font-semibold">{actorName(n.actor)}</bdi>
								{phrase}
							</a>
						{:else}
							<p class="text-[15px] text-foreground">
								<bdi class="font-semibold">{actorName(n.actor)}</bdi>
								{phrase}
							</p>
						{/if}
						{#if n.excerpt}
							<p class="line-clamp-2 text-sm break-words text-muted-foreground" dir="auto">
								{n.excerpt}
							</p>
						{/if}
						<time
							class="text-xs text-muted-foreground tabular-nums"
							datetime={n.createdAt.toISOString()}
							title={n.createdAt.toLocaleString(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en')}
						>
							{formatRelative(n.createdAt, i18n.locale)}
						</time>
					</div>
					{#if unread}
						<span class="sr-only">{$_('engage.unread')}</span>
						<Button
							variant="ghost"
							size="icon-sm"
							class="shrink-0"
							aria-label={$_('engage.mark_read')}
							title={$_('engage.mark_read')}
							onclick={() => markRow(row)}
						>
							<CheckIcon />
						</Button>
					{/if}
				</li>
			{/each}
		</ul>
		{#if notifications.hasMore}
			{@render loadMore()}
		{/if}
	{/if}
</div>

{#snippet loadMore()}
	<div class="flex justify-center">
		<Button variant="outline" disabled={notifications.loading} onclick={more}>
			{$_('engage.load_more')}
		</Button>
	</div>
{/snippet}
