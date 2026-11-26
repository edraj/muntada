<!--
  The closed line under a reply that has a side conversation: one full-width button, its arrow
  beside a wrapping row. It reads "N replies · name, name and name · last active <when>", and
  "N new" for a member whose read record is behind it; each "·" wraps with the part after it, so
  a wrapped row starts under the count. The names follow the page's direction (the locale's list
  format), each one isolated, so Latin names in Arabic keep their order. It toggles the
  conversation (`aria-expanded`, `aria-controls` the region's id).
  While closed, `onseen` fires once the line is passed (`passWatch`: at least half visible for a
  second, or gone through the top of the screen after being on it at all); it arms again whenever
  the line changes (`lineKey`: a new side reply), so a line can be passed again.
  Props: summary (LineSummary), open, controls (the region's id), onclick, onseen?, settling?
  (true while the page scrolls itself to where a visit or a link lands: an exit then doesn't
  count).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CornerDownRightIcon from '@lucide/svelte/icons/corner-down-right';
	import { formatNumber, formatRelative } from '$lib/format';
	import { lineKey, type LineSummary } from '$lib/forum/conversations';
	import { cachedProfile } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { passWatch, SIGHTING_THRESHOLDS } from './opening';

	interface Props {
		summary: LineSummary;
		open: boolean;
		controls: string;
		onclick: () => void;
		onseen?: () => void;
		settling?: () => boolean;
	}

	let { summary, open, controls, onclick, onseen, settling }: Props = $props();

	const key = $derived(lineKey(summary));
	const nameParts = $derived(
		new Intl.ListFormat(i18n.locale === 'ar' ? 'ar' : 'en', {
			style: 'long',
			type: 'conjunction'
		}).formatToParts(summary.names.map((n) => cachedProfile(n).data?.displayname || n))
	);
	const count = $derived(summary.count);

	let el = $state<HTMLButtonElement | null>(null);
	/** The key reported already (not reactive: it only gates the next report). */
	let reported = '';

	$effect(() => {
		const node = el;
		const k = key;
		if (!node || !onseen || open || reported === k) return;
		const watch = passWatch({
			onpass: () => {
				io.disconnect();
				reported = k;
				onseen?.();
			},
			viewportHeight: () => window.innerHeight,
			settling,
			pageVisible: () => document.visibilityState === 'visible'
		});
		const io = new IntersectionObserver(
			(entries) => {
				for (const e of entries) watch.sight(e);
			},
			{ threshold: SIGHTING_THRESHOLDS }
		);
		io.observe(node);
		return () => {
			io.disconnect();
			watch.stop();
		};
	});
</script>

<button
	bind:this={el}
	type="button"
	data-testid="side-line"
	aria-expanded={open}
	aria-controls={controls}
	class="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-start text-[13.5px] text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
	{onclick}
>
	<CornerDownRightIcon class="mt-0.5 size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
	<span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
		<span class="font-medium text-foreground">
			{$_('thread.side_count', { values: { count, n: formatNumber(count, i18n.locale) } })}
		</span>
		{#if nameParts.length}
			<span class="flex min-w-0 items-baseline gap-x-2">
				<span>·</span>
				<span class="min-w-0"
					>{#each nameParts as part, i (i)}{#if part.type === 'element'}<bdi>{part.value}</bdi
							>{:else}{part.value}{/if}{/each}</span
				>
			</span>
		{/if}
		<span class="flex items-baseline gap-x-2">
			<span>·</span>
			<span>
				{$_('thread.side_last_active', {
					values: { when: formatRelative(summary.lastActive, i18n.locale) }
				})}
			</span>
		</span>
		{#if summary.fresh > 0}
			<span class="flex items-baseline gap-x-2">
				<span>·</span>
				<span class="text-xs font-semibold text-success">
					{$_('lists.new_replies', {
						values: { count: summary.fresh, n: formatNumber(summary.fresh, i18n.locale) }
					})}
				</span>
			</span>
		{/if}
	</span>
</button>
