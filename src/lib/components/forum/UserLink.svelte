<!--
  Link to /u/<user> showing the display name (bidi-isolated), optionally with the avatar.
  Props: user (shortname), profile? (loaded via `profile:<user>` when omitted), avatar? (false),
  describedby? (the link's `aria-describedby`, e.g. the hidden list of the person's member tags
  that MemberTags gives an id), card? (false: marks the link `data-mention` so a MentionCard
  whose root holds it shows the person's profile card on hover), class?.
-->
<script lang="ts">
	import { cachedProfile } from '$lib/forum/profiles';
	import { userUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import type { Profile } from '$lib/model/types';
	import { cn } from '$lib/utils';
	import Avatar from './Avatar.svelte';

	interface Props {
		user: string;
		profile?: Profile | null;
		avatar?: boolean;
		describedby?: string;
		card?: boolean;
		class?: string;
	}

	let {
		user,
		profile,
		avatar = false,
		describedby,
		card = false,
		class: className
	}: Props = $props();

	const loaded = $derived(profile === undefined ? cachedProfile(user) : null);
	const p = $derived(profile !== undefined ? profile : (loaded?.data ?? null));
	const name = $derived(p?.displayname || user);
</script>

<a
	href={href(userUrl(user) as `/${string}`)}
	aria-describedby={describedby}
	data-mention={card ? user : undefined}
	class={cn(
		'inline-flex min-w-0 items-center gap-2 font-medium text-foreground hover:underline',
		className
	)}
>
	{#if avatar}
		<Avatar {user} profile={p} size="sm" />
	{/if}
	<bdi class="truncate">{name}</bdi>
</a>
