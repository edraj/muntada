<!--
  Classic's breadcrumb under the band: forum › section › category. The section is plain text (no
  page of its own); the last crumb is plain text and `aria-current="page"` when it is the page
  itself (`crumbsArePage`: home, a list, a category); elsewhere it stays a link (a thread's
  category; the forum on search, New thread or a profile). On phones each link is 44px tall.
  Props: none (reads the page).
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import ChevronIcon from '@lucide/svelte/icons/chevron-right';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { crumbsArePage, crumbsFor } from './crumbs';

	const crumbs = $derived(
		forum.settings
			? crumbsFor(page.url.pathname, forum.settings, forum.categories, i18n.locale)
			: []
	);
	const current = $derived(
		!!forum.settings && crumbsArePage(page.url.pathname, forum.settings, crumbs)
	);
</script>

<nav aria-label={$_('classic.shell.breadcrumb')} class="border-b border-border bg-card">
	<ol
		class="mx-auto flex min-h-11 max-w-[1440px] flex-wrap items-center gap-x-1.5 px-4 text-sm md:min-h-0 md:gap-y-1.5 md:py-2"
	>
		{#each crumbs as c, i (i)}
			{@const last = i === crumbs.length - 1}
			<li class="flex items-center gap-1.5">
				{#if i > 0}
					<ChevronIcon class="size-3.5 text-muted-foreground rtl:-scale-x-100" aria-hidden="true" />
				{/if}
				{#if c.href && !(last && current)}
					<a
						href={href(c.href)}
						class="inline-flex min-h-11 items-center rounded-sm text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-0"
						><bdi>{c.label}</bdi></a
					>
				{:else}
					<span
						class={last ? 'font-medium text-foreground' : 'text-muted-foreground'}
						aria-current={last && current ? 'page' : undefined}><bdi>{c.label}</bdi></span
					>
				{/if}
			</li>
		{/each}
	</ol>
</nav>
