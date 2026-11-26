<!--
  The page's head, for every route and every layout (the root layout draws it): the title
  ("Thread · Category · Forum"), description, canonical URL, robots, Open Graph and Twitter tags
  and JSON-LD, from the route, the forum and what the page published (useSeo); on the home page
  and a public category, its RSS feed, once the site is known to serve feeds (asked once a
  session, by the first such page: feeds.svelte.ts). The one owner of the title: pages publish,
  they never set document.title themselves.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { publicPayloadUrl } from '$lib/app/manifest';
	import { getConfig } from '$lib/config';
	import { i18n } from '$lib/i18n';
	import { canonicalOrigin } from '$lib/model/seo';
	import { forum } from '$lib/state/forum.svelte';
	import { feeds } from './feeds.svelte';
	import { jsonLdScript } from './head';
	import { seoPage } from './page.svelte';
	import { routeFeed, routeHead, type Translate } from './route';

	/** The app's strings are loaded (boot is done): until then the title is the forum's name. */
	let { ready }: { ready: boolean } = $props();

	const origin = $derived(canonicalOrigin(forum.settings?.seo, location.origin));

	function absolutePublic(url: string | null): string | null {
		if (!url) return null;
		try {
			return new URL(publicPayloadUrl(url), origin).href;
		} catch {
			return null;
		}
	}

	/** The forum's icon or logo, at its public URL (a member's page shows the managed one). */
	const image = $derived(absolutePublic(forum.appIcon ?? forum.logo));
	/** The custom 1200x630 social card image, if uploaded. */
	const socialImage = $derived(absolutePublic(forum.socialImage));
	/** Public DMART base URL & space for verifying uploaded post images in thread bodies. */
	const dmartMeta = $derived.by(() => {
		try {
			const c = getConfig();
			const url = new URL(c.dmartUrl, origin + '/').href.replace(/\/+$/, '');
			return { publicDmartUrl: url, space: c.space };
		} catch {
			return { publicDmartUrl: null, space: null };
		}
	});

	const translate: Translate = (key, values) => $_(key, values ? { values } : undefined);

	/** This page names a feed when the site serves them: the first such page asks. */
	const wantsFeed = $derived(
		routeFeed({
			routeId: page.route.id,
			params: page.params,
			error: !!page.error,
			settings: forum.settings,
			categories: forum.categories
		}) !== null
	);
	$effect(() => {
		if (wantsFeed) void feeds.ask();
	});

	const head = $derived(
		routeHead({
			origin,
			path: page.url.pathname,
			queryPage: page.url.searchParams.get('page'),
			routeId: page.route.id,
			params: page.params,
			error: !!page.error,
			locale: i18n.locale,
			settings: forum.settings,
			categories: forum.categories,
			image,
			socialImage,
			publicDmartUrl: dmartMeta.publicDmartUrl,
			space: dmartMeta.space,
			page: seoPage.current,
			// called while the head is worked out, so it follows a language switch
			t: ready ? translate : null,
			feeds: feeds.available === true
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
			<link rel={l.rel} type={l.type} title={l.title} href={l.href} />
		{/each}
		{#each ld as script, n (n)}
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- jsonLdScript escapes <, > and & in the JSON -->
			{@html script}
		{/each}
	{/if}
</svelte:head>
