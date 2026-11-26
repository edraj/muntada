<!--
  The back office's rail, in the public rail's frame (spec §6.1): pinned to the start edge, 236px
  from 1024px, a 64px icon rail from 768 to 1023px that expands over the page on demand, hidden
  under 768px (the admin layout's phone rows take over). The forum's logo or name links home; the
  admin links, each with its icon, scroll under the "Administration" heading; at the bottom,
  "Back to forum", the bell, the language and light/dark switches, and the account menu.
  Props: links (the admin links the user may open), isCurrent (whether a link is the current page).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import RailFooter from '$lib/components/shell/RailFooter.svelte';
	import RailFrame from '$lib/components/shell/RailFrame.svelte';
	import { RAIL_ITEM, useRailFold } from '$lib/components/shell/railFold.svelte';
	import { href } from '$lib/nav';
	import { cn } from '$lib/utils';
	import type { AdminLink } from './adminNav';

	interface Props {
		links: AdminLink[];
		isCurrent: (target: string) => boolean;
	}

	let { links, isCurrent }: Props = $props();

	const fold = useRailFold();
	const wide = $derived(fold.wide);
	const row = $derived(cn(RAIL_ITEM, wide ? 'h-9.5 px-2.5' : 'relative size-10 justify-center'));
	const icon = $derived(wide ? 'size-4 shrink-0' : 'size-5');
</script>

<RailFrame {fold} label={$_('common.admin_title')} testid="admin-rail">
	<div class={cn('flex min-h-0 flex-1 flex-col', !wide && 'items-center self-stretch')}>
		{#if wide}
			<p class="mb-1 shrink-0 px-2.5 text-[12.5px] font-semibold text-muted-foreground">
				{$_('common.admin_title')}
			</p>
		{/if}
		<div
			class={cn('-mx-2 min-h-0 flex-1 overflow-y-auto px-2 py-1', !wide && 'self-stretch')}
			data-testid="admin-rail-scroll"
		>
			<ul class={cn('flex flex-col gap-0.5', !wide && 'items-center')}>
				{#each links as link (link.href)}
					{@const label = $_(link.key)}
					<li>
						<a
							href={link.href}
							aria-current={isCurrent(link.href) ? 'page' : undefined}
							class={row}
							title={wide ? undefined : label}
						>
							<link.icon class={icon} aria-hidden="true" />
							<span class={wide ? 'truncate' : 'sr-only'}>{label}</span>
						</a>
					</li>
				{/each}
			</ul>
		</div>
	</div>

	<RailFooter {wide} beside={fold.beside} area="admin">
		{#snippet lead()}
			<a
				href={href('/')}
				class={cn(row, 'text-muted-foreground hover:text-foreground')}
				title={wide ? undefined : $_('common.back_to_forum')}
			>
				<ArrowLeftIcon class={cn(icon, 'rtl:-scale-x-100')} aria-hidden="true" />
				<span class={wide ? 'truncate' : 'sr-only'}>{$_('common.back_to_forum')}</span>
			</a>
		{/snippet}
	</RailFooter>
</RailFrame>
