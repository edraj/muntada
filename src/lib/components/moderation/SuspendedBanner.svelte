<!--
  The banner a suspended member sees above every page (feature 7): until when, and why (their own
  suspension record, which only they and staff read). Drawn by the front layout, inside every
  layout's shell, only while the account holds the suspended role.
  Props: user (the signed-in member's shortname).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CirclePauseIcon from '@lucide/svelte/icons/circle-pause';
	import { formatDateTime } from '$lib/format';
	import { cachedSuspension } from '$lib/forum/suspensions';
	import { i18n } from '$lib/i18n';

	let { user }: { user: string } = $props();

	const rec = $derived(cachedSuspension(user));
	/** Its end has passed: an admin's next visit lifts it (dmart has no timer), so say just that. */
	const ended = $derived(!!rec.data && rec.data.until <= Date.now());
	const date = $derived(rec.data ? formatDateTime(new Date(rec.data.until), i18n.locale) : null);
</script>

<div
	role="status"
	class="mb-4 flex items-start gap-3 rounded-[10px] border border-destructive/40 bg-destructive/5 p-3 text-sm"
	data-testid="suspended-banner"
>
	<CirclePauseIcon class="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
	<div class="flex min-w-0 flex-col gap-0.5">
		<p class="font-medium break-words text-foreground" dir="auto">
			{#if ended}
				{$_('suspensions.banner_ended')}
			{:else if date && rec.data?.reason}
				{$_('suspensions.banner', { values: { date, reason: rec.data.reason } })}
			{:else if date}
				{$_('suspensions.banner_no_reason', { values: { date } })}
			{:else}
				{$_('suspensions.banner_unknown')}
			{/if}
		</p>
		{#if !ended}
			<p class="text-xs text-muted-foreground">{$_('suspensions.banner_hint')}</p>
		{/if}
	</div>
</div>
