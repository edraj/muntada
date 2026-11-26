<!--
  Bulk moderation's toolbar frame (round 3), shared by a thread list's (ThreadsBulk) and a thread
  page's (RepliesBulk): a card that sticks to the bottom of the screen (or of Halqa's list
  column) while its page scrolls, above a phone's bottom bar (`--bar-room`, which the Default and
  Halqa shells set), and a size container (its actions name themselves to screen readers only in
  a narrow bar). It holds "N selected", `tools` (Select all, Clear), the `actions`, and Done
  (stop selecting); "Up to 100 at once" after a click that would pass it; while a run goes, its
  progress ("Locking: 12 of 30", a bar); after a run that ended, what it did (`notice`: here, not
  in a toast, which would cover the bar's own buttons), or, after a run that stopped, what
  happened (which item failed and why, how many were done and not, the done items' names), until
  dismissed.
  Props: label (the toolbar's name), count, busy, capped, progress, notice, report, ondismiss,
  onclose, tools?, actions.
-->
<script lang="ts" module>
	export interface BulkProgress {
		/** "Locking", "Deleting"… */
		verb: string;
		done: number;
		total: number;
	}

	/** A run that stopped before its end. */
	export interface BulkStopped {
		/** The item that failed and why (null: the run was stopped). */
		failed: { name: string; error: string } | null;
		/** The names of the items done (skipped ones included). */
		done: string[];
		/** Items not tried (still selected). */
		left: number;
		total: number;
	}
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber } from '$lib/format';
	import { MAX_BULK } from '$lib/forum/admin/bulkPick';
	import { i18n } from '$lib/i18n';

	interface Props {
		label: string;
		count: number;
		busy: boolean;
		capped: boolean;
		progress: BulkProgress | null;
		/** What the last run did, when it ended. */
		notice: string | null;
		report: BulkStopped | null;
		ondismiss: () => void;
		onclose: () => void;
		tools?: Snippet;
		actions: Snippet;
	}

	let {
		label,
		count,
		busy,
		capped,
		progress,
		notice,
		report,
		ondismiss,
		onclose,
		tools,
		actions
	}: Props = $props();

	const num = (n: number) => formatNumber(n, i18n.locale);
	const pct = $derived(
		progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0
	);
	const progressText = $derived(
		progress
			? $_('bulkmod.progress', {
					values: { verb: progress.verb, done: num(progress.done), total: num(progress.total) }
				})
			: ''
	);
</script>

<section
	class="@container sticky bottom-[calc(var(--bar-room,0px)+0.75rem)] z-30 flex flex-col gap-2 rounded-xl border border-border bg-card p-2 text-card-foreground shadow-lg"
	aria-label={label}
	data-testid="bulk-bar"
>
	<div class="flex flex-wrap items-center gap-1.5">
		<p class="px-2 text-sm font-semibold tabular-nums" aria-live="polite" data-testid="bulk-count">
			{$_('bulkmod.selected', { values: { count, n: num(count) } })}
		</p>
		{@render tools?.()}
		<span class="flex-1"></span>
		{@render actions()}
		<Button
			variant="ghost"
			size="icon"
			class="size-11 md:size-9"
			disabled={busy}
			onclick={onclose}
			aria-label={$_('bulkmod.close')}
			title={$_('bulkmod.close')}
			data-testid="bulk-close"
		>
			<XIcon />
		</Button>
	</div>

	{#if capped}
		<p class="px-2 text-xs text-muted-foreground" role="status">
			{$_('bulkmod.capped', { values: { max: num(MAX_BULK) } })}
		</p>
	{/if}

	{#if notice && !progress}
		<p
			class="flex items-center gap-1.5 px-2 pb-1 text-sm text-foreground"
			role="status"
			data-testid="bulk-notice"
		>
			<CircleCheckIcon class="size-4 shrink-0 text-success" aria-hidden="true" />{notice}
		</p>
	{/if}

	{#if progress}
		<div class="flex flex-col gap-1.5 px-2 pb-1" role="status" data-testid="bulk-progress">
			<p class="text-sm text-muted-foreground tabular-nums">{progressText}</p>
			<div
				class="h-2 overflow-hidden rounded-full bg-muted"
				role="progressbar"
				aria-label={progress.verb}
				aria-valuemin={0}
				aria-valuemax={progress.total || 1}
				aria-valuenow={progress.done}
				aria-valuetext={progressText}
			>
				<div class="h-full rounded-full bg-primary transition-all" style:width="{pct}%"></div>
			</div>
		</div>
	{/if}

	{#if report}
		<div
			class="flex flex-col gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
			role="alert"
			data-testid="bulk-report"
		>
			<p class="font-semibold text-destructive">
				{#if report.failed}
					{$_('bulkmod.failed_at', { values: { name: report.failed.name } })}
				{:else}
					{$_('bulkmod.stopped')}
				{/if}
			</p>
			{#if report.failed?.error}
				<p class="break-words text-foreground">{report.failed.error}</p>
			{/if}
			<p class="text-foreground tabular-nums">
				{$_('bulkmod.report_counts', {
					values: {
						done: num(report.done.length),
						total: num(report.total),
						left: report.left,
						n: num(report.left)
					}
				})}
			</p>
			{#if report.done.length}
				<details class="text-foreground">
					<summary class="cursor-pointer text-muted-foreground">
						{$_('bulkmod.report_done', {
							values: { count: report.done.length, n: num(report.done.length) }
						})}
					</summary>
					<ul class="mt-1 list-disc ps-5">
						{#each report.done as name, i (i)}
							<li dir="auto" class="break-words">{name}</li>
						{/each}
					</ul>
				</details>
			{/if}
			<div>
				<Button variant="outline" size="sm" onclick={ondismiss}>{$_('bulkmod.dismiss')}</Button>
			</div>
		</div>
	{/if}
</section>
