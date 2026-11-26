<!--
  "Search alerts" on the Following page (round 3), above its list in every layout (ListPage's
  children, under the followed categories and tags): the member's saved searches, each running
  the search again, with its category and tag, and a Remove button; or how to save one when
  there are none. Members only, once "Update forum" brought search alerts; while the follow
  plugin doesn't run (no alerts would come) only saved ones show, to remove. Before the update a
  forum admin sees the "Update forum" hint (when the plugin runs) and everyone else nothing.
  No props.
-->
<script lang="ts">
	import { get } from 'svelte/store';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import HashIcon from '@lucide/svelte/icons/hash';
	import SearchIcon from '@lucide/svelte/icons/search';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import XIcon from '@lucide/svelte/icons/x';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { isolate } from '$lib/forum/badges/display';
	import {
		cachedSearchAlerts,
		cachedSearchAlertsState,
		removeSearchAlert
	} from '$lib/forum/searchAlerts';
	import { searchAlertPath } from '$lib/model/searchAlerts';
	import type { SearchAlert } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	const me = $derived(session.isMember ? (session.user?.shortname ?? null) : null);
	const pluginOn = $derived(forum.settings?.features.follow_alerts === true);
	// each cached read in a derived of its own (see mutes.svelte.ts #query)
	const stateQ = $derived(me ? cachedSearchAlertsState() : null);
	const ready = $derived(stateQ?.data === 'ready');
	const alertsQ = $derived(me && ready ? cachedSearchAlerts(me) : null);
	const alerts = $derived(alertsQ?.data);
	/** The alerts being removed (their rows stay, disabled, until the list is read again). */
	let leaving = $state<string[]>([]);

	async function removeOne(a: SearchAlert): Promise<void> {
		const user = me;
		if (!user || leaving.includes(a.key)) return;
		leaving = [...leaving, a.key];
		const t = get(_);
		try {
			await removeSearchAlert(user, a.key);
			await alertsQ?.refresh();
			toast.success(t('searchalerts.removed', { values: { query: isolate(a.query) } }));
		} catch (e) {
			toast.error(t('searchalerts.failed'), {
				description: e instanceof Error ? e.message : undefined
			});
		} finally {
			leaving = leaving.filter((k) => k !== a.key);
		}
	}

	const item =
		'inline-flex min-h-9 max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border bg-background py-1 ps-2.5 pe-1';
</script>

{#if me && ready && (pluginOn || alerts?.length)}
	<section
		class="flex flex-col gap-2.5 rounded-[10px] border border-border bg-card p-3.5"
		aria-labelledby="search-alerts-title"
		data-testid="search-alerts"
	>
		<div class="flex flex-col gap-0.5">
			<h2 id="search-alerts-title" class="text-sm font-semibold">
				{$_('searchalerts.panel_title')}
			</h2>
			{#if alerts?.length && pluginOn}
				<p class="text-xs text-muted-foreground">{$_('searchalerts.panel_hint')}</p>
			{/if}
		</div>
		{#if !alerts && !alertsQ?.error}
			<div class="flex gap-2" aria-busy="true">
				<Skeleton class="h-9 w-40 rounded-lg" />
			</div>
		{:else if !alerts?.length}
			<p class="text-sm text-muted-foreground">{$_('searchalerts.panel_empty')}</p>
		{:else}
			<ul class="m-0 flex list-none flex-wrap gap-2 p-0">
				{#each alerts as a (a.key)}
					<li class={item} data-testid="search-alert-item">
						<a
							href={href(searchAlertPath(a) as `/${string}`)}
							class="inline-flex min-w-0 items-center gap-1 text-sm text-foreground hover:underline"
							title={$_('searchalerts.open_search', { values: { query: isolate(a.query) } })}
						>
							<SearchIcon class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
							<bdi class="truncate">{a.query}</bdi>
						</a>
						{#if a.category}
							<CategoryChip category={forum.category(a.category) ?? a.category} />
						{/if}
						{#if a.tag}
							<span class="inline-flex min-w-0 items-center gap-0.5 text-xs text-muted-foreground">
								<HashIcon class="size-3 shrink-0" aria-hidden="true" />
								<bdi class="truncate">{a.tag}</bdi>
							</span>
						{/if}
						<Button
							variant="ghost"
							size="icon-sm"
							class="shrink-0"
							disabled={leaving.includes(a.key)}
							aria-label={$_('searchalerts.remove_named', { values: { query: isolate(a.query) } })}
							title={$_('searchalerts.remove')}
							onclick={() => removeOne(a)}
						>
							<XIcon aria-hidden="true" />
						</Button>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
{:else if me && session.isAdmin && pluginOn && stateQ?.data === 'needs_update'}
	<!-- the usual "Update forum" hint (MemberTagsUpdateHint's look, with this feature's words) -->
	<p
		class="flex items-start gap-2 text-sm text-muted-foreground"
		data-testid="search-alerts-needs-update"
	>
		<WrenchIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
		<span>
			{$_('searchalerts.needs_update')}
			<a href={href('/setup')} class="text-primary underline-offset-4 hover:underline">
				{$_('searchalerts.needs_update_link')}
			</a>
		</span>
	</p>
{/if}
