<!--
  Classic's author card beside a post (spec §6.5, "Posts"): the avatar (76px), the name (the
  profile card on hover, as a post's author link), @username, the member tags (Author when they
  started the thread), and, as facts under a rule, "Joined" (their forum profile's creation,
  profileSince) and "Posts" (cachedPostCount, primed for the page's authors at once by the thread
  view; hidden while unknown). Under 768px it is a row above the post: the avatar, the name and
  the tags.
  Props: user (shortname), starter (they started the thread).
-->
<script lang="ts" module>
	import type { Locale } from '$lib/model/types';

	/** "Mar 2025": one formatter per locale, Western digits in Arabic. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache of formatters, not state
	const monthYear = new Map<Locale, Intl.DateTimeFormat>();
	function joinedFormat(locale: Locale): Intl.DateTimeFormat {
		let f = monthYear.get(locale);
		if (!f) {
			f = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
				month: 'short',
				year: 'numeric'
			});
			monthYear.set(locale, f);
		}
		return f;
	}
</script>

<script lang="ts">
	import { _ } from 'svelte-i18n';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import MemberRank from '$lib/components/forum/MemberRank.svelte';
	import MemberTags from '$lib/components/forum/MemberTags.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { formatNumber } from '$lib/format';
	import { cachedPostCount } from '$lib/forum/postCounts';
	import { profileSince } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { userUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';

	let { user, starter }: { user: string; starter: boolean } = $props();

	const uid = $props.id();
	/** The hidden list of the author's member tags that the name link points at. */
	const tagsId = `author-tags-${uid}`;

	// The join date comes with the profile the thread page primed for its authors (no read of its
	// own); kept per user, so a card reused for another author never shows the last one's.
	let since = $state<{ user: string; at: Date | null } | null>(null);
	$effect(() => {
		const u = user;
		let live = true;
		profileSince(u).then(
			(at) => {
				if (live) since = { user: u, at };
			},
			() => {} // no date: the fact is left out
		);
		return () => (live = false);
	});
	const joined = $derived(since?.user === user ? since.at : null);
	const posts = $derived(cachedPostCount(user));
</script>

<div
	class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 md:flex-col md:flex-nowrap md:gap-1.5 md:px-3.5 md:py-5 md:text-center"
	data-testid="author-card"
>
	<!-- the picture opens the profile card too; the name link is the one tab stop -->
	<a
		href={href(userUrl(user) as `/${string}`)}
		data-mention={user}
		tabindex="-1"
		aria-hidden="true"
		class="shrink-0 rounded-full max-md:[&_[data-slot=avatar-fallback]]:text-base"
	>
		<Avatar {user} size="xl" class="size-11 md:size-19" />
	</a>
	<div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 md:flex-col md:gap-1">
		<UserLink
			{user}
			class="max-w-full text-[15.5px] font-bold max-md:min-h-11 md:mt-1"
			describedby={tagsId}
			card
		/>
		<span class="hidden max-w-full truncate text-[13px] text-muted-foreground md:block" dir="ltr">
			@{user}
		</span>
		<MemberTags {user} author={starter} describes={tagsId} class="md:justify-center" />
		<MemberRank {user} />
	</div>
	{#if joined || posts !== undefined}
		<dl class="mt-2 hidden w-full flex-col gap-1 border-t border-border pt-2.5 text-[13px] md:flex">
			{#if joined}
				<div class="flex justify-between gap-2">
					<dt class="text-muted-foreground">{$_('classic.thread.joined')}</dt>
					<dd class="font-semibold tabular-nums">{joinedFormat(i18n.locale).format(joined)}</dd>
				</div>
			{/if}
			{#if posts !== undefined}
				<div class="flex justify-between gap-2">
					<dt class="text-muted-foreground">{$_('classic.thread.posts')}</dt>
					<dd class="font-semibold tabular-nums">{formatNumber(posts, i18n.locale)}</dd>
				</div>
			{/if}
		</dl>
	{/if}
</div>
