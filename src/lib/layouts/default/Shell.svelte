<!--
  Default's shell for every public page (spec §6.1): the rail from 768px up; on phones the tab
  bar and a slim top row (the list switcher on list pages, and for visitors, who have no "You"
  menu, the language and light/dark switches on every page); and the main column filling the rest
  of the width. Props: ShellProps (children, onsearch; `active` is Saha's and unused here).
-->
<script lang="ts">
	import { page } from '$app/state';
	import ListSwitcher from '$lib/components/shell/ListSwitcher.svelte';
	import Prefs from '$lib/components/shell/Prefs.svelte';
	import Rail from '$lib/components/shell/Rail.svelte';
	import TabBar from '$lib/components/shell/TabBar.svelte';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { href, navAt } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import type { ShellProps } from '../types';

	let { children, onsearch }: ShellProps = $props();

	const settings = $derived(forum.settings);
	const at = $derived(navAt(page.url.pathname, settings));
	const name = $derived(settings ? pickText(settings.name, i18n.locale) : '');
	// On phones: the list switcher on list pages; visitors also get the switches everywhere.
	const topRow = $derived(at !== null || !session.user);
</script>

<div class="flex min-h-dvh">
	<Rail {onsearch} />
	<!-- `--bar-room`: the tab bar's height on phones, which a toolbar stuck to the bottom clears -->
	<main
		id="main"
		class="min-w-0 flex-1 bg-card pb-[calc(3.5rem+1px+env(safe-area-inset-bottom))] [--bar-room:calc(3.5rem+1px+env(safe-area-inset-bottom))] md:pb-0 md:[--bar-room:0px]"
	>
		{#if topRow}
			<div
				class="flex min-h-13 items-center gap-2 border-b border-border bg-background px-4 py-1.5 md:hidden"
				data-testid="phone-top"
			>
				{#if at}
					<ListSwitcher {at} />
				{:else}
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
				{/if}
				{#if !session.user}
					<div class="ms-auto shrink-0">
						<Prefs side="bottom" />
					</div>
				{/if}
			</div>
		{/if}
		<!-- `--shell-px`: the content's side padding, which a full-width strip (ThreadTopBar) undoes -->
		<div class="px-(--shell-px) py-6 [--shell-px:--spacing(4)] md:[--shell-px:--spacing(8)]">
			{@render children()}
		</div>
	</main>
	<TabBar {onsearch} />
</div>
