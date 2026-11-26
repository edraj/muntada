<!--
  A member's signature under one of their posts: their profile's signature as small, muted inline
  markdown (renderSignature) over a thin rule, at most three lines, long unbroken words wrapped.
  Nothing when the forum has signatures off or the member has none. The profile comes from the
  cache the thread page already primes for every author.
  Props: user (the post's author).
-->
<script lang="ts">
	import { cachedProfile } from '$lib/forum/profiles';
	import { renderSignature } from '$lib/markdown';
	import { forum } from '$lib/state/forum.svelte';

	let { user }: { user: string } = $props();

	// Two steps: a derived that creates the cache entry doesn't track the entry's own state.
	const profile = $derived(cachedProfile(user));
	const html = $derived(
		forum.settings?.features.signatures === false
			? ''
			: renderSignature(profile.data?.signature ?? '')
	);
</script>

{#if html}
	<div
		dir="auto"
		data-testid="signature"
		class="mt-3 line-clamp-3 border-t border-border pt-2 text-xs [overflow-wrap:anywhere] break-words text-muted-foreground"
	>
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderSignature sanitizes -->
		{@html html}
	</div>
{/if}
