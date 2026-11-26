<!--
  The home page's What-you-missed banner (round 3), in every layout (the home page draws it above
  its list): "Since your last visit: N new threads in what you follow — See what you missed",
  for a member whose last visit was at least six hours before this one (forum/visits.ts
  bannerDue) when N > 0. N is exact: dmart's count of the threads started since then in the
  categories and tags they follow (forum/missed.ts followedCount), their own threads, deleted
  ones and their mutes left out. Hide puts it away until the next visit, in every tab; opening
  the page does too. Nothing at all (and nothing read) otherwise. No props.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import HistoryIcon from '@lucide/svelte/icons/history';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber } from '$lib/format';
	import { cachedFollowedCount } from '$lib/forum/missed';
	import { bannerDue } from '$lib/forum/visits';
	import { i18n } from '$lib/i18n';
	import { MEMBER_MENU_URLS, href } from '$lib/nav';
	import { visits } from '$lib/state/visits.svelte';
	import { MissedSource } from './source.svelte';

	const due = $derived(bannerDue(visits.current));
	const source = new MissedSource(() => due);
	const countQ = $derived.by(() => {
		const i = source.input;
		return i?.topics?.length ? cachedFollowedCount(i) : null;
	});
	const count = $derived(due ? (countQ?.data ?? 0) : 0);
</script>

{#if count > 0}
	<div
		role="status"
		class="mb-4 flex items-center gap-3 rounded-[10px] border border-primary/30 bg-primary/5 px-3 py-2.5 text-sm"
		data-testid="missed-banner"
	>
		<HistoryIcon class="size-5 shrink-0 text-primary" aria-hidden="true" />
		<p class="m-0 flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
			<span class="text-foreground">
				{$_('missed.banner', { values: { count, n: formatNumber(count, i18n.locale) } })}
			</span>
			<a
				href={href(MEMBER_MENU_URLS.missed)}
				class="font-medium text-primary underline-offset-4 hover:underline"
				data-testid="missed-banner-link"
			>
				{$_('missed.banner_link')}
			</a>
		</p>
		<Button
			variant="ghost"
			size="icon-sm"
			class="shrink-0 text-muted-foreground hover:text-foreground"
			aria-label={$_('missed.banner_dismiss')}
			title={$_('missed.banner_dismiss')}
			onclick={() => visits.dismiss()}
		>
			<XIcon aria-hidden="true" />
		</Button>
	</div>
{/if}
