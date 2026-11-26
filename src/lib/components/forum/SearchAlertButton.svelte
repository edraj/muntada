<!--
  "Alert me about new matches" on the search page (round 3): saves the search's words and its
  category and tag (model/searchAlerts.ts), and with Montada's follow plugin each new thread it
  matches brings a notification; pressed again it removes the alert. Members only, once "Update
  forum" brought search alerts (the search_alerts_ready marker) and while the follow plugin runs
  (features.follow_alerts): without it a saved search would alert nobody, so it draws nothing.
  The search page leaves it out for a search with filters an alert doesn't keep (author, post
  type, solved). Disabled, saying why, for words too long to keep and past the member's
  SEARCH_ALERTS_MAX saved searches. One page for every layout.
  Props: query (the typed words), category (a category key, '' for none), tag ('' for none).
-->
<script lang="ts">
	import { get } from 'svelte/store';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import BellPlusIcon from '@lucide/svelte/icons/bell-plus';
	import BellRingIcon from '@lucide/svelte/icons/bell-ring';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber } from '$lib/format';
	import { isolate } from '$lib/forum/badges/display';
	import {
		cachedSearchAlerts,
		cachedSearchAlertsState,
		removeSearchAlert,
		saveSearchAlert,
		savedAlertFor
	} from '$lib/forum/searchAlerts';
	import { i18n } from '$lib/i18n';
	import {
		SEARCH_ALERTS_MAX,
		SEARCH_QUERY_MAX,
		alertQuery,
		alertRefusal
	} from '$lib/model/searchAlerts';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	interface Props {
		query: string;
		category: string;
		tag: string;
	}

	let { query, category, tag }: Props = $props();

	const me = $derived(session.isMember ? (session.user?.shortname ?? null) : null);
	const pluginOn = $derived(forum.settings?.features.follow_alerts === true);
	// each cached read in a derived of its own (see mutes.svelte.ts #query)
	const readyQ = $derived(me && pluginOn ? cachedSearchAlertsState() : null);
	const ready = $derived(readyQ?.data === 'ready');
	const alertsQ = $derived(me && ready ? cachedSearchAlerts(me) : null);
	const input = $derived({ query, category: category || null, tag: tag || null });
	const refusal = $derived(alertRefusal(input));
	const saved = $derived(alertsQ?.data ? savedAlertFor(alertsQ.data, input) : null);
	const full = $derived(!saved && (alertsQ?.data?.length ?? 0) >= SEARCH_ALERTS_MAX);
	/** What the member asked for while it is saved. */
	let want = $state<boolean | null>(null);
	const on = $derived(want ?? !!saved);
	// the saved searches read (a failed read leaves it off: nothing to compare with)
	const known = $derived(!!alertsQ?.data);

	const hint = $derived.by(() => {
		if (refusal === 'long')
			return $_('searchalerts.too_long', {
				values: { n: formatNumber(SEARCH_QUERY_MAX, i18n.locale) }
			});
		if (full && !on)
			return $_('searchalerts.limit', {
				values: { n: formatNumber(SEARCH_ALERTS_MAX, i18n.locale) }
			});
		return $_(on ? 'searchalerts.alert_on_hint' : 'searchalerts.alert_me_hint');
	});

	async function toggle(): Promise<void> {
		const user = me;
		if (!user || !alertsQ?.data || want !== null || refusal) return;
		const next = !on;
		if (next && full) return;
		want = next;
		const t = get(_);
		const words = isolate(alertQuery(query));
		try {
			if (next) await saveSearchAlert(user, input, alertsQ.data);
			else if (saved) await removeSearchAlert(user, saved.key);
			await alertsQ.refresh();
			toast.success(
				t(next ? 'searchalerts.saved' : 'searchalerts.removed', { values: { query: words } }),
				next ? { description: t('searchalerts.saved_hint') } : undefined
			);
		} catch (e) {
			toast.error(t('searchalerts.failed'), {
				description: e instanceof Error ? e.message : undefined
			});
		} finally {
			want = null;
		}
	}
</script>

{#if me && ready && refusal !== 'empty'}
	<div class="flex flex-wrap items-center justify-end gap-2">
		<Button
			variant="outline"
			size="sm"
			disabled={!known || want !== null || !!refusal || (full && !on)}
			aria-busy={want !== null || undefined}
			title={hint}
			onclick={toggle}
			data-testid="search-alert"
		>
			{#if on}
				<BellRingIcon aria-hidden="true" />
				{$_('searchalerts.alert_on')}
			{:else}
				<BellPlusIcon aria-hidden="true" />
				{$_('searchalerts.alert_me')}
			{/if}
		</Button>
		{#if refusal === 'long' || (full && !on)}
			<p class="text-xs text-muted-foreground" data-testid="search-alert-why">{hint}</p>
		{/if}
	</div>
{/if}
