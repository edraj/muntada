<!--
  Edits a thread series (model/series.ts), from its box (SeriesBox, which loads this when first
  opened). `edit`, the author's: rename it, put its threads in order (up / down), take threads out,
  or delete it; one save writes the title, the parts and their tags (saveSeries). The list holds
  the parts the author reads as live threads (liveParts: a deleted or gone thread is dropped, a
  moved one kept where it is now); a save with none left deletes the series. `delete`, a forum
  admin's: only the delete. A delete asks first.
  Props: open ($bindable), mode, series, found (the parts' threads, by key, as the box read them).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { formatNumber } from '$lib/format';
	import { deleteSeries, saveSeries } from '$lib/forum/series';
	import { i18n } from '$lib/i18n';
	import { threadKey } from '$lib/model/paths';
	import {
		SERIES_TITLE_MAX,
		liveParts,
		movePart,
		partKey,
		titleProblem,
		type Series,
		type SeriesPart
	} from '$lib/model/series';
	import type { Thread } from '$lib/model/types';

	interface Props {
		open?: boolean;
		mode: 'edit' | 'delete';
		series: Series;
		found: ReadonlyMap<string, Thread>;
	}

	let { open = $bindable(false), mode, series, found }: Props = $props();

	const uid = $props.id();
	const num = (n: number) => formatNumber(n, i18n.locale);

	let title = $state('');
	let parts = $state.raw<SeriesPart[]>([]);
	let confirming = $state(false);
	let busy = $state(false);
	let showProblem = $state(false);

	// Each opening starts from the series as the box read it.
	$effect(() => {
		if (!open) return;
		title = series.title;
		parts = liveParts(series, found);
		confirming = mode === 'delete';
		showProblem = false;
	});

	const problem = $derived(titleProblem(title));
	const titleOf = (p: SeriesPart) => found.get(partKey(p))?.body.title ?? p.shortname;

	function errorText(e: unknown): string | undefined {
		return e instanceof Error ? e.message : undefined;
	}

	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (problem) {
			showProblem = true;
			return;
		}
		if (!parts.length) return remove();
		busy = true;
		try {
			await saveSeries(series.author, series.shortname, title, parts);
			toast.success($_('series.saved'));
			open = false;
		} catch (err) {
			toast.error($_('series.save_failed'), { description: errorText(err) });
		} finally {
			busy = false;
		}
	}

	async function remove(): Promise<void> {
		busy = true;
		try {
			await deleteSeries(series.author, series.shortname);
			toast.success($_('series.deleted'));
			open = false;
		} catch (err) {
			toast.error($_('series.delete_failed'), { description: errorText(err) });
		} finally {
			busy = false;
		}
	}

	const iconButton =
		'inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 md:size-8';
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-lg">
		{#if confirming}
			<Dialog.Header>
				<Dialog.Title>{$_('series.delete_title')}</Dialog.Title>
				<Dialog.Description>
					{$_('series.delete_confirm', { values: { title: series.title } })}
				</Dialog.Description>
			</Dialog.Header>
			<Dialog.Footer>
				<Button
					variant="outline"
					disabled={busy}
					onclick={() => (mode === 'delete' ? (open = false) : (confirming = false))}
				>
					{$_('common.cancel')}
				</Button>
				<Button variant="destructive" disabled={busy} onclick={remove}>
					{$_('series.delete')}
				</Button>
			</Dialog.Footer>
		{:else}
			<form class="flex min-w-0 flex-col gap-4" onsubmit={save}>
				<Dialog.Header>
					<Dialog.Title>{$_('series.edit_title')}</Dialog.Title>
					<Dialog.Description>{$_('series.edit_description')}</Dialog.Description>
				</Dialog.Header>

				<div class="flex flex-col gap-1.5">
					<Label for="{uid}-title">{$_('series.title_label')}</Label>
					<Input
						id="{uid}-title"
						bind:value={title}
						maxlength={SERIES_TITLE_MAX}
						dir="auto"
						aria-invalid={showProblem && !!problem}
						aria-describedby={showProblem && problem ? `${uid}-problem` : undefined}
					/>
					{#if showProblem && problem}
						<p id="{uid}-problem" class="text-sm text-destructive">
							{problem === 'empty'
								? $_('series.title_empty')
								: $_('series.title_too_long', { values: { max: SERIES_TITLE_MAX } })}
						</p>
					{/if}
				</div>

				<div class="flex min-w-0 flex-col gap-1.5">
					<p id="{uid}-order" class="text-sm font-medium">{$_('series.order')}</p>
					{#if parts.length}
						<ol
							class="flex max-h-80 flex-col overflow-y-auto rounded-md border border-border"
							aria-labelledby="{uid}-order"
						>
							{#each parts as p, i (partKey(p))}
								{@const name = titleOf(p)}
								<li
									class="flex items-center gap-1 border-b border-border px-2 py-1 last:border-b-0"
									data-testid="series-edit-part"
								>
									<span class="w-6 shrink-0 text-end text-sm text-muted-foreground tabular-nums">
										{num(i + 1)}
									</span>
									<span class="min-w-0 flex-1 truncate px-1 text-sm" title={name}>
										<bdi>{name}</bdi>
									</span>
									<button
										type="button"
										class={iconButton}
										disabled={busy || i === 0}
										aria-label={$_('series.move_up', { values: { title: name } })}
										onclick={() => (parts = movePart(parts, i, -1))}
									>
										<ArrowUpIcon class="size-4" aria-hidden="true" />
									</button>
									<button
										type="button"
										class={iconButton}
										disabled={busy || i === parts.length - 1}
										aria-label={$_('series.move_down', { values: { title: name } })}
										onclick={() => (parts = movePart(parts, i, 1))}
									>
										<ArrowDownIcon class="size-4" aria-hidden="true" />
									</button>
									<button
										type="button"
										class={iconButton}
										disabled={busy}
										aria-label={$_('series.remove', { values: { title: name } })}
										onclick={() => (parts = parts.filter((x) => threadKey(x) !== threadKey(p)))}
									>
										<XIcon class="size-4" aria-hidden="true" />
									</button>
								</li>
							{/each}
						</ol>
					{:else}
						<p
							class="rounded-md border border-dashed border-border px-3 py-3 text-sm text-muted-foreground"
						>
							{$_('series.empty_note')}
						</p>
					{/if}
				</div>

				<Dialog.Footer class="gap-2 sm:justify-between">
					<Button
						type="button"
						variant="ghost"
						class="text-destructive hover:text-destructive"
						disabled={busy}
						onclick={() => (confirming = true)}
					>
						{$_('series.delete')}
					</Button>
					<div class="flex flex-col-reverse gap-2 sm:flex-row">
						<Button type="button" variant="outline" disabled={busy} onclick={() => (open = false)}>
							{$_('common.cancel')}
						</Button>
						<Button type="submit" disabled={busy}>{$_('common.save')}</Button>
					</div>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
