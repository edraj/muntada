<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import FlagIcon from '@lucide/svelte/icons/flag';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import MessagesSquareIcon from '@lucide/svelte/icons/messages-square';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import ShieldAlertIcon from '@lucide/svelte/icons/shield-exclamation-point';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import UsersIcon from '@lucide/svelte/icons/users';
	import StatTile from '$lib/components/admin/StatTile.svelte';
	import WeeklyChart from '$lib/components/admin/WeeklyChart.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import CheckIcon from '@lucide/svelte/icons/check';
	import { getConfig } from '$lib/config';
	import { alertHealth, fetchFollowStatus, STALE_DAYS } from '$lib/forum/admin/followStatus';
	import { jobsHealth, serverPlugins } from '$lib/forum/admin/plugins';
	import {
		openReports,
		recentReplies,
		topCategories,
		totals,
		weeklySeries
	} from '$lib/forum/admin/analytics';
	import { STATUS_TAG, fetchBadgesStatus } from '$lib/forum/admin/bookkeeping';
	import { formatNumber, formatRelative, pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { roleStatus } from '$lib/model/customRoles';
	import { SUB } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';

	const WEEKS = 12;
	const WEEKLY_MAX_AGE = 10 * 60_000;
	const LIVE_MIN_INTERVAL = 15_000;

	// Totals and top categories follow live events, at most every 15 s (on a busy forum every
	// post would rerun them); the open reports, the number admins act on, follow them at once.
	// The weekly series (three trimmed reads, or 36 counters when it falls back) loads on visit
	// and on Refresh only, so a busy forum does not keep re-running it (no tags, and ten minutes
	// before coming back to the tab counts as old, where 30 s is the cache's default).
	const tot = $derived(
		cached('admin:totals', [SUB.c], totals, { minIntervalMs: LIVE_MIN_INTERVAL })
	);
	const reports = $derived(cached('admin:open-reports', [SUB.reports], openReports));
	const weekly = $derived(
		cached(`admin:weekly:${WEEKS}`, [], () => weeklySeries(WEEKS), { maxAgeMs: WEEKLY_MAX_AGE })
	);
	const top = $derived(
		cached('admin:top-categories', [SUB.c], () => topCategories(5), {
			minIntervalMs: LIVE_MIN_INTERVAL
		})
	);

	const followOn = $derived(forum.settings?.features.follow_alerts ?? false);
	const follow = $derived(cached('admin:follow-status', [SUB.settings], fetchFollowStatus));
	const recent = $derived(cached('admin:replies-recent', [SUB.c], () => recentReplies(STALE_DAYS)));
	const health = $derived(
		alertHealth({
			followAlerts: followOn,
			lastSentAt: follow.data?.lastSentAt ?? null,
			repliesInWindow: recent.data ?? 0,
			now: new Date()
		})
	);
	const followText = $derived.by(() => {
		if (follow.data === undefined || recent.data === undefined) return '…';
		if (health === 'off') return $_('followstatus.tile_off');
		if (health === 'stale')
			return $_('followstatus.tile_stale', {
				values: { days: formatNumber(STALE_DAYS, i18n.locale) }
			});
		const sent = follow.data?.lastSentAt;
		return sent
			? $_('followstatus.tile_ok_sent', { values: { when: formatRelative(sent, i18n.locale) } })
			: $_('followstatus.tile_ok_never');
	});

	// Montada's own dmart plugins that run for this forum (montada_api, else dmart's manifest)
	const plugins = $derived(
		cached('admin:server-plugins', [], () => serverPlugins(getConfig().space), {
			maxAgeMs: WEEKLY_MAX_AGE
		})
	);
	const followRuns = $derived(plugins.data?.running.includes('montada_follow') ?? false);
	/** What a running plugin does, when the dashboard knows it ('' for one it doesn't). */
	const pluginNote = (name: string) => {
		if (name === 'montada_follow' && followOn && follow.data?.lastSentAt)
			return $_('followstatus.plugin_montada_follow_sent', {
				values: { when: formatRelative(follow.data.lastSentAt, i18n.locale) }
			});
		if (name === 'montada_jobs') {
			// scheduled posts and suspension ends: its last run, from montada_api's status
			const run = plugins.data?.runs.montada_jobs;
			const health = jobsHealth(run);
			return $_(`followstatus.plugin_montada_jobs_${health}`, {
				values: { when: run ? formatRelative(run.at, i18n.locale) : '' }
			});
		}
		return $_(`followstatus.plugin_${name}`, { default: '' });
	};

	// Member tags out of date (a bookkeeping write failed): a tile until a Re-apply clears it.
	const badges = $derived(cached('admin:badges-status', [STATUS_TAG], fetchBadgesStatus));
	const badgesSince = $derived(badges.data?.since ?? null);

	// Custom roles the server doesn't match yet (Not applied, Being deleted): a tile until Apply
	// now or Finish deleting on the Roles page clears them.
	const rolesPending = $derived(
		(forum.settings?.custom_roles ?? []).filter((r) => roleStatus(r) !== 'applied').length
	);

	const refreshing = $derived(tot.loading || reports.loading || weekly.loading || top.loading);
	/** A tile number that could not load at all (the tiles have no room for the error). */
	const tileError = $derived(
		(tot.error && !tot.data ? tot.error : null) ??
			(reports.error && reports.data === undefined ? reports.error : null)
	);
	const topMax = $derived(Math.max(1, ...(top.data ?? []).map((c) => c.threads)));

	function refresh() {
		void tot.refresh();
		void reports.refresh();
		void weekly.refresh();
		void top.refresh();
		void follow.refresh();
		void recent.refresh();
		void badges.refresh();
		void plugins.refresh();
	}

	const catName = (key: string) => {
		const c = forum.category(key);
		return (c && pickText(c.name, i18n.locale)) || key;
	};
</script>

<div class="flex flex-col gap-6">
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<h1 class="text-2xl font-semibold tracking-tight">{$_('admin.dash_title')}</h1>
			<p class="text-sm text-muted-foreground">{$_('admin.dash_subtitle')}</p>
		</div>
		<Button variant="outline" size="sm" onclick={refresh} disabled={refreshing}>
			<RefreshCwIcon class={refreshing ? 'animate-spin' : ''} />
			{$_('admin.dash_refresh')}
		</Button>
	</div>

	<!-- the tiles have no room for an error: say it here (the cards below show their own) -->
	{#if tileError}
		<div
			role="alert"
			class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
		>
			<span>{$_('admin.dash_error')} <span class="opacity-80">{tileError.message}</span></span>
			<Button variant="outline" size="sm" onclick={refresh}>{$_('common.retry')}</Button>
		</div>
	{/if}

	{#if badges.data?.stale}
		<a
			href={href('/admin/tags')}
			class="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm transition-colors outline-none hover:bg-destructive/15 focus-visible:ring-3 focus-visible:ring-ring/50"
			data-testid="badges-stale-tile"
		>
			<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
			<span class="flex min-w-0 flex-1 flex-col gap-0.5">
				<span class="font-medium text-destructive">{$_('membertags.stale_tile_title')}</span>
				<span class="text-foreground">
					{badgesSince
						? $_('membertags.stale_tile_body_since', {
								values: { when: formatRelative(badgesSince, i18n.locale) }
							})
						: $_('membertags.stale_tile_body')}
				</span>
			</span>
			<ChevronRightIcon
				class="mt-0.5 size-4 shrink-0 text-muted-foreground rtl:-scale-x-100"
				aria-hidden="true"
			/>
		</a>
	{/if}

	{#if rolesPending}
		<a
			href={href('/admin/roles')}
			class="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm transition-colors outline-none hover:bg-destructive/15 focus-visible:ring-3 focus-visible:ring-ring/50"
			data-testid="roles-pending-tile"
		>
			<ShieldAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
			<span class="flex min-w-0 flex-1 flex-col gap-0.5">
				<span class="font-medium text-destructive">{$_('roles.tile_title')}</span>
				<span class="text-foreground">
					{$_('roles.tile_body', { values: { count: rolesPending } })}
				</span>
			</span>
			<ChevronRightIcon
				class="mt-0.5 size-4 shrink-0 text-muted-foreground rtl:-scale-x-100"
				aria-hidden="true"
			/>
		</a>
	{/if}

	<div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
		<StatTile label={$_('admin.dash_members')} value={tot.data?.members} icon={UsersIcon} />
		<StatTile
			label={$_('admin.dash_threads')}
			value={tot.data?.threads}
			icon={MessagesSquareIcon}
		/>
		<StatTile label={$_('admin.dash_replies')} value={tot.data?.replies} icon={MessageSquareIcon} />
		<StatTile
			label={$_('admin.dash_open_reports')}
			value={reports.data}
			icon={FlagIcon}
			href={href('/admin/moderation')}
			hint={$_('admin.dash_open_reports_hint')}
		/>
	</div>

	<div
		class="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 text-card-foreground"
		title={health === 'stale' ? $_('followstatus.tile_stale_hint') : undefined}
		data-testid="follow-alerts-tile"
	>
		<span class="text-sm font-medium text-muted-foreground">{$_('followstatus.tile_label')}</span>
		<span
			class="text-lg font-semibold tracking-tight {health === 'stale' ? 'text-destructive' : ''}"
		>
			{followText}
		</span>
	</div>

	<Card.Root data-testid="server-plugins">
		<Card.Header>
			<Card.Title>{$_('followstatus.plugins_title')}</Card.Title>
			<Card.Description>{$_('followstatus.plugins_desc')}</Card.Description>
		</Card.Header>
		<Card.Content class="flex flex-col gap-3">
			{#if plugins.data === undefined}
				<Skeleton class="h-5 w-48" />
			{:else if !plugins.data?.running.length}
				<p class="text-sm text-muted-foreground">{$_('followstatus.plugins_none')}</p>
			{:else}
				<ul class="flex flex-col gap-2">
					{#each plugins.data.running as name (name)}
						<li class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
							<CheckIcon class="size-4 shrink-0 self-center text-success" aria-hidden="true" />
							<code dir="ltr" class="font-mono text-foreground">{name}</code>
							{#if pluginNote(name)}
								<span class="text-muted-foreground">{pluginNote(name)}</span>
							{/if}
						</li>
					{/each}
				</ul>
				{#if followRuns && !followOn}
					<p class="text-sm text-muted-foreground" data-testid="plugins-update-hint">
						{$_('followstatus.plugins_update_hint')}
					</p>
				{/if}
			{/if}
		</Card.Content>
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<Card.Title>{$_('admin.dash_weekly_title')}</Card.Title>
			<Card.Description>
				{$_('admin.dash_weekly_desc', { values: { weeks: formatNumber(WEEKS, i18n.locale) } })}
			</Card.Description>
		</Card.Header>
		<Card.Content>
			{#if weekly.error && !weekly.data}
				<p class="text-sm text-destructive">{$_('admin.dash_error')}</p>
			{:else}
				<WeeklyChart data={weekly.data} />
			{/if}
		</Card.Content>
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<Card.Title>{$_('admin.dash_top_categories')}</Card.Title>
			<Card.Description>{$_('admin.dash_top_categories_desc')}</Card.Description>
		</Card.Header>
		<Card.Content>
			{#if !top.data}
				{#if top.error}
					<p class="text-sm text-destructive">{$_('admin.dash_error')}</p>
				{:else}
					<div class="flex flex-col gap-3" aria-busy="true">
						{#each [0, 1, 2] as i (i)}
							<Skeleton class="h-6 w-full" />
						{/each}
					</div>
				{/if}
			{:else if top.data.length === 0}
				<p class="text-sm text-muted-foreground">{$_('admin.dash_top_empty')}</p>
			{:else}
				<ol class="flex flex-col gap-3">
					{#each top.data as row (row.category)}
						<li class="grid gap-1">
							<div class="flex items-baseline justify-between gap-3 text-sm">
								<a
									href={href(`/c/${encodeURIComponent(row.category)}`)}
									class="truncate font-medium text-foreground hover:underline"
								>
									<bdi>{catName(row.category)}</bdi>
								</a>
								<span class="text-muted-foreground tabular-nums">
									{formatNumber(row.threads, i18n.locale)}
								</span>
							</div>
							<div class="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
								<div
									class="h-full rounded-full bg-primary"
									style="width: {Math.round((row.threads / topMax) * 100)}%"
								></div>
							</div>
						</li>
					{/each}
				</ol>
			{/if}
		</Card.Content>
	</Card.Root>
</div>
