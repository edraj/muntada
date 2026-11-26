<!--
  A user's avatar (the profile's `avatar` media attachment) with initials as fallback.
  Props: user (shortname), profile? (pass it when you already have it; otherwise it is loaded
  through the shared cache key `profile:<user>`), size? ('sm' | 'default' | 'lg' | 'xl'), class?.
  The picture is a native lazy `<img>` laid over the initials (bits-ui's Avatar.Image preloads
  with `new Image()` on mount, so rows below the fold would fetch their avatar at once). The
  initials show while it loads and stay if it fails. A deleted account's (profile.deleted) shows a
  plain person glyph instead: its picture was removed and its name is the forum's "Deleted member".
-->
<script lang="ts">
	import UserRoundIcon from '@lucide/svelte/icons/user-round';
	import * as UiAvatar from '$lib/components/ui/avatar';
	import type { Attachment } from 'svelte/attachments';
	import { avatarUrl, cachedProfile } from '$lib/forum/profiles';
	import type { Profile } from '$lib/model/types';

	interface Props {
		user: string;
		profile?: Profile | null;
		size?: 'sm' | 'default' | 'lg' | 'xl';
		class?: string;
	}

	let { user, profile, size = 'default', class: className }: Props = $props();

	const loaded = $derived(profile === undefined ? cachedProfile(user) : null);
	const p = $derived(profile !== undefined ? profile : (loaded?.data ?? null));
	const name = $derived(p?.displayname || user);
	const gone = $derived(p?.deleted === true);
	const src = $derived(p && !gone ? avatarUrl(p) : null);
	const px = $derived(({ sm: 24, default: 32, lg: 40, xl: 80 } as const)[size]);
	// per source: a new URL gets a fresh chance, and its own loading state
	let loadedSrc = $state<string | null>(null);
	let failedSrc = $state<string | null>(null);
	const loadedOk = $derived(src !== null && loadedSrc === src);
	const failed = $derived(src !== null && failedSrc === src);
	/** An image the browser already has (cache) can be complete before `onload` is attached. */
	const settled: Attachment<HTMLImageElement> = (img) => {
		if (img.complete && img.naturalWidth > 0) loadedSrc = img.getAttribute('src');
	};
	const initials = $derived(
		name
			.trim()
			.split(/[\s_]+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((w) => Array.from(w)[0] ?? '')
			.join('')
			.toLocaleUpperCase()
	);
</script>

<UiAvatar.Root {size} class={className}>
	{#if !loadedOk}
		<UiAvatar.Fallback aria-label={name}
			>{#if gone}<UserRoundIcon
					class="size-3/5"
					aria-hidden="true"
				/>{:else}{initials}{/if}</UiAvatar.Fallback
		>
	{/if}
	{#if src && !failed}
		<!-- the initials carry the name until the image has loaded, so it is announced once -->
		<img
			{@attach settled}
			{src}
			alt={loadedOk ? name : ''}
			width={px}
			height={px}
			loading="lazy"
			decoding="async"
			data-slot="avatar-image"
			class="absolute inset-0 aspect-square size-full rounded-full object-cover"
			onload={() => (loadedSrc = src)}
			onerror={() => (failedSrc = src)}
		/>
	{/if}
</UiAvatar.Root>
