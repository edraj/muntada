<!--
  The phone tab bar (spec §6.1), fixed to the bottom under 768px: Latest, Search, Notifications
  and You for members; Latest, Search and Sign in for visitors. Notifications carries its count.
  "You" opens the account menu, which also holds the language and light/dark switches.
  Notifications shows only when the forum has them on; its badge reads the notifications store,
  which the rail's bell keeps live (the rail stays mounted, hidden).
  Props: onsearch (focuses or opens search).
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import BellIcon from '@lucide/svelte/icons/bell';
	import HistoryIcon from '@lucide/svelte/icons/history';
	import LanguagesIcon from '@lucide/svelte/icons/languages';
	import LogInIcon from '@lucide/svelte/icons/log-in';
	import LogOutIcon from '@lucide/svelte/icons/log-out';
	import Rows3Icon from '@lucide/svelte/icons/rows-3';
	import SearchIcon from '@lucide/svelte/icons/search';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import UserIcon from '@lucide/svelte/icons/user';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { formatCount } from '$lib/forum/lists';
	import { cachedProfile } from '$lib/forum/profiles';
	import { i18n, setLocale } from '$lib/i18n';
	import { userUrl } from '$lib/model/paths';
	import {
		MEMBER_MENU_LABELS,
		MEMBER_MENU_URLS,
		href,
		listUrl,
		loginUrl,
		memberMenuLinks,
		navAt,
		type MemberMenuLink
	} from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { notifications } from '$lib/state/notifications.svelte';
	import { session } from '$lib/state/session.svelte';
	import { scheme, setColorScheme, type ColorScheme } from '$lib/theme/css';

	interface Props {
		onsearch: () => void;
	}

	let { onsearch }: Props = $props();

	const settings = $derived(forum.settings);
	const path = $derived(page.url.pathname);
	const at = $derived(navAt(path, settings));
	const bell = $derived(session.isMember && !!settings?.features.notifications);
	const inbox = $derived(notifications.unread);
	const mine = $derived(session.user ? cachedProfile(session.user.shortname) : null);
	const adminHref = $derived(session.isAdmin ? href('/admin') : href('/admin/moderation'));
	const other = $derived(i18n.locale === 'ar' ? 'en' : 'ar');
	const MEMBER_MENU_ICONS: Record<MemberMenuLink, typeof HistoryIcon> = { missed: HistoryIcon };
	const memberLinks = $derived(memberMenuLinks({ member: session.isMember }));

	const onLatest = $derived(at !== null && 'list' in at && at.list === 'latest');
	const current = (yes: boolean) => (yes ? ('page' as const) : undefined);

	function search(e: MouseEvent) {
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		onsearch();
	}

	async function signOut() {
		await session.signOut();
		await goto(href('/'));
	}

	const tab =
		'flex min-h-14 w-full flex-col items-center justify-center gap-1 px-1 text-[11px] leading-none text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset aria-[current=page]:font-semibold aria-[current=page]:text-foreground';
	const badge =
		'absolute -end-2.5 -top-1.5 h-4 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums';
</script>

<nav
	aria-label={$_('shell.tabs')}
	class="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
	data-testid="tab-bar"
>
	<ul class="grid auto-cols-fr grid-flow-col">
		<li>
			<a href={href(listUrl('latest', settings))} aria-current={current(onLatest)} class={tab}>
				<Rows3Icon class="size-5" aria-hidden="true" />
				<span>{$_('shell.list_latest')}</span>
			</a>
		</li>

		<li>
			<a
				href={href('/search')}
				onclick={search}
				aria-current={current(path === '/search')}
				aria-keyshortcuts="/"
				class={tab}
			>
				<SearchIcon class="size-5" aria-hidden="true" />
				<span>{$_('common.search')}</span>
			</a>
		</li>

		{#if bell}
			<li>
				<a
					href={href('/notifications')}
					aria-current={current(path === '/notifications')}
					class={tab}
					data-testid="tab-notifications"
				>
					<span class="relative">
						<BellIcon class="size-5" aria-hidden="true" />
						{#if inbox > 0}
							<span class={badge} aria-hidden="true">{formatCount(inbox)}</span>
						{/if}
					</span>
					<span>{$_('shell.notifications')}</span>
					{#if inbox > 0}
						<span class="sr-only"
							>, {$_('shell.unread_count', {
								values: { count: inbox, n: formatCount(inbox) }
							})}</span
						>
					{/if}
				</a>
			</li>
		{/if}

		{#if session.user}
			{@const me = session.user.shortname}
			{@const display = mine?.data?.displayname || session.profile?.displayname || me}
			<li>
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<button {...props} type="button" class={tab}>
								<span aria-hidden="true"><Avatar user={me} size="sm" class="size-5" /></span>
								<span>{$_('shell.you')}</span>
							</button>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" side="top" class="w-56">
						<DropdownMenu.Label class="truncate"><bdi>{display}</bdi></DropdownMenu.Label>
						<DropdownMenu.Separator />
						<DropdownMenu.Item onSelect={() => goto(href(userUrl(me) as `/${string}`))}>
							<UserIcon />
							{$_('common.profile')}
						</DropdownMenu.Item>
						{#each memberLinks as link (link)}
							{@const Icon = MEMBER_MENU_ICONS[link]}
							<DropdownMenu.Item
								onSelect={() => goto(href(MEMBER_MENU_URLS[link]))}
								data-testid="menu-{link}"
							>
								<Icon />
								{$_(MEMBER_MENU_LABELS[link])}
							</DropdownMenu.Item>
						{/each}
						{#if session.access.moderatesAny}
							<DropdownMenu.Item onSelect={() => goto(adminHref)}>
								<ShieldIcon />
								{$_('common.admin')}
							</DropdownMenu.Item>
						{/if}
						<DropdownMenu.Separator />
						<DropdownMenu.Item onSelect={() => setLocale(other)} data-testid="menu-locale-toggle">
							<LanguagesIcon />
							<span lang={other}
								>{other === 'en' ? $_('common.locale_en') : $_('common.locale_ar')}</span
							>
						</DropdownMenu.Item>
						<DropdownMenu.Group>
							<DropdownMenu.GroupHeading>{$_('common.theme_toggle')}</DropdownMenu.GroupHeading>
							<DropdownMenu.RadioGroup
								value={scheme.mode}
								onValueChange={(v) => setColorScheme(v as ColorScheme)}
							>
								<DropdownMenu.RadioItem value="light"
									>{$_('common.theme_light')}</DropdownMenu.RadioItem
								>
								<DropdownMenu.RadioItem value="dark"
									>{$_('common.theme_dark')}</DropdownMenu.RadioItem
								>
								<DropdownMenu.RadioItem value="system"
									>{$_('common.theme_system')}</DropdownMenu.RadioItem
								>
							</DropdownMenu.RadioGroup>
						</DropdownMenu.Group>
						<DropdownMenu.Separator />
						<DropdownMenu.Item onSelect={signOut}>
							<LogOutIcon class="rtl:-scale-x-100" />
							{$_('common.sign_out')}
						</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</li>
		{:else}
			<li>
				<a href={href(loginUrl(path, page.url.search))} class={tab}>
					<LogInIcon class="size-5 rtl:-scale-x-100" aria-hidden="true" />
					<span>{$_('common.sign_in')}</span>
				</a>
			</li>
		{/if}
	</ul>
</nav>
