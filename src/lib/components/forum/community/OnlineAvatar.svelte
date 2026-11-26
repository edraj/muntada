<!--
  One online member: the avatar as a link to the profile, named (aria-label and title) by the
  display name once the cached profile is in, else the username. Props: user (shortname).
-->
<script lang="ts">
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import { cachedProfile } from '$lib/forum/profiles';
	import { userUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';

	let { user }: { user: string } = $props();

	const profileQ = $derived(cachedProfile(user));
	const name = $derived(profileQ.data?.displayname || user);
</script>

<a
	href={href(userUrl(user) as `/${string}`)}
	aria-label={name}
	title={name}
	class="inline-flex rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
>
	<Avatar {user} profile={profileQ.data ?? null} size="sm" />
</a>
