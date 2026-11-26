<!--
  The category form's auto-close setting (round 3, feature 13, model/autoClose.ts): "Close threads
  after this long without new posts", Never or one of AUTO_CLOSE_DAYS. Before "Update forum" added
  auto-close it shows the update hint instead. While Montada's montada_jobs plugin doesn't run for
  this forum it says so under the select, which still saves (an admin can turn it off, or set it
  ahead of the plugin).
  Props: id (the select's id), value ($bindable: the days, null for never), disabled?, invalid?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ServerOffIcon from '@lucide/svelte/icons/server-off';
	import { formatNumber } from '$lib/format';
	import { cachedAutoCloseState } from '$lib/forum/autoClose';
	import { cachedJobs } from '$lib/forum/scheduled';
	import { i18n } from '$lib/i18n';
	import { AUTO_CLOSE_DAYS, autoCloseDaysOf } from '$lib/model/autoClose';
	import MemberTagsUpdateHint from './MemberTagsUpdateHint.svelte';

	interface Props {
		id: string;
		value?: number | null;
		disabled?: boolean;
		invalid?: boolean;
	}

	let { id, value = $bindable(), disabled = false, invalid = false }: Props = $props();

	// (two deriveds: an entry the cache makes while one derived runs is not tracked by that one)
	const ready = $derived(cachedAutoCloseState());
	const jobs = $derived(cachedJobs());
	/** The plugin that closes the threads doesn't run (or can't be asked). */
	const noPlugin = $derived(ready.data === 'ready' && jobs.data === false);
</script>

{#if ready.data === 'ready'}
	<div class="flex flex-col gap-1.5" data-testid="auto-close-field">
		<label for={id} class="text-sm font-medium">{$_('autoclose.field')}</label>
		<select
			{id}
			class="h-8 rounded-lg border border-input bg-background px-2 text-sm"
			{disabled}
			aria-invalid={invalid || undefined}
			aria-describedby={noPlugin ? `${id}-hint ${id}-plugin` : `${id}-hint`}
			value={value == null ? '' : String(value)}
			onchange={(e) => (value = autoCloseDaysOf(Number(e.currentTarget.value)))}
		>
			<option value="">{$_('autoclose.off')}</option>
			{#each AUTO_CLOSE_DAYS as d (d)}
				<option value={String(d)}>
					{$_('autoclose.days', { values: { count: d, n: formatNumber(d, i18n.locale) } })}
				</option>
			{/each}
		</select>
		<p id="{id}-hint" class="text-xs text-muted-foreground">{$_('autoclose.field_hint')}</p>
		{#if noPlugin}
			<p
				id="{id}-plugin"
				class="flex items-start gap-1.5 text-xs text-muted-foreground"
				data-testid="auto-close-needs-plugin"
			>
				<ServerOffIcon class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
				<span>{$_('autoclose.needs_plugin')}</span>
			</p>
		{/if}
	</div>
{:else if ready.data === 'needs_update'}
	<div class="flex flex-col gap-1.5" data-testid="auto-close-needs-update">
		<span class="text-sm font-medium">{$_('autoclose.field')}</span>
		<MemberTagsUpdateHint text={$_('autoclose.needs_update')} />
	</div>
{/if}
