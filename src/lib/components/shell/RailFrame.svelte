<!--
  The frame both rails share (spec §6.1): a placeholder holding the rail's width in the page row,
  and the rail itself pinned to the start edge at full height, under the announcement bar while
  it shows (236px from 1024px; from 768 to
  1023px a 64px icon rail with its expand/collapse toggle, expanding over the page). Wide, it
  opens with the forum's logo or name, linking home. Hidden under 768px, but mounted.
  Props: fold (from useRailFold), label (the nav landmark's name), testid, sub? (snippet under
  the logo or name, wide only), children (the rest of the rail).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import PanelLeftCloseIcon from '@lucide/svelte/icons/panel-left-close';
	import PanelLeftOpenIcon from '@lucide/svelte/icons/panel-left-open';
	import { Button } from '$lib/components/ui/button';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import type { RailFold } from './railFold.svelte';

	interface Props {
		fold: RailFold;
		label: string;
		testid: string;
		sub?: Snippet;
		children: Snippet;
	}

	let { fold, label, testid, sub, children }: Props = $props();

	const name = $derived(forum.settings ? pickText(forum.settings.name, i18n.locale) : '');
</script>

<svelte:window onpointerdown={fold.onpointerdown} />

<div class="hidden w-16 shrink-0 md:block lg:w-[236px]">
	<nav
		bind:this={fold.nav}
		aria-label={label}
		class={cn(
			// under the announcement bar while it is on screen (AnnouncementBar sets the offset)
			'fixed start-0 top-[var(--announce-top,0px)] bottom-0 z-40 flex flex-col border-e border-border bg-background',
			fold.wide ? 'w-[236px] gap-5 px-4 py-5' : 'w-16 items-center gap-4 px-2 py-4',
			fold.overlay && 'shadow-xl'
		)}
		data-testid={testid}
	>
		{#if !fold.desktop}
			<Button
				bind:ref={fold.toggle}
				variant="ghost"
				size="icon-lg"
				class={cn('shrink-0 rounded-lg hover:bg-card', fold.wide && 'self-start')}
				aria-expanded={fold.expanded}
				aria-label={fold.expanded ? $_('shell.collapse') : $_('shell.expand')}
				title={fold.expanded ? $_('shell.collapse') : $_('shell.expand')}
				onclick={() => (fold.expanded = !fold.expanded)}
			>
				{#if fold.expanded}
					<PanelLeftCloseIcon class="rtl:-scale-x-100" />
				{:else}
					<PanelLeftOpenIcon class="rtl:-scale-x-100" />
				{/if}
			</Button>
		{/if}

		{#if fold.wide}
			<div class="flex min-w-0 shrink-0 flex-col gap-1">
				<a
					href={href('/')}
					class="flex min-h-8 min-w-0 items-center px-2 text-[17px] font-semibold text-foreground"
				>
					{#if forum.logo}
						<img src={forum.logo} alt={name} class="max-h-9 max-w-full object-contain" />
					{:else}
						<bdi class="truncate">{name}</bdi>
					{/if}
				</a>
				{@render sub?.()}
			</div>
		{/if}

		{@render children()}
	</nav>
</div>
