<!--
  The sign-in pages (/login, /register, /reset) without the public shell: a full-viewport split.
  The start column is the brand panel (the admin's sign-in page title, description and background
  image, else the forum name and tagline; Admin › Settings › Branding), a labelled banner that
  stays in view while the form scrolls. The end column holds the page's form, vertically
  centered, under a top row with "Back to forum" (hidden while the forum needs a sign-in to read)
  and the language and light/dark switches. Under 768px the two stack: a compact brand header
  above the form.
-->
<script lang="ts">
	import { MediaQuery } from 'svelte/reactivity';
	import { _ } from 'svelte-i18n';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import BrandPanel from '$lib/components/auth/BrandPanel.svelte';
	import Prefs from '$lib/components/shell/Prefs.svelte';
	import { pickText } from '$lib/format';
	import { authBrand } from '$lib/forum/authBrand';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const wide = new MediaQuery('min-width: 48rem');
	const settings = $derived(forum.settings);
	const brand = $derived(settings ? authBrand(settings, i18n.locale, forum.logo) : null);
	const name = $derived(settings ? pickText(settings.name, i18n.locale) : '');
	// Visitors of a forum that needs a sign-in to read would only be sent back here.
	const canBrowse = $derived(!settings?.access.require_login_to_read || !!session.user);
</script>

<div class="min-h-dvh bg-background md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
	{#if brand}
		<header
			aria-labelledby="auth-brand-title"
			class="border-b border-border md:sticky md:top-0 md:h-dvh md:border-e md:border-b-0"
		>
			<BrandPanel
				{brand}
				{name}
				background={forum.authBackground}
				compact={!wide.current}
				titleId="auth-brand-title"
			/>
		</header>
	{/if}
	<div class="flex min-w-0 flex-col md:min-h-dvh">
		<div class="flex min-h-14 items-center gap-2 px-4 pt-2 md:px-8 md:pt-5">
			{#if canBrowse}
				<a
					href={href('/')}
					class="-ms-2 inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
				>
					<ArrowLeftIcon class="size-4 rtl:-scale-x-100" aria-hidden="true" />
					{$_('common.back_to_forum')}
				</a>
			{/if}
			<div class="ms-auto">
				<Prefs side="bottom" />
			</div>
		</div>
		<main id="main" class="flex flex-1 flex-col justify-center">
			{@render children()}
		</main>
	</div>
</div>
