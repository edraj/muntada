<!--
  The public shell's owner: it draws the page through the current layout's Shell (the rail, tab bar
  and main column of Default's Daftar shell, spec §6.1). It also owns the global shortcuts (`/`
  search, `n` new thread for members, `?` help), Active today's counts, and the snapshot
  of the layout a page uses, taken as it mounts (before its first render), once when the settings
  first load, and at each navigation to another page (a new pathname), with the preloading of
  that page's layouts.
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { afterNavigate, goto, onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { loadPartsFor } from '$lib/components/post/memberParts.svelte';
	import PageSkeleton from '$lib/components/shell/PageSkeleton.svelte';
	import ShortcutsOverlay from '$lib/components/shell/ShortcutsOverlay.svelte';
	import { activeToday, COUNTS_MAX_AGE_MS, COUNTS_MIN_INTERVAL_MS } from '$lib/forum/lists';
	import { shortcutHelp, useShortcuts } from '$lib/keyboard.svelte';
	import { pageLayout, snapshotLayout } from '$lib/layouts/current.svelte';
	import { PRELOAD_BOUND_MS, preloadLayouts, within } from '$lib/layouts/registry.svelte';
	import { layoutsForPage } from '$lib/layouts/resolve';
	import { shellParts } from '$lib/layouts/shellParts';
	import { href, navAt } from '$lib/nav';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const settings = $derived(forum.settings);
	/** What Active today queries: the readable tiers, plus the categories custom roles read. */
	const scopes = $derived(settings ? session.access.scopes : []);
	const scopeKey = $derived(scopes.join(','));
	const at = $derived(navAt(page.url.pathname, settings));
	// The page's layout is snapshotted as the layout mounts, before its first render, so the shell
	// and the page draw in the forum's layout from the start (an onMount would come after the
	// first render: the shell and the page would mount in the previous snapshot's, then again).
	snapshotLayout(forum.settings, forum.categories);
	const parts = $derived(shellParts(pageLayout.shell));

	// Active today, for Saha's side column (the only shell that shows it; the others ask nothing).
	// Asked for again on every navigation: cached() serves its copy and refetches only data older
	// than COUNTS_MAX_AGE_MS; writes and live events refetch it at most once a minute.
	const countsOpts = { maxAgeMs: COUNTS_MAX_AGE_MS, minIntervalMs: COUNTS_MIN_INTERVAL_MS };
	const active = $derived.by(() => {
		void page.url.pathname;
		if (!scopes.length || pageLayout.shell !== 'saha') return null;
		const sc = scopes;
		const day = new Date().toDateString(); // "today" turns over at local midnight
		return cached(
			`shell:active:${scopeKey}:${day}`,
			[...sc],
			() => activeToday(sc, new Date()),
			countsOpts
		);
	});

	const searchInput = () =>
		document.querySelector<HTMLInputElement>('form[role="search"] input[type="search"]');

	/** Focuses the search field of the page, or opens the search page and focuses its field. */
	async function openSearch() {
		if (!searchInput()) {
			await goto(href('/search'));
			await tick();
		}
		const input = searchInput();
		input?.focus();
		input?.select();
	}

	function newThread() {
		const cat = at && 'category' in at ? at.category : null;
		void goto(href(cat ? `/new?category=${encodeURIComponent(cat)}` : '/new'));
	}

	// The layout a page uses is fixed at mount (above), at each navigation, and once when the
	// settings first load. A navigation that stays on the page (the same pathname: a timeline
	// jump's `#post`, a `?page=`) keeps it, so a live layout change never remounts the view under
	// an unsent reply.
	// Before a navigation to another page swaps it in, the destination's layouts are loaded (the
	// forum's, for the shell, and its category's), from the settings and categories the snapshot
	// will take: SvelteKit awaits this once the destination's code, and so its surface's lookup,
	// is in. Boot loaded the layouts in use for the surfaces in by then, so this waits only for a
	// surface opened for the first time, or a layout switched on live. A stalled chunk holds the
	// navigation for PRELOAD_BOUND_MS at most: the pages' neutral skeletons cover the rest.
	onNavigate(({ from, to }) => {
		if (!to?.route.id?.startsWith('/(front)')) return;
		if (from && from.url.pathname === to.url.pathname) return;
		const cat = to.params?.cat ?? null;
		return within(
			preloadLayouts(layoutsForPage(forum.settings, cat, forum.categories)),
			PRELOAD_BOUND_MS
		);
	});
	afterNavigate(({ from, to }) => {
		if (from && to && from.url.pathname === to.url.pathname) return;
		snapshotLayout(forum.settings, forum.categories);
	});
	let booted = false;
	$effect(() => {
		if (!forum.settings || booted) return;
		booted = true;
		snapshotLayout(forum.settings, forum.categories);
	});

	onMount(() =>
		useShortcuts({
			search: () => void openSearch(),
			help: () => (shortcutHelp.open = !shortcutHelp.open)
		})
	);

	// `n` exists for members only, so for visitors the key does nothing and is not swallowed.
	$effect(() => {
		if (session.isMember) return useShortcuts({ new: newThread });
	});

	// The thread page's member and moderator parts (memberParts) load once a session exists, so
	// they are in before a thread renders; asked again on each navigation, so a failed load retries.
	$effect(() => {
		void page.url.pathname;
		loadPartsFor(session);
	});
</script>

{#if parts}
	<parts.Shell active={active?.data} onsearch={openSearch}>
		{#if session.suspended && session.user}
			<!-- a suspended member's banner (feature 7): until when, and why; loaded only for them -->
			{#await import('$lib/components/moderation/SuspendedBanner.svelte') then banner}
				<banner.default user={session.user.shortname} />
			{/await}
		{/if}
		{@render children()}
	</parts.Shell>
{:else}
	<!-- The shell's layout is still loading (boot loads it first, so this is rare): the boot
	     skeleton, and not the page yet, so the page mounts once, inside its shell. -->
	<PageSkeleton />
{/if}

<ShortcutsOverlay />
