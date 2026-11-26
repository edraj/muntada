<!--
  Classic's shell for every public page (spec §6.5): the header, the navigation band, the
  breadcrumb, the content in a 1440px box, and the footer. No rail and no tab bar: the band does
  that job, and scrolls sideways on phones. Props: ShellProps (children, active, onsearch);
  `active` is Saha's side column data and unused here.
-->
<script lang="ts">
	import type { ShellProps } from '../types';
	import Breadcrumb from './Breadcrumb.svelte';
	import Footer from './Footer.svelte';
	import Header from './Header.svelte';
	import NavBand from './NavBand.svelte';

	let { children, onsearch }: ShellProps = $props();
</script>

<div class="flex min-h-dvh flex-col bg-background">
	<Header {onsearch} />
	<NavBand />
	<Breadcrumb />
	<!-- `--shell-px`: the content's side padding, which a full-width strip (ThreadTopBar) undoes -->
	<main
		id="main"
		class="mx-auto w-full max-w-[1440px] min-w-0 flex-1 px-(--shell-px) py-6 [--shell-px:--spacing(4)]"
	>
		{@render children()}
	</main>
	<Footer />
</div>
