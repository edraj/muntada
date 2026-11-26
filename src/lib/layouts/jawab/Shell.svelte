<!--
  Jawab's shell for every public page (spec §7.1): the header (the lists in it, a row under it
  below 768px), the content in a 1440px box with the right column beside it from 1100px (below it
  otherwise) on list pages only, and the slim footer, which holds Prefs. Thread pages own their
  right column. Props: ShellProps (children, active, onsearch); `active` is Saha's side column
  data and unused here.
  The 1100px breakpoint is written in rem (68.75rem), as Saha's shell does.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { forum } from '$lib/state/forum.svelte';
	import { sideFor } from '../shape';
	import type { ShellProps } from '../types';
	import Footer from './Footer.svelte';
	import Header from './Header.svelte';
	import SideColumn from './SideColumn.svelte';

	let { children, onsearch }: ShellProps = $props();

	const side = $derived(sideFor(page.url.pathname, forum.settings));
</script>

<div class="flex min-h-dvh flex-col bg-background">
	<Header {onsearch} />
	<div
		class={[
			'mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-x-6 gap-y-4 px-(--shell-px) py-6 [--shell-px:--spacing(4)]',
			side && 'min-[68.75rem]:grid-cols-[minmax(0,1fr)_18rem]'
		]}
	>
		<!-- `--shell-px`: the content's side padding, which a full-width strip (ThreadTopBar) undoes -->
		<main id="main" class="min-w-0">
			{@render children()}
		</main>
		{#if side}
			<div><SideColumn /></div>
		{/if}
	</div>
	<Footer />
</div>
