<!--
  The people a member tags bookkeeping run could not update: a warning line and their
  usernames, shown under the run (the spec's "toast plus a list on the page"). Used wherever a
  run ends: the Member tags page's Re-apply, the setup wizard's steps, the group form and the
  group and tag delete dialogs. With tone `info` it lists people a run dealt with instead (the
  accounts Re-apply found gone and removed), as a status rather than an alert.
  Props: message (translated), people (shortnames), testid? (the block's data-testid), label?
  (the list's accessible name; "Not updated" by default), tone? ('error' | 'info'), children?
  (shown under the list, e.g. a way back).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import InfoIcon from '@lucide/svelte/icons/info';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import { cn } from '$lib/utils';

	interface Props {
		message: string;
		people: string[];
		testid?: string;
		label?: string;
		tone?: 'error' | 'info';
		children?: Snippet;
	}

	let { message, people, testid, label, tone = 'error', children }: Props = $props();

	const info = $derived(tone === 'info');
</script>

<div
	class={cn(
		'flex flex-col gap-2 rounded-lg border p-3 text-sm',
		info ? 'border-border bg-muted/40' : 'border-destructive/40 bg-destructive/10'
	)}
	role={info ? 'status' : 'alert'}
	data-testid={testid}
>
	<p class={cn('flex gap-2', !info && 'text-destructive')}>
		{#if info}
			<InfoIcon class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
		{:else}
			<TriangleAlertIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
		{/if}
		{message}
	</p>
	<ul
		class="ms-6 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto"
		aria-label={label ?? $_('membertags.failed_people')}
		dir="ltr"
	>
		{#each people as u (u)}
			<li class="rounded-md bg-background px-1.5 py-0.5 font-mono text-xs">{u}</li>
		{/each}
	</ul>
	{#if children}
		<div class="ms-6 flex">{@render children()}</div>
	{/if}
</div>
