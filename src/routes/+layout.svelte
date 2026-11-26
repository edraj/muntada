<script lang="ts">
	import '../app.css';
	import { onMount, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import {
		browserColorProbe,
		buildManifest,
		iconType,
		ManifestLink,
		normaliseColor,
		publicPayloadUrl,
		usableIcon,
		type AppIcon
	} from '$lib/app/manifest';
	import AnnouncementBar from '$lib/components/shell/AnnouncementBar.svelte';
	import PageSkeleton from '$lib/components/shell/PageSkeleton.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Toaster } from '$lib/components/ui/sonner';
	import { boot } from '$lib/boot';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import SeoHead from '$lib/seo/SeoHead.svelte';
	import { removeSnapshot } from '$lib/seo/snapshot';
	import { forum } from '$lib/state/forum.svelte';
	import { installSpoilers, SPOILER_LABEL_ID } from '$lib/spoilers';
	import { installVideoEmbeds, VIDEO_PLAY_LABEL_ID, VIDEO_TITLE_LABEL_ID } from '$lib/embeds';
	import { presence } from '$lib/state/presence.svelte';
	import { session } from '$lib/state/session.svelte';
	import { visits } from '$lib/state/visits.svelte';
	import { applyStoredColorScheme, applyTheme, scheme } from '$lib/theme/css';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// A snapshot the server served for crawlers (scripts/seo) goes before anything is drawn: the
	// app's page and head replace it (SeoHead).
	removeSnapshot(document);

	let phase = $state<'booting' | 'ready' | 'failed'>('booting');

	// The back office and the setup wizard have no announcement bar (the admin's card previews it).
	const NO_ANNOUNCEMENT = /^\/(admin|setup)(\/|$)/;

	// Pages reachable without reading rights (require-login) and before install (/setup). The Rules
	// and About pages too (visitors read /settings, where they are): sign-up links to the rules.
	const OPEN_ROUTES = /^\/(login|register|reset|setup|rules|about)(\/|$)/;

	// $lib/boot: config → dmart → session.restore() → forum.load() → i18n and the layouts in use
	// (R16: restore first).
	async function start(): Promise<void> {
		phase = 'booting';
		phase = await boot();
	}

	onMount(() => {
		applyStoredColorScheme();
		void start();
	});

	// Every rendered post's spoilers, in either layout and on profiles: one delegated listener.
	onMount(() => installSpoilers(document));
	// Every rendered post's video cards (embeds.ts): one delegated listener plays them.
	onMount(() => installVideoEmbeds(document));

	$effect(() => {
		if (forum.settings) applyTheme(forum.settings.theme);
	});

	// Plain values in: the profile not being loaded yet (null) must never remove the record.
	$effect(() => {
		presence.sync({
			user: session.user?.shortname ?? null,
			enabled: forum.settings?.features.online === true,
			shown: session.profile ? session.profile.show_online : null
		});
	});

	// What you missed (round 3): a member's visits, kept in this browser (state/visits.svelte.ts).
	$effect(() => {
		const member = session.isMember ? (session.user?.shortname ?? null) : null;
		untrack(() => visits.sync(member));
	});

	// dmart has no timer: an admin's page load lifts the suspensions whose end has passed (at most
	// once every few minutes per browser; feature 7).
	$effect(() => {
		if (phase !== 'ready' || !session.isAdmin || !forum.settings) return;
		const known = forum.settings.custom_roles.map((r) => r.key);
		void import('$lib/forum/suspensions').then((m) => m.maybeSweep(known));
		// members a moderator's approvals made ready to be trusted (feature 8)
		const settings = forum.settings;
		void import('$lib/forum/queue').then((m) =>
			m.maybeTrustSweep(known, m.queueSetting(settings).posts)
		);
	});

	const title = $derived(forum.settings ? pickText(forum.settings.name, i18n.locale) : '');

	// Install as an app. The icon is the app icon, else the logo, measured at the URL the page
	// already shows (so the browser reuses its cached image: no extra request), while the manifest
	// names the public URL, so the installed app needs no session. Without a usable icon there is
	// no manifest (the forum is not installable).
	const iconUrl = $derived(forum.appIcon ?? forum.logo ?? null);
	let measured = $state<{ url: string; width: number; height: number } | null>(null);
	$effect(() => {
		const url = iconUrl;
		if (!url) return;
		const img = new Image();
		img.onload = () => {
			measured = { url, width: img.naturalWidth, height: img.naturalHeight };
		};
		img.src = url;
		return () => {
			img.onload = null;
		};
	});
	const appIcon = $derived.by((): AppIcon | null => {
		const m = measured;
		if (!m || m.url !== iconUrl || !usableIcon(m.width, m.height)) return null;
		const url = publicPayloadUrl(m.url);
		return { url, width: m.width, height: m.height, type: iconType(url) };
	});
	// The theme's backgrounds as plain rgb() (stored tokens may be any CSS colour), or null.
	const themeColor = $derived.by(() => {
		const t = forum.settings?.theme;
		return {
			light: t ? normaliseColor(t.light.background, browserColorProbe) : null,
			dark: t ? normaliseColor(t.dark.background, browserColorProbe) : null
		};
	});

	const manifestLink = new ManifestLink();
	onMount(() => () => manifestLink.destroy());
	$effect(() => {
		manifestLink.set(
			title
				? buildManifest({
						name: title,
						lang: i18n.locale,
						origin: location.origin,
						color: themeColor.light,
						icon: appIcon
					})
				: null
		);
	});

	const redirect = $derived.by((): `/${string}` | null => {
		if (phase !== 'ready') return null;
		const path = page.url.pathname;
		if (forum.installed === false && !/^\/setup(\/|$)/.test(path)) return '/setup';
		if (
			forum.installed &&
			forum.settings?.access.require_login_to_read &&
			!session.user &&
			!OPEN_ROUTES.test(path)
		) {
			return `/login?next=${encodeURIComponent(path + page.url.search)}`;
		}
		return null;
	});

	$effect(() => {
		if (redirect) void goto(href(redirect), { replaceState: true });
	});

	// Toasts clear the public phone tab bar (under 768px; not on /admin, /setup or the sign-in
	// pages): 57px + 16px.
	const phone = new MediaQuery('width < 48rem');
	const overTabBar = $derived(
		phone.current &&
			!page.error &&
			!/^\/(admin|setup|login|register|reset)(\/|$)/.test(page.url.pathname)
	);
	const toastOffset = { bottom: 'calc(3.5rem + 1px + 1rem + env(safe-area-inset-bottom))' };
</script>

<SeoHead ready={phase === 'ready'} />

<svelte:head>
	<link rel="icon" href={forum.favicon ?? 'data:,'} />
	{#if themeColor.light}
		<meta name="theme-color" media="(prefers-color-scheme: light)" content={themeColor.light} />
	{/if}
	{#if themeColor.dark}
		<meta name="theme-color" media="(prefers-color-scheme: dark)" content={themeColor.dark} />
	{/if}
	{#if appIcon}
		<link rel="apple-touch-icon" href={appIcon.url} />
		<meta name="apple-mobile-web-app-title" content={title} />
	{/if}
</svelte:head>

{#if phase === 'booting' || redirect}
	<PageSkeleton />
{:else if phase === 'failed'}
	<main id="main" class="flex min-h-dvh items-center justify-center p-4">
		<div
			class="flex w-full max-w-[26rem] flex-col items-center gap-4 rounded-[10px] border border-border bg-card p-8 text-center"
			role="alert"
		>
			<h1 class="text-[22px] leading-tight font-semibold">{$_('common.error')}</h1>
			<p class="text-sm text-muted-foreground">{$_('common.error_offline')}</p>
			<Button onclick={start}>{$_('common.retry')}</Button>
		</div>
	</main>
{:else}
	<a
		href="#main"
		class="sr-only rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50"
	>
		{$_('common.skip_to_content')}
	</a>
	<!-- the name of every covered spoiler (aria-labelledby): rendered posts hold no language -->
	<span id={SPOILER_LABEL_ID} hidden>{$_('post.spoiler_label')}</span>
	<!-- the video cards' Play buttons and players (embeds.ts) are named from these the same way -->
	<span id={VIDEO_PLAY_LABEL_ID} hidden>{$_('embeds.play')}</span>
	<span id={VIDEO_TITLE_LABEL_ID} hidden>{$_('embeds.player')}</span>
	{#if !NO_ANNOUNCEMENT.test(page.url.pathname)}
		<AnnouncementBar />
	{/if}
	{@render children()}
{/if}

<Toaster
	theme={scheme.dark ? 'dark' : 'light'}
	dir={i18n.dir}
	position={i18n.dir === 'rtl' ? 'bottom-left' : 'bottom-right'}
	offset={overTabBar ? toastOffset : undefined}
	mobileOffset={overTabBar ? toastOffset : undefined}
/>
