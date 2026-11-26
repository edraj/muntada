<!--
  The forum's Rules and About pages as a footer's links (nav.ts forumPageLinks: only the written
  ones), for the layouts with a footer (Classic, Jawab); the others list them in their menus.
  Nothing when neither is written. Props: class? (added to the nav's own).
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { PAGE_LINK_LABELS, PAGE_URLS, forumPageLinks, href, pageAt } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';

	let { class: className }: { class?: string } = $props();

	const links = $derived(forumPageLinks(forum.settings));
	const onPage = $derived(pageAt(page.url.pathname));
</script>

{#if links.length}
	<nav aria-label={$_('sitepages.nav')} class={cn('text-sm', className)}>
		<ul class="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0">
			{#each links as k (k)}
				<li>
					<a
						href={href(PAGE_URLS[k])}
						aria-current={onPage === k ? 'page' : undefined}
						class="inline-flex min-h-8 items-center rounded-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:font-medium aria-[current=page]:text-foreground"
						data-testid="nav-{k}"
					>
						{$_(PAGE_LINK_LABELS[k])}
					</a>
				</li>
			{/each}
		</ul>
	</nav>
{/if}
