<!--
  The bell: links to /notifications and shows the unread badge from the notifications store.
  While mounted it follows the signed-in user's inbox live (new items bump the badge and show a
  toast). Props: {} — rendered by the rails' footer (RailFooter) only for members when
  settings.features.notifications is on.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import BellIcon from '@lucide/svelte/icons/bell';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { notifications } from '$lib/state/notifications.svelte';
	import { session } from '$lib/state/session.svelte';

	// Follow the inbox while signed in. Untracked: watch() reads and resets the store's state.
	$effect(() => {
		const me = session.user?.shortname;
		if (me) return untrack(() => notifications.watch(me));
	});

	const count = $derived(notifications.unread);
	const badge = $derived(
		count > 99 ? `${formatNumber(99, i18n.locale)}+` : formatNumber(count, i18n.locale)
	);
	const label = $derived(
		count > 0
			? $_('engage.bell_unread', { values: { count, n: formatNumber(count, i18n.locale) } })
			: $_('engage.bell')
	);
</script>

<Button
	href={href('/notifications')}
	variant="ghost"
	size="icon-lg"
	class="relative rounded-lg text-muted-foreground hover:bg-card hover:text-foreground"
	aria-label={label}
	title={label}
	data-testid="notification-bell"
>
	<BellIcon />
	{#if count > 0}
		<span
			class="absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground tabular-nums ring-2 ring-background"
			aria-hidden="true"
		>
			{badge}
		</span>
	{/if}
</Button>
