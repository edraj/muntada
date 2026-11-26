<!--
  Admin › Settings › Ranks (model/ranks.ts): earned ranks beside members' names. On or off, and the
  ladder: up to RANKS_MAX rungs, each a name in Arabic and English and the points it starts at.
  A forum that never set ranks up starts from the default ladder, switched off; switching on an
  empty ladder fills the default one in. Saved on its own (only `ranks` changes in the stored
  settings), fewest points first. Until "Update forum" wrote its marker the card says so and
  turns its controls off.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import AwardIcon from '@lucide/svelte/icons/award';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { Input } from '$lib/components/ui/input';
	import { Switch } from '$lib/components/ui/switch';
	import { updateSettings } from '$lib/forum/admin/settingsAdmin';
	import { cachedRanksState } from '$lib/forum/ranks';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import {
		RANK_MIN_MAX,
		RANK_NAME_MAX,
		RANKS_MAX,
		blankRanks,
		defaultLadder,
		ranksErrors,
		storedRanks,
		type Ranks
	} from '$lib/model/ranks';
	import { forum } from '$lib/state/forum.svelte';

	const uid = $props.id();
	const ready = $derived(cachedRanksState());
	const needsUpdate = $derived(ready.data === 'needs_update');
	const off = $derived(ready.data !== 'ready');

	let form = $state<Ranks | null>(null);
	let saved = $state('');
	let busy = $state(false);
	let errors = $state<string[]>([]);

	$effect(() => {
		if (!form && forum.settings) load(forum.settings.ranks);
	});

	function load(r: Ranks | null): void {
		form = structuredClone($state.snapshot(r) ?? blankRanks()) as Ranks;
		saved = JSON.stringify(form);
		errors = [];
	}

	const dirty = $derived(form !== null && JSON.stringify(form) !== saved);
	const full = $derived((form?.ladder.length ?? 0) >= RANKS_MAX);

	function setOn(on: boolean): void {
		if (!form) return;
		form.on = on;
		if (on && !form.ladder.length) form.ladder = defaultLadder();
	}

	function add(): void {
		if (!form || full) return;
		const top = form.ladder.reduce((m, r) => Math.max(m, Number(r.min) || 0), 0);
		form.ladder.push({ name: { ar: '', en: '' }, min: form.ladder.length ? top + 1 : 0 });
	}

	function removeAt(i: number): void {
		form?.ladder.splice(i, 1);
	}

	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (!form || off) return;
		const mine = $state.snapshot(form) as Ranks;
		errors = ranksErrors(mine);
		if (errors.length) return;
		const next = storedRanks(mine);
		busy = true;
		try {
			const s = await updateSettings((cur) => ({ ...cur, ranks: next }));
			load(s.ranks);
			await forum.load();
			toast.success($_('ranks.saved'));
		} catch (err) {
			notifyError(err);
		} finally {
			busy = false;
		}
	}
</script>

<Card.Root data-testid="ranks-card">
	<Card.Header>
		<Card.Title class="flex items-center gap-2">
			<AwardIcon class="size-4" aria-hidden="true" />
			{$_('ranks.admin_title')}
		</Card.Title>
		<Card.Description>{$_('ranks.admin_intro')}</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if needsUpdate}
			<div class="mb-4">
				<MemberTagsUpdateHint text={$_('ranks.needs_update')} />
			</div>
		{/if}
		{#if form}
			<form class="flex flex-col gap-4" onsubmit={save} novalidate>
				{#if errors.length}
					<div
						role="alert"
						class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
					>
						<ul class="list-inside list-disc space-y-1">
							{#each errors as err (err)}<li>{$_(err)}</li>{/each}
						</ul>
					</div>
				{/if}

				<div class="flex items-start justify-between gap-4">
					<div class="flex flex-col gap-0.5">
						<label for="{uid}-on" class="text-sm font-medium">{$_('ranks.on')}</label>
						<p class="text-xs text-muted-foreground">{$_('ranks.on_hint')}</p>
					</div>
					<Switch
						id="{uid}-on"
						bind:checked={() => form?.on ?? false, setOn}
						disabled={off || busy}
					/>
				</div>

				<fieldset class="flex min-w-0 flex-col gap-2" disabled={off || busy}>
					<legend class="text-sm font-medium">{$_('ranks.ladder')}</legend>
					<p class="text-xs text-muted-foreground">{$_('ranks.ladder_hint')}</p>
					<!-- the column names, once (each row's fields carry their own labels for screen readers) -->
					<div
						class="hidden gap-2 pt-1 text-xs text-muted-foreground sm:grid sm:grid-cols-[1fr_1fr_8rem_2.25rem]"
						aria-hidden="true"
					>
						<span>{$_('ranks.name_ar')}</span>
						<span>{$_('ranks.name_en')}</span>
						<span>{$_('ranks.min')}</span>
					</div>
					<ol class="m-0 flex list-none flex-col gap-3 p-0 sm:gap-2" data-testid="ranks-ladder">
						{#each form.ladder as rung, i (i)}
							{@const n = formatNumber(i + 1, i18n.locale)}
							<li
								class="grid grid-cols-2 gap-2 rounded-lg border border-border p-2 sm:grid-cols-[1fr_1fr_8rem_2.25rem] sm:border-0 sm:p-0"
								data-testid="rank-row"
							>
								<label class="flex min-w-0 flex-col gap-1">
									<span class="text-xs text-muted-foreground sm:sr-only">
										{$_('ranks.name_ar')}<span class="sr-only">
											· {$_('ranks.row', { values: { n } })}</span
										>
									</span>
									<Input
										bind:value={rung.name.ar}
										lang="ar"
										dir="rtl"
										maxlength={RANK_NAME_MAX}
										data-testid="rank-name-ar"
									/>
								</label>
								<label class="flex min-w-0 flex-col gap-1">
									<span class="text-xs text-muted-foreground sm:sr-only">
										{$_('ranks.name_en')}<span class="sr-only">
											· {$_('ranks.row', { values: { n } })}</span
										>
									</span>
									<Input
										bind:value={rung.name.en}
										lang="en"
										dir="ltr"
										maxlength={RANK_NAME_MAX}
										data-testid="rank-name-en"
									/>
								</label>
								<label class="flex min-w-0 flex-col gap-1">
									<span class="text-xs text-muted-foreground sm:sr-only">
										{$_('ranks.min')}<span class="sr-only">
											· {$_('ranks.row', { values: { n } })}</span
										>
									</span>
									<Input
										type="number"
										bind:value={rung.min}
										min={0}
										max={RANK_MIN_MAX}
										step={1}
										inputmode="numeric"
										dir="ltr"
										class="tabular-nums"
										data-testid="rank-min"
									/>
								</label>
								<div class="flex items-end justify-end">
									<Button
										type="button"
										variant="ghost"
										size="icon"
										class="text-destructive hover:text-destructive"
										aria-label={$_('ranks.remove', { values: { n } })}
										title={$_('ranks.remove', { values: { n } })}
										onclick={() => removeAt(i)}
									>
										<TrashIcon aria-hidden="true" />
									</Button>
								</div>
							</li>
						{/each}
					</ol>
					<div class="flex flex-wrap items-center gap-2">
						<Button type="button" variant="outline" size="sm" disabled={full} onclick={add}>
							<PlusIcon aria-hidden="true" />
							{$_('ranks.add')}
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onclick={() => form && (form.ladder = defaultLadder())}
						>
							{$_('ranks.defaults')}
						</Button>
						<span class="ms-auto text-xs text-muted-foreground tabular-nums" aria-live="polite">
							{$_('ranks.count', {
								values: {
									n: formatNumber(form.ladder.length, i18n.locale),
									max: formatNumber(RANKS_MAX, i18n.locale)
								}
							})}
						</span>
					</div>
				</fieldset>

				<div class="flex items-center justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						disabled={!dirty || busy}
						onclick={() => load(forum.settings?.ranks ?? null)}
					>
						{$_('ranks.discard')}
					</Button>
					<Button type="submit" disabled={!dirty || busy || off}>
						{busy ? $_('ranks.saving') : $_('ranks.save')}
					</Button>
				</div>
			</form>
		{/if}
	</Card.Content>
</Card.Root>
