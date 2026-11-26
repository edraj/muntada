<!--
  The page's head, for every route and every layout (the root layout draws it): the title
  ("Thread · Category · Forum"), description, canonical URL, robots, Open Graph and Twitter tags
  and JSON-LD, from the route, the forum and what the page published (useSeo). The one owner of
  the title: pages publish, they never set document.title themselves.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { publicPayloadUrl } from '$lib/app/manifest';
	import { i18n } from '$lib/i18n';
	import { forum } from '$lib/state/forum.svelte';
	import { jsonLdScript } from './head';
	import { seoPage } from './page.svelte';
	import { routeHead, type Translate } from './route';

	/** The app's strings are loaded (boot is done): until then the title is the forum's name. */
	let { ready }: { ready: boolean } = $props();

	/** The forum's icon or logo, at its public URL (a member's page shows the managed one). */
	const image = $derived.by(() => {
		const url = forum.appIcon ?? forum.logo;
		if (!url) return null;
		try {
			return new URL(publicPayloadUrl(url), location.origin).href;
		} catch {
			return null;
		}
	});

	const translate: Translate = (key, values) => $_(key, values ? { values } : undefined);

	const head = $derived(
		routeHead({
			origin: location.origin,
			path: page.url.pathname,
			routeId: page.route.id,
			params: page.params,
			error: !!page.error,
			locale: i18n.locale,
			settings: forum.settings,
			categories: forum.categories,
			image,
			page: seoPage.current,
			// called while the head is worked out, so it follows a language switch
			t: ready ? translate : null
		})
	);
	const ld = $derived(head?.jsonLd.map((x) => jsonLdScript(x)) ?? []);
</script>

<svelte:head>
	{#if head}
		<title>{head.title}</title>
		{#each head.meta as m, n (n)}
			<meta name={m.name} property={m.property} content={m.content} />
		{/each}
		{#each head.links as l, n (n)}
			<link rel={l.rel} href={l.href} />
		{/each}
		{#each ld as script, n (n)}
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- jsonLdScript escapes <, > and & in the JSON -->
			{@html script}
		{/each}
	{/if}
</svelte:head>
