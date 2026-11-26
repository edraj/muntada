<!--
  Weekly activity as small multiples: one hand-rolled SVG column chart per series (threads,
  replies, members), because their scales differ too much to share one axis. Time flows in
  the reading direction: oldest week at the start (left in English, right in Arabic).
  Hovering a week highlights it in every panel; a table view lists every value.
  Props: data (WeeklyPoint[], oldest first; undefined while loading), series? (which panels).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import type { WeeklyPoint } from '$lib/forum/admin/analytics';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';

	type Key = 'threads' | 'replies' | 'members';

	interface Props {
		data: WeeklyPoint[] | undefined;
		series?: Key[];
	}

	let { data, series = ['threads', 'replies', 'members'] }: Props = $props();

	// viewBox units; the SVG scales to its column's width and keeps this aspect ratio
	const W = 300;
	const H = 96;
	const TOP = 4; // the max gridline
	const BASE = H - 1; // the baseline

	let active = $state<number | null>(null);

	const rtl = $derived(i18n.dir === 'rtl');
	const n = $derived(data?.length ?? 0);
	const step = $derived(n ? W / n : W);
	const barW = $derived(Math.max(2, step * 0.66));
	const dateFmt = $derived(
		new Intl.DateTimeFormat(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
			month: 'short',
			day: 'numeric'
		})
	);

	const num = (v: number) => formatNumber(v, i18n.locale);
	const day = (d: Date) => dateFmt.format(d);

	/** Left edge of week i's column: slot i from the left, mirrored in RTL. */
	function xOf(i: number): number {
		const slot = rtl ? n - 1 - i : i;
		return slot * step + (step - barW) / 2;
	}

	/** 1, 2 or 5 times a power of ten, at least v (and at least 1). */
	function niceMax(v: number): number {
		if (v <= 1) return 1;
		const p = 10 ** Math.floor(Math.log10(v));
		const f = v / p;
		return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
	}

	/** A column from the baseline up to y, its top corners rounded. */
	function column(x: number, y: number, w: number): string {
		const h = BASE - y;
		if (h <= 0) return '';
		const r = Math.min(4, w / 2, h);
		return `M${x},${BASE}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${BASE}Z`;
	}

	function yOf(v: number, max: number): number {
		return BASE - (v / max) * (BASE - TOP);
	}

	function weekAt(e: PointerEvent): number | null {
		const el = e.currentTarget as Element;
		const box = el.getBoundingClientRect();
		if (!n || box.width === 0) return null;
		const slot = Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * n)));
		return rtl ? n - 1 - slot : slot;
	}

	const panels = $derived(
		(data ?? []).length === 0
			? []
			: series.map((key) => {
					const values = data!.map((p) => p[key]);
					const peak = Math.max(0, ...values);
					return {
						key,
						values,
						peak,
						max: niceMax(peak),
						total: values.reduce((a, b) => a + b, 0)
					};
				})
	);
</script>

{#if !data}
	<div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
		{#each series as key (key)}
			<div class="flex flex-col gap-2">
				<Skeleton class="h-4 w-28" />
				<Skeleton class="h-24 w-full" />
			</div>
		{/each}
	</div>
{:else if n > 0}
	<div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
		{#each panels as p (p.key)}
			{@const label = $_(`admin.dash_series_${p.key}`)}
			<figure class="flex min-w-0 flex-col gap-1.5">
				<figcaption class="flex flex-wrap items-baseline justify-between gap-x-2">
					<span class="text-sm font-medium text-foreground">{label}</span>
					<span class="text-xs text-muted-foreground">
						{#if active !== null && data[active]}
							{$_('admin.dash_week_value', {
								values: { date: day(data[active].week), value: num(p.values[active]) }
							})}
						{:else}
							<span class="font-semibold text-foreground tabular-nums">{num(p.total)}</span>
							{$_('admin.dash_period_total', { values: { weeks: num(n) } })}
						{/if}
					</span>
				</figcaption>
				<span class="text-[0.7rem] leading-none text-muted-foreground tabular-nums">
					{$_('admin.dash_axis_max', { values: { value: num(p.max) } })}
				</span>
				<svg
					viewBox="0 0 {W} {H}"
					class="h-auto w-full touch-pan-y overflow-visible"
					role="img"
					aria-label={$_('admin.dash_chart_label', {
						values: {
							series: label,
							from: day(data[0].week),
							to: day(data[n - 1].week),
							max: num(p.peak),
							total: num(p.total)
						}
					})}
					onpointermove={(e) => (active = weekAt(e))}
					onpointerdown={(e) => (active = weekAt(e))}
					onpointerleave={() => (active = null)}
				>
					<line
						x1="0"
						x2={W}
						y1={TOP}
						y2={TOP}
						class="stroke-border"
						stroke-width="1"
						stroke-dasharray="3 3"
						vector-effect="non-scaling-stroke"
					/>
					{#if active !== null}
						<rect
							x={xOf(active) - (step - barW) / 2}
							y="0"
							width={step}
							height={H}
							class="fill-muted"
						/>
					{/if}
					{#each p.values as v, i (i)}
						{#if v > 0}
							<path
								d={column(xOf(i), yOf(v, p.max), barW)}
								class={active === null || active === i ? 'fill-primary' : 'fill-primary/40'}
							/>
						{/if}
					{/each}
					<line
						x1="0"
						x2={W}
						y1={BASE + 0.5}
						y2={BASE + 0.5}
						class="stroke-muted-foreground/50"
						stroke-width="1"
						vector-effect="non-scaling-stroke"
					/>
				</svg>
				<!-- in the reading direction, like the columns: the oldest week first -->
				<div class="flex justify-between text-xs text-muted-foreground tabular-nums">
					<span>{day(data[0].week)}</span>
					<span>{day(data[n - 1].week)}</span>
				</div>
			</figure>
		{/each}
	</div>

	<details class="mt-4 text-sm">
		<summary class="cursor-pointer text-muted-foreground hover:text-foreground">
			{$_('admin.dash_show_table')}
		</summary>
		<div class="mt-2 overflow-x-auto">
			<table class="w-full text-sm tabular-nums">
				<thead>
					<tr class="border-b border-border text-muted-foreground">
						<th scope="col" class="py-1.5 pe-3 text-start font-medium">
							{$_('admin.dash_table_week')}
						</th>
						{#each series as key (key)}
							<th scope="col" class="py-1.5 pe-3 text-end font-medium">
								{$_(`admin.dash_series_${key}`)}
							</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each data as point (point.week.getTime())}
						<tr class="border-b border-border last:border-0">
							<th scope="row" class="py-1.5 pe-3 text-start font-normal">{day(point.week)}</th>
							{#each series as key (key)}
								<td class="py-1.5 pe-3 text-end">{num(point[key])}</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</details>
{/if}
