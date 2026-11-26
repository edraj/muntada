<!--
  Follow / Following on the thread page (`f`, members only): disabled while the state is unknown
  or a change is saving. Its title says what following does: without the follow plugin
  (features.follow_alerts off) following only lists the thread in Following, so the copy promises
  no notification then.
  Props: follow ({ following, busy, ontoggle }: following is null while unknown), class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import BellIcon from '@lucide/svelte/icons/bell';
	import BellRingIcon from '@lucide/svelte/icons/bell-ring';
	import { Button } from '$lib/components/ui/button';
	import { forum } from '$lib/state/forum.svelte';

	interface Props {
		follow: { following: boolean | null; busy: boolean; ontoggle: () => void };
		class?: string;
	}

	let { follow, class: className }: Props = $props();

	const alerts = $derived(forum.settings?.features.follow_alerts === true ? '_alerts' : '');
</script>

<Button
	variant="outline"
	class={className}
	disabled={follow.following === null || follow.busy}
	aria-busy={follow.busy || undefined}
	aria-keyshortcuts="f"
	title={follow.following === null
		? undefined
		: $_(`thread.${follow.following ? 'unfollow_hint' : 'follow_hint'}${alerts}`)}
	onclick={follow.ontoggle}
>
	{#if follow.following}
		<BellRingIcon aria-hidden="true" />
		{$_('thread.following')}
	{:else}
		<BellIcon aria-hidden="true" />
		{$_('thread.follow')}
	{/if}
</Button>
