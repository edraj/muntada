<!--
  Saha's shell for every public page (spec §6.1): the header bar; the navigation (a left column
  from 768px up, a sideways-scrolling tab row under the header below it); the content; and the
  side column (beside the content from 1100px, below it otherwise). Props: ShellProps (children,
  active, onsearch).
  The 1100px breakpoint is written in rem (68.75rem): Tailwind puts a px breakpoint's rules
  before the rem theme ones (`md:`), so `md:` would win over it on the same property.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { forum } from '$lib/state/forum.svelte';
	import { sideFor } from '../shape';
	import type { ShellProps } from '../types';
	import Header from './Header.svelte';
	import ListNav from './ListNav.svelte';
	import SideColumn from './SideColumn.svelte';

	let { children, active, onsearch }: ShellProps = $props();

	const side = $derived(sideFor(page.url.pathname, forum.settings));
</script>

<div class="flex min-h-dvh flex-col bg-background">
	<Header {onsearch} />
	<div
		class={[
			'mx-auto grid w-full max-w-[1680px] flex-1 grid-cols-1 gap-x-6 gap-y-4 px-0 md:grid-cols-[13rem_minmax(0,1fr)] md:px-4 md:py-6',
			side && 'min-[68.75rem]:grid-cols-[13rem_minmax(0,1fr)_19rem]'
		]}
	>
		<div class="md:row-span-2 min-[68.75rem]:row-span-1">
			<ListNav />
		</div>
		<!-- `--shell-px`: the content's side padding, which a full-width strip (ThreadTopBar) undoes -->
		<main
			id="main"
			class="min-w-0 px-(--shell-px) py-4 [--shell-px:--spacing(4)] md:p-0 md:[--shell-px:0px]"
		>
			{@render children()}
		</main>
		{#if side}
			<div
				class="px-4 pb-6 md:col-start-2 md:px-0 min-[68.75rem]:col-start-3 min-[68.75rem]:row-start-1 min-[68.75rem]:pb-0"
			>
				<SideColumn {side} {active} />
			</div>
		{/if}
	</div>
</div>
