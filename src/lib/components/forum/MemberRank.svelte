<!--
  A member's earned rank (model/ranks.ts) as small muted text beside their name: the highest rung
  of the forum's ladder their points reach, its points in the tooltip. Nothing while ranks are
  off, while either count is unread (a rank never jumps), below the lowest rung, and never for a
  service account or a deleted account (its profile says so: profile.deleted; nothing until the
  profile is read, so a deleted member's rank never flashes). It reads only what the page primed
  for its people (primeRanks) and the person's profile, which the page's names read already
  (the shared `profile:<user>` cache); nothing while ranks are off.
  Props: user (shortname), profile? (pass it when the page has it, like Avatar's), class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { getConfig } from '$lib/config';
	import { formatNumber } from '$lib/format';
	import { cachedProfile } from '$lib/forum/profiles';
	import { cachedPoints } from '$lib/forum/ranks';
	import { i18n } from '$lib/i18n';
	import { isServiceAccount } from '$lib/model/names';
	import { rankFor, rankName, ranksShown } from '$lib/model/ranks';
	import type { Profile } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		user: string;
		profile?: Profile | null;
		class?: string;
	}

	let { user, profile, class: className }: Props = $props();

	const ranks = $derived(forum.settings?.ranks);
	const shown = $derived(!!user && ranksShown(ranks) && !isServiceAccount(user, getConfig().space));
	// whether the account is gone: from the profile given, else the one the page's names read
	const loaded = $derived(shown && profile === undefined ? cachedProfile(user) : null);
	const live = $derived(
		profile !== undefined
			? profile?.deleted !== true
			: loaded !== null &&
					(loaded.data !== undefined ? loaded.data?.deleted !== true : loaded.error !== null)
	);
	const points = $derived(shown && live ? cachedPoints(user) : undefined);
	const rank = $derived(points === undefined || !ranks ? null : rankFor(points, ranks.ladder));
	const name = $derived(rank ? rankName(rank, i18n.locale) : '');
</script>

{#if rank && name && points !== undefined}
	<span
		class={cn('text-xs font-normal text-muted-foreground', className)}
		title={$_('ranks.points', {
			values: { count: points, n: formatNumber(points, i18n.locale) }
		})}
		data-testid="member-rank"
	>
		<span class="sr-only">{$_('ranks.rank')}: </span><bdi>{name}</bdi>
	</span>
{/if}
