<!--
  The signed-in user's menu (spec §6.1): your avatar (and, wide, your name) opens Profile, the
  other area (Admin for staff on forum pages, Forum in the back office) and Sign out. Renders
  nothing without a session. The menu's alignment follows the locale's direction.
  Props: wide? (false: the avatar alone, named "Account menu"), side? ('top'), align? ('start'),
  area? ('forum'; 'admin' in the back office).
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { _ } from 'svelte-i18n';
	import LogOutIcon from '@lucide/svelte/icons/log-out';
	import MessagesSquareIcon from '@lucide/svelte/icons/messages-square';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import UserIcon from '@lucide/svelte/icons/user';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { cachedProfile } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { userUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		wide?: boolean;
		side?: 'top' | 'bottom' | 'left' | 'right';
		align?: 'start' | 'center' | 'end';
		area?: 'forum' | 'admin';
	}

	let { wide = false, side = 'top', align = 'start', area = 'forum' }: Props = $props();

	// The label follows live profile edits through the shared profile cache.
	const mine = $derived(session.user ? cachedProfile(session.user.shortname) : null);
	const adminHref = $derived(session.isAdmin ? href('/admin') : href('/admin/moderation'));

	async function signOut() {
		await session.signOut();
		await goto(href('/'));
	}
</script>

{#if session.user}
	{@const me = session.user.shortname}
	{@const display = mine?.data?.displayname || session.profile?.displayname || me}
	<DropdownMenu.Root dir={i18n.dir}>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<button
					{...props}
					type="button"
					class={cn(
						'flex items-center gap-2.5 rounded-lg text-start text-sm outline-none hover:bg-card focus-visible:ring-3 focus-visible:ring-ring/50',
						wide ? 'w-full px-2 py-1.5' : 'justify-center p-1'
					)}
					aria-label={wide ? undefined : $_('common.account_menu')}
					title={wide ? undefined : display}
				>
					<span class="contents" aria-hidden="true"><Avatar user={me} /></span>
					{#if wide}
						<bdi class="min-w-0 truncate font-medium">{display}</bdi>
						<span class="sr-only">, {$_('common.account_menu')}</span>
					{/if}
				</button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content {align} {side} class="w-48">
			<DropdownMenu.Label class="truncate"><bdi>{display}</bdi></DropdownMenu.Label>
			<DropdownMenu.Separator />
			<DropdownMenu.Item onSelect={() => goto(href(userUrl(me) as `/${string}`))}>
				<UserIcon />
				{$_('common.profile')}
			</DropdownMenu.Item>
			{#if area === 'admin'}
				<DropdownMenu.Item onSelect={() => goto(href('/'))}>
					<MessagesSquareIcon />
					{$_('common.forum')}
				</DropdownMenu.Item>
			{:else if session.access.moderatesAny}
				<DropdownMenu.Item onSelect={() => goto(adminHref)}>
					<ShieldIcon />
					{$_('common.admin')}
				</DropdownMenu.Item>
			{/if}
			<DropdownMenu.Separator />
			<DropdownMenu.Item onSelect={signOut}>
				<LogOutIcon class="rtl:-scale-x-100" />
				{$_('common.sign_out')}
			</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
{/if}
