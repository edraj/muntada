<!--
  The Daftar error and 404 pane: status, a plain message and a link back to Latest. Works without
  a session and in both directions (it uses only logical utilities).
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { href } from '$lib/nav';

	const notFound = $derived(page.status === 404);
</script>

<main id="main" class="flex min-h-dvh items-center justify-center bg-background p-4">
	<div
		class="flex w-full max-w-[26rem] flex-col items-center gap-3 rounded-[10px] border border-border bg-card p-8 text-center"
		role="alert"
	>
		<p class="text-5xl font-semibold text-muted-foreground tabular-nums">{page.status}</p>
		<h1 class="text-[22px] leading-tight font-semibold text-foreground">
			{notFound ? $_('pages.not_found_title') : $_('pages.error_title')}
		</h1>
		<p class="text-sm text-muted-foreground">
			{notFound ? $_('pages.not_found_hint') : $_('pages.error_hint')}
		</p>
		<a href={href('/')} class="text-sm font-medium text-primary underline-offset-4 hover:underline">
			{$_('pages.back_to_latest')}
		</a>
	</div>
</main>
