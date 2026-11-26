<!--
  "You can post again in 0:42" under a reply box or the new-thread form while a slow-mode
  countdown runs in its scope (forum/slowMode.svelte.ts): after the member posted there, or after
  dmart refused a post with the seconds left. `waiting` is bound by the form, which holds its
  send button until the countdown ends. Screen readers hear the time once, as it starts.
  Props: { scope: string | null; waiting?: boolean (bindable) }.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import HourglassIcon from '@lucide/svelte/icons/hourglass';
	import { slowWaitUntil } from '$lib/forum/slowMode.svelte';
	import { countdown } from '$lib/model/slowMode';

	interface Props {
		scope: string | null;
		waiting?: boolean;
	}
	let { scope, waiting = $bindable(false) }: Props = $props();

	let now = $state(Date.now());
	const until = $derived(slowWaitUntil(scope, now));
	// the time as it was when the countdown started, for the live region
	const said = $derived(until ? countdown((until - Date.now()) / 1000) : '');

	$effect(() => {
		waiting = until !== null;
		if (until === null) return;
		// a countdown that just started (a send from this form) counts from now, not the last tick
		now = Date.now();
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});
	// another scope (the new-thread form's category changed): read the time again
	$effect(() => {
		void scope;
		now = Date.now();
	});
</script>

<p class="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="slow-mode-wait">
	{#if until}
		<HourglassIcon class="size-3.5" aria-hidden="true" />
		<span aria-hidden="true" class="tabular-nums">
			{$_('slowmode.wait', { values: { time: countdown((until - now) / 1000) } })}
		</span>
	{/if}
	<span class="sr-only" role="status">
		{until ? $_('slowmode.wait', { values: { time: said } }) : ''}
	</span>
</p>
