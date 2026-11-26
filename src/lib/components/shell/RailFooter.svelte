<!--
  The foot of both rails (spec §6.1), under a rule: an optional lead (the admin rail's way back to
  the forum), the bell (members, when the forum has notifications on), the language and
  light/dark switches, and the account menu, or Sign in for visitors.
  Props: wide (labels showing), beside (where menus open from the icon rail), area? ('forum';
  'admin' in the back office: the account menu offers the forum instead of the admin area),
  lead? (snippet above the switches).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import LogInIcon from '@lucide/svelte/icons/log-in';
	import NotificationBell from '$lib/components/forum/NotificationBell.svelte';
	import { Button } from '$lib/components/ui/button';
	import { href, loginUrl } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import AccountMenu from './AccountMenu.svelte';
	import Prefs from './Prefs.svelte';

	interface Props {
		wide: boolean;
		beside: 'left' | 'right';
		area?: 'forum' | 'admin';
		lead?: Snippet;
	}

	let { wide, beside, area = 'forum', lead }: Props = $props();

	const bell = $derived(session.isMember && !!forum.settings?.features.notifications);
</script>

<div
	class={cn(
		'flex shrink-0 flex-col gap-2 border-t border-border pt-3',
		!wide && 'items-center',
		wide && '-mx-1 px-1'
	)}
>
	{@render lead?.()}

	<div class={cn('flex items-center gap-1', !wide && 'flex-col')}>
		{#if bell}
			<NotificationBell />
		{/if}
		<Prefs stack={!wide} side={wide ? 'top' : beside} />
	</div>

	{#if session.user}
		<AccountMenu {wide} side={wide ? 'top' : beside} {area} />
	{:else if wide}
		<Button href={href(loginUrl(page.url.pathname, page.url.search))} variant="outline">
			{$_('common.sign_in')}
		</Button>
	{:else}
		<Button
			href={href(loginUrl(page.url.pathname, page.url.search))}
			variant="ghost"
			size="icon-lg"
			class="rounded-lg hover:bg-card"
			aria-label={$_('common.sign_in')}
			title={$_('common.sign_in')}
		>
			<LogInIcon class="rtl:-scale-x-100" />
		</Button>
	{/if}
</div>
