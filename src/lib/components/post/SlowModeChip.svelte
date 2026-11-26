<!--
  "Slow mode · 1 min" (model/slowMode.ts): the interval in force on a category page, a thread's
  reply box and the new-thread form, when the thread or its category has one and the forum's
  montada_guard enforces it. Signed-in readers only (the plugin status needs a session).
  Props: { category: Category | null; thread?: Thread | null }.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import TimerIcon from '@lucide/svelte/icons/timer';
	import { cachedSlowGuard } from '$lib/forum/slowMode.svelte';
	import { slowLabel, slowModeOf } from '$lib/model/slowMode';
	import type { Category, Thread } from '$lib/model/types';
	import { session } from '$lib/state/session.svelte';

	interface Props {
		category: Category | null;
		thread?: Thread | null;
		class?: string;
	}
	let { category, thread = null, class: klass = '' }: Props = $props();

	const slow = $derived(slowModeOf(category, thread?.body));
	const guard = $derived(session.user && slow ? cachedSlowGuard() : null);
	const value = $derived.by(() => {
		if (!slow) return '';
		const l = slowLabel(slow.seconds);
		return $_(l.key, { values: { n: l.n } });
	});
</script>

{#if slow && guard?.data === true}
	<span
		class={[
			'inline-flex w-fit items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs text-muted-foreground',
			klass
		]}
		title={$_('slowmode.chip_title', { values: { value } })}
		data-testid="slow-mode-chip"
	>
		<TimerIcon class="size-3.5" aria-hidden="true" />
		{$_('slowmode.chip', { values: { value } })}
	</span>
{/if}
