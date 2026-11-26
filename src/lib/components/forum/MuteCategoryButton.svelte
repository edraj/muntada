<!--
  Mute / Unmute on a category page's heading (quick wins §3), for members: a muted category
  leaves Latest and Top and its alerts leave the bell (its own page still lists it). Disabled
  while the member's mutes are read; hidden once dmart refused a change because the forum
  predates mutes (mutes.refused). Every layout's ListHeading draws it.
  Props: category, class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import BellIcon from '@lucide/svelte/icons/bell';
	import BellOffIcon from '@lucide/svelte/icons/bell-off';
	import { Button } from '$lib/components/ui/button';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import type { Category } from '$lib/model/types';
	import { mutes } from '$lib/state/mutes.svelte';

	interface Props {
		category: Category;
		class?: string;
	}

	let { category, class: className }: Props = $props();

	const known = $derived(mutes.list !== undefined);
	const muted = $derived(mutes.mutes(category.key));
	let busy = $state(false);

	async function toggle(): Promise<void> {
		if (busy || !known) return;
		busy = true;
		try {
			await mutes.setMuted(
				category.key,
				!muted,
				pickText(category.name, i18n.locale) || category.key
			);
		} finally {
			busy = false;
		}
	}
</script>

<Button
	variant="outline"
	class={className}
	disabled={!known}
	aria-busy={busy || undefined}
	title={$_(muted ? 'mutes.unmute_category_hint' : 'mutes.mute_category_hint')}
	onclick={toggle}
	data-testid="mute-category"
>
	{#if muted}
		<BellIcon aria-hidden="true" />
		{$_('mutes.unmute_category')}
	{:else}
		<BellOffIcon aria-hidden="true" />
		{$_('mutes.mute_category')}
	{/if}
</Button>
