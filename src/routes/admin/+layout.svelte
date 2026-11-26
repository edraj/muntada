<!--
  The back office's shell, laid out like the public one (spec §6.1): the admin rail from 768px up
  and the main column filling the rest. On phones (no tab bar here) a slim top row (the forum's
  logo or name, the language and light/dark switches, the account menu) and, under it, the admin
  links in a row that scrolls sideways. Sends visitors to sign in, members who moderate nowhere
  home (after the forum has loaded: a role-only moderator is known by its categories), and moderators to the moderation queue (the only admin page open to them).
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import AdminRail from '$lib/components/admin/AdminRail.svelte';
	import {
		adminGate,
		adminLinksFor,
		isAdminActive,
		revealInRow
	} from '$lib/components/admin/adminNav';
	import AccountMenu from '$lib/components/shell/AccountMenu.svelte';
	import Prefs from '$lib/components/shell/Prefs.svelte';
	import { RAIL_ITEM } from '$lib/components/shell/railFold.svelte';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { addAdminMessages } from '$lib/i18n/admin';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// the back office's own message areas, kept out of the front office's bundle
	addAdminMessages();

	const path = $derived(page.url.pathname.replace(/\/+$/, '') || '/');
	const links = $derived(
		adminLinksFor({ isAdmin: session.isAdmin, moderatesAny: session.access.moderatesAny })
	);
	const isCurrent = (target: string) => isAdminActive(path, target);
	const name = $derived(forum.settings ? pickText(forum.settings.name, i18n.locale) : '');

	const gate = $derived(
		adminGate({
			signedIn: !!session.user,
			isAdmin: session.isAdmin,
			moderatesAny: session.access.moderatesAny,
			forumLoaded: forum.installed === true,
			path
		})
	);
	const redirect = $derived.by((): `/${string}` | null => {
		if (gate === 'login') {
			return `/login?next=${encodeURIComponent(page.url.pathname + page.url.search)}`;
		}
		if (gate === 'home') return '/'; // signed in without staff rights: login would loop
		if (gate === 'moderation') return '/admin/moderation';
		return null;
	});

	$effect(() => {
		if (redirect) void goto(href(redirect), { replaceState: true });
	});

	// On phones the current link is brought into sight in the sideways row (Settings and Theme
	// start off-screen at 375px).
	let row = $state<HTMLElement | null>(null);
	$effect(() => {
		void path;
		const current = row?.querySelector<HTMLElement>('[aria-current="page"]');
		if (row && current) revealInRow(row, current);
	});
</script>

<div class="flex min-h-dvh">
	<AdminRail {links} {isCurrent} />
	<main id="main" class="min-w-0 flex-1 bg-card">
		<div class="border-b border-border bg-background md:hidden" data-testid="admin-phone-top">
			<div class="flex min-h-13 items-center gap-2 px-4 py-1.5">
				<a
					href={href('/')}
					class="flex min-h-10 min-w-0 items-center font-semibold text-foreground"
				>
					{#if forum.logo}
						<img src={forum.logo} alt={name} class="max-h-8 max-w-full object-contain" />
					{:else}
						<bdi class="truncate">{name}</bdi>
					{/if}
				</a>
				<div class="ms-auto flex shrink-0 items-center gap-1">
					<Prefs side="bottom" />
					<AccountMenu side="bottom" align="end" area="admin" />
				</div>
			</div>
			{#if links.length}
				<nav aria-label={$_('common.admin_title')} class="border-t border-border">
					<ul bind:this={row} class="flex gap-1 overflow-x-auto px-4 py-2">
						{#each links as link (link.href)}
							<li class="shrink-0">
								<a
									href={link.href}
									aria-current={isCurrent(link.href) ? 'page' : undefined}
									class={cn(RAIL_ITEM, 'h-9.5 px-2.5 whitespace-nowrap')}
								>
									<link.icon class="size-4 shrink-0" aria-hidden="true" />
									{$_(link.key)}
								</a>
							</li>
						{/each}
					</ul>
				</nav>
			{/if}
		</div>
		<div class="mx-auto w-full max-w-6xl px-4 py-6 md:px-8">
			{#if redirect || gate === 'wait'}
				<div aria-busy="true">
					<Skeleton class="h-7 w-48" />
				</div>
			{:else}
				{@render children()}
			{/if}
		</div>
	</main>
</div>
