<!--
  The small date badge an event thread's row or card carries (model/event.ts): a calendar mark
  and the day it starts, in the reader's time ("Dec 24"), "Now" while it happens, muted once it
  has ended. Nothing for a thread without an event, or with events switched off.
  Props: thread, class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CalendarIcon from '@lucide/svelte/icons/calendar';
	import { formatDateTime, formatShortDate } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { eventStatus } from '$lib/model/event';
	import type { Thread } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';

	let { thread, class: className }: { thread: Thread; class?: string } = $props();

	const e = $derived(forum.settings?.features.events === true ? thread.body.event : null);
	const now = Date.now();
	const status = $derived(e ? eventStatus(e, now) : null);
</script>

{#if e && status}
	<span
		class={cn(
			'inline-flex items-center gap-1 rounded-md border px-1.5 py-px text-[11.5px] leading-4 font-semibold whitespace-nowrap',
			status === 'ended'
				? 'border-border text-muted-foreground'
				: status === 'live'
					? 'border-success/40 bg-success/10 text-success'
					: 'border-primary/30 bg-primary/10 text-primary',
			className
		)}
		title={formatDateTime(new Date(e.start), i18n.locale)}
		data-testid="event-badge"
	>
		<CalendarIcon class="size-3 shrink-0" aria-hidden="true" />
		<span class="sr-only">{$_('events.badge_label')}</span>
		<time datetime={new Date(e.start).toISOString()}>
			{status === 'live' ? $_('events.now') : formatShortDate(new Date(e.start), i18n.locale)}
		</time>
	</span>
{/if}
