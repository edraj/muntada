<!--
  A member's activity calendar (profiles, every layout): their threads and replies per day over
  the last year as 53 weeks by 7 days, shaded by posts that day, with totals and streaks. Only
  posts the reader can read: one aggregation per scope (forum/activity.ts), held like the
  profile's other reads (refreshed at most once a minute, and only after 5 minutes when the live
  socket doesn't cover it, so a visitor's /public reads stay few).
  Not color alone: every day is a grid cell named "3 posts on March 12, 2026", the legend names
  each shade's counts, and the line under the grid says the pointed or focused day. One tab stop:
  the arrow keys move a day (up and down) or a week (sideways, mirrored right to left), Home and
  End go to the first day and today.
  Props: user (shortname). The page leaves it out for a deleted member.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber } from '$lib/format';
	import { postsPerDay } from '$lib/forum/activity';
	import { i18n } from '$lib/i18n';
	import {
		buildCalendar,
		calendarStart,
		dayNumber,
		firstDayOfWeek,
		levelRanges,
		localDate,
		type CalendarDay,
		type Level
	} from '$lib/model/activity';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	let { user }: { user: string } = $props();

	const uid = $props.id();
	const scopes = $derived(forum.settings ? session.access.scopes : []);
	const scopeKey = $derived(scopes.join(','));
	const q = $derived.by(() => {
		const u = user;
		const sc = scopes;
		if (!u || !sc.length) return null;
		return cached(
			`activity:${u}:${scopeKey}`,
			[...sc],
			async () => {
				const now = new Date();
				return { counts: await postsPerDay(u, sc, now), today: dayNumber(now) };
			},
			{ maxAgeMs: 5 * 60_000, minIntervalMs: 60_000 }
		);
	});

	const firstDay = $derived(
		firstDayOfWeek(i18n.locale, typeof navigator === 'undefined' ? [] : navigator.languages)
	);
	const cal = $derived(q?.data ? buildCalendar(q.data.counts, q.data.today, firstDay) : null);
	const today = $derived(q?.data?.today ?? 0);
	const start = $derived(calendarStart(today, firstDay));

	const tag = $derived(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en');
	const dayFmt = $derived(
		new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'long', year: 'numeric' })
	);
	const monthFmt = $derived(new Intl.DateTimeFormat(tag, { month: 'short' }));
	const weekdayFmt = $derived(new Intl.DateTimeFormat(tag, { weekday: 'short' }));
	const num = (n: number) => formatNumber(n, i18n.locale);

	const SHADE: Record<Level, string> = {
		0: 'bg-muted',
		1: 'bg-primary/25',
		2: 'bg-primary/50',
		3: 'bg-primary/75',
		4: 'bg-primary'
	};
	const ROWS = [0, 1, 2, 3, 4, 5, 6];
	/** A row's weekday name: day 3 (1970-01-04) was a Sunday, so day 3 + w is weekday w (0 Sunday). */
	const weekdayName = (row: number) => weekdayFmt.format(localDate(3 + ((firstDay + row) % 7)));

	function label(count: number, day: number): string {
		return $_('activity.day', {
			values: { count, n: num(count), date: dayFmt.format(localDate(day)) }
		});
	}

	const legend = $derived([
		{ level: 0 as Level, text: $_('activity.level_none') },
		...levelRanges(cal?.max ?? 0).map((r) => ({
			level: r.level,
			text:
				r.to === null
					? $_('activity.level_from', { values: { n: num(r.from) } })
					: r.from === r.to
						? $_('activity.level_one', { values: { count: r.from, n: num(r.from) } })
						: $_('activity.level_range', { values: { from: num(r.from), to: num(r.to) } })
		}))
	]);

	// the day the grid's one tab stop is on (today until the reader moves), and the pointed one
	let focused = $state<number | null>(null);
	let pointed = $state<number | null>(null);
	const tabDay = $derived(
		focused !== null && focused >= start && focused <= today ? focused : today
	);
	const shownDay = $derived(pointed ?? tabDay);
	const counts = $derived(
		new Map(
			(cal?.weeks ?? []).flatMap((w) =>
				w.filter((d): d is CalendarDay => !!d).map((d) => [d.day, d.count])
			)
		)
	);

	let table = $state<HTMLTableElement | null>(null);
	function move(e: KeyboardEvent, day: number) {
		const rtl = table ? getComputedStyle(table).direction === 'rtl' : false;
		let to: number;
		if (e.key === 'ArrowUp') to = day - 1;
		else if (e.key === 'ArrowDown') to = day + 1;
		else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
			to = day + ((e.key === 'ArrowRight') === rtl ? -7 : 7);
		else if (e.key === 'Home') to = start;
		else if (e.key === 'End') to = today;
		else return;
		e.preventDefault();
		to = Math.min(today, Math.max(start, to));
		focused = to;
		table?.querySelector<HTMLElement>(`[data-day="${to}"]`)?.focus();
	}

	// narrow screens scroll the grid: start at its newest end (inline end, in either direction),
	// once per grid drawn (another member's grid starts there too)
	let scroller = $state<HTMLElement | null>(null);
	let scrolled: HTMLElement | null = null;
	$effect(() => {
		const el = scroller;
		if (!el || !cal || scrolled === el) return;
		untrack(() => {
			scrolled = el;
			const rtl = getComputedStyle(el).direction === 'rtl';
			el.scrollLeft = rtl ? -el.scrollWidth : el.scrollWidth;
		});
	});
</script>

<!-- nothing for a reader who may read no category (a forum that asks visitors to sign in) -->
{#if !forum.settings || scopes.length}
	<section
		class="flex flex-col gap-3 rounded-[10px] border border-border bg-card p-4"
		aria-labelledby="{uid}-title"
		data-testid="activity-calendar"
	>
		<h2 id="{uid}-title" class="text-base font-semibold">{$_('activity.title')}</h2>
		{#if !q || (q.loading && !q.data)}
			<div class="flex flex-col gap-3" aria-busy="true" aria-label={$_('common.loading')}>
				<Skeleton class="h-10 w-64 max-w-full" />
				<Skeleton class="h-28 rounded-lg" />
			</div>
		{:else if !cal}
			<div class="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
				<p data-testid="activity-failed">{$_('activity.failed')}</p>
				<Button variant="outline" size="sm" onclick={() => q?.refresh()}
					>{$_('common.retry')}</Button
				>
			</div>
		{:else}
			<dl class="flex flex-wrap gap-x-8 gap-y-2">
				<div class="flex flex-col">
					<dt class="text-xs text-muted-foreground">{$_('activity.posts')}</dt>
					<dd class="text-lg font-semibold tabular-nums" data-testid="activity-total">
						{num(cal.total)}
					</dd>
				</div>
				<div class="flex flex-col">
					<dt class="text-xs text-muted-foreground">{$_('activity.longest')}</dt>
					<dd class="text-lg font-semibold tabular-nums" data-testid="activity-longest">
						{$_('activity.days', { values: { count: cal.longest, n: num(cal.longest) } })}
					</dd>
				</div>
				<div class="flex flex-col">
					<dt class="text-xs text-muted-foreground">{$_('activity.current')}</dt>
					<dd class="text-lg font-semibold tabular-nums" data-testid="activity-current">
						{$_('activity.days', { values: { count: cal.current, n: num(cal.current) } })}
					</dd>
				</div>
			</dl>

			<!-- relative: the cells' visually hidden names (absolutely placed) stay inside its scroll -->
			<div bind:this={scroller} class="relative overflow-x-auto pb-1">
				<table
					bind:this={table}
					role="grid"
					aria-readonly="true"
					aria-label={$_('activity.grid')}
					class="w-full min-w-[46rem] table-fixed border-separate border-spacing-[3px]"
					onpointerleave={() => (pointed = null)}
				>
					<colgroup>
						<col class={i18n.locale === 'ar' ? 'w-14' : 'w-9'} />
						{#each { length: cal.weeks.length }, w (w)}
							<col />
						{/each}
					</colgroup>
					<thead aria-hidden="true">
						<tr>
							<td></td>
							{#each cal.months as m (m.first)}
								<th
									colspan={m.span}
									class="overflow-hidden p-0 text-start text-[0.625rem] font-normal whitespace-nowrap text-muted-foreground"
								>
									{m.span >= 3 ? monthFmt.format(localDate(m.first)) : ''}
								</th>
							{/each}
						</tr>
					</thead>
					<tbody>
						{#each ROWS as row (row)}
							<tr>
								<th
									scope="row"
									aria-hidden="true"
									class="overflow-hidden p-0 text-start text-[0.625rem] leading-none font-normal whitespace-nowrap text-muted-foreground"
								>
									{row % 2 === 1 ? weekdayName(row) : ''}
								</th>
								{#each cal.weeks as week, w (w)}
									{@const d = week[row]}
									{#if d}
										<td
											role="gridcell"
											tabindex={d.day === tabDay ? 0 : -1}
											data-day={d.day}
											data-key={d.key}
											data-count={d.count}
											data-level={d.level}
											class="rounded-[2px] p-0 outline-ring focus-visible:outline-2 focus-visible:outline-offset-1"
											onkeydown={(e) => move(e, d.day)}
											onfocus={() => (focused = d.day)}
											onpointerenter={() => (pointed = d.day)}
										>
											<span
												aria-hidden="true"
												class="block aspect-square rounded-[2px] {SHADE[d.level]}"
											></span>
											<span class="sr-only">{label(d.count, d.day)}</span>
										</td>
									{:else}
										<td aria-hidden="true" class="p-0"></td>
									{/if}
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>

			<div
				class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground"
			>
				<p aria-hidden="true" class="tabular-nums" data-testid="activity-day">
					{label(counts.get(shownDay) ?? 0, shownDay)}
				</p>
				<div class="flex items-center gap-1.5">
					<span aria-hidden="true">{$_('activity.less')}</span>
					<ul class="m-0 flex list-none gap-[3px] p-0" aria-label={$_('activity.legend')}>
						{#each legend as l (l.level)}
							<li
								class="size-3 rounded-[2px] {SHADE[l.level]}"
								title={l.text}
								data-testid="activity-legend"
							>
								<span class="sr-only">{l.text}</span>
							</li>
						{/each}
					</ul>
					<span aria-hidden="true">{$_('activity.more')}</span>
				</div>
			</div>
		{/if}
	</section>
{/if}
