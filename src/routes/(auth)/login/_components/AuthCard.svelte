<!--
  The Daftar pane the sign-in, registration and reset screens share, in the form column of the
  (auth) layout: a white panel with a 10px radius and a rule border, on the paper background.
  Props: title (translated; rendered as the page's h1), intro?, children, footer? (under the pane).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		intro,
		children,
		footer
	}: { title: string; intro?: string; children: Snippet; footer?: Snippet } = $props();
</script>

<div class="mx-auto flex w-full max-w-[26rem] flex-col gap-4 px-4 py-8 md:py-12">
	<section class="flex flex-col gap-5 rounded-[10px] border border-border bg-card p-6 sm:p-8">
		<header class="flex flex-col gap-1.5">
			<h1 class="text-[22px] leading-tight font-semibold text-foreground">{title}</h1>
			{#if intro}
				<p class="text-sm text-muted-foreground">{intro}</p>
			{/if}
		</header>
		<div class="flex flex-col gap-4">
			{@render children()}
		</div>
	</section>
	{#if footer}
		<div
			class="flex flex-wrap items-center justify-center gap-x-1 text-center text-sm text-muted-foreground"
		>
			{@render footer()}
		</div>
	{/if}
</div>
