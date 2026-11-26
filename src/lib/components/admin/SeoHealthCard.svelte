<!--
  Admin › Settings › Search engine health check: probes the live site from the admin's browser
  and reports pass / warn / fail for HTTPS/canonical, public visibility, robots.txt, sitemap.xml,
  raw non-JS thread HTML + JSON-LD, real 404 vs soft-404, RSS feed, and IndexNow key file.
  Works even before "Update forum" has run (read-only probes).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ActivityIcon from '@lucide/svelte/icons/activity';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import CircleXIcon from '@lucide/svelte/icons/circle-x';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import {
		runSeoHealthChecks,
		type CheckSeverity,
		type HealthCheckResult
	} from '$lib/forum/admin/seoHealth';
	import { cachedSeoStatus } from '$lib/forum/seo';
	import { listThreads } from '$lib/forum/threads';
	import { formatNumber, formatRelative } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { PUBLIC_TIERS, threadPath } from '$lib/seo/head';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';

	let checking = $state(false);
	let results = $state<HealthCheckResult[] | null>(null);
	const seoStatus = $derived(cachedSeoStatus());

	async function findSampleThreadPath(): Promise<string | null> {
		const pubCats = forum.categories.filter((c) => PUBLIC_TIERS.includes(c.tier));
		for (const cat of pubCats) {
			try {
				const r = await listThreads(cat, { offset: 0 });
				const first = r.pinned[0] ?? r.threads[0];
				if (first) return threadPath(cat.key, first.shortname);
			} catch {
				// try next category
			}
		}
		return null;
	}

	async function runChecks(): Promise<void> {
		if (!forum.settings || checking) return;
		checking = true;
		try {
			const sampleThreadPath = await findSampleThreadPath();
			results = await runSeoHealthChecks({
				origin: location.origin,
				settings: forum.settings,
				sampleThreadPath
			});
			void seoStatus.refresh();
		} finally {
			checking = false;
		}
	}

	const labelOf = (id: HealthCheckResult['id']) => $_(`seo.check_${id}`);
	const iconTone = (s: CheckSeverity) =>
		s === 'pass' ? 'text-success' : s === 'fail' ? 'text-destructive' : 'text-muted-foreground';
</script>

<Card.Root data-testid="seo-health-card">
	<Card.Header class="flex flex-row flex-wrap items-start justify-between gap-3">
		<div class="flex flex-col gap-1">
			<Card.Title class="flex items-center gap-2">
				<ActivityIcon class="size-4" aria-hidden="true" />
				{$_('seo.health_title')}
			</Card.Title>
			<Card.Description>{$_('seo.health_desc')}</Card.Description>
		</div>
		<Button
			type="button"
			variant="outline"
			size="sm"
			disabled={checking || !forum.settings}
			onclick={runChecks}
			data-testid="seo-health-run"
		>
			<RefreshCwIcon class={cn('size-4', checking && 'animate-spin')} aria-hidden="true" />
			{checking ? $_('seo.health_running') : $_('seo.health_run')}
		</Button>
	</Card.Header>
	<Card.Content class="flex flex-col gap-3">
		{#if results === null}
			<p class="text-sm text-muted-foreground">{$_('seo.health_empty')}</p>
		{:else}
			<ul class="m-0 flex list-none flex-col gap-2 p-0" data-testid="seo-health-results">
				{#each results as r (r.id)}
					<li
						class="flex items-start gap-2.5 rounded-lg border border-border p-3 text-sm"
						data-testid="seo-check-{r.id}"
						data-severity={r.severity}
					>
						{#if r.severity === 'pass'}
							<CircleCheckIcon
								class={cn('mt-0.5 size-4 shrink-0', iconTone(r.severity))}
								aria-hidden="true"
							/>
						{:else if r.severity === 'fail'}
							<CircleXIcon
								class={cn('mt-0.5 size-4 shrink-0', iconTone(r.severity))}
								aria-hidden="true"
							/>
						{:else}
							<TriangleAlertIcon
								class={cn('mt-0.5 size-4 shrink-0', iconTone(r.severity))}
								aria-hidden="true"
							/>
						{/if}
						<div class="flex min-w-0 flex-1 flex-col gap-0.5">
							<span class="font-medium text-foreground">{labelOf(r.id)}</span>
							<span class="text-xs text-muted-foreground">
								{$_(r.detailKey, r.values ? { values: r.values } : undefined)}
							</span>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
		{#if seoStatus.data?.lastPingAt}
			<p class="text-xs text-muted-foreground" data-testid="seo-health-last-ping">
				{#if seoStatus.data.lastOk === false}
					{$_('seo.indexnow_last_ping_fail', {
						values: {
							when: formatRelative(seoStatus.data.lastPingAt, i18n.locale),
							error: seoStatus.data.lastError ?? ''
						}
					})}
				{:else}
					{$_('seo.indexnow_last_ping_ok', {
						values: {
							when: formatRelative(seoStatus.data.lastPingAt, i18n.locale),
							count: formatNumber(seoStatus.data.lastCount, i18n.locale)
						}
					})}
				{/if}
			</p>
		{/if}
	</Card.Content>
</Card.Root>
