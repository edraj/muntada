<!--
  "Add to series" (round 3, model/series.ts), from the opening post's menu (PostActions) of a thread
  its author wrote and that is in no series yet: pick one of the author's series (its title and how
  many parts it has; a full one can't be picked), or start a new one with a title. The thread joins
  at the end. The box under the opening post (SeriesBox) shows it once it is saved.
  Props: thread, open ($bindable).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber } from '$lib/format';
	import { addToSeries, createSeries, listMySeries } from '$lib/forum/series';
	import { i18n } from '$lib/i18n';
	import { SERIES_TITLE_MAX, hasRoom, titleProblem, type Series } from '$lib/model/series';
	import type { Thread } from '$lib/model/types';
	import { session } from '$lib/state/session.svelte';

	interface Props {
		thread: Thread;
		open?: boolean;
	}

	let { thread, open = $bindable(false) }: Props = $props();

	const uid = $props.id();
	const NEW = '';

	let mine = $state.raw<Series[] | null>(null);
	let loadError = $state(false);
	/** The series picked (its shortname), or NEW for a new one. */
	let picked = $state<string | null>(null);
	let title = $state('');
	let busy = $state(false);
	let showProblem = $state(false);

	const me = $derived(session.user?.shortname ?? null);
	const problem = $derived(picked === NEW ? titleProblem(title) : null);

	async function load(user: string): Promise<void> {
		mine = null;
		loadError = false;
		try {
			const list = await listMySeries(user);
			mine = list;
			// nothing to pick from: straight to a new one
			picked = list.some(hasRoom) ? null : NEW;
		} catch {
			loadError = true;
		}
	}

	// Each opening reads the author's series afresh and starts with nothing picked.
	$effect(() => {
		if (!open || !me) return;
		const user = me;
		picked = null;
		title = '';
		showProblem = false;
		void load(user);
	});

	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (!me || picked === null) {
			showProblem = true;
			return;
		}
		if (problem) {
			showProblem = true;
			return;
		}
		busy = true;
		try {
			let name: string;
			if (picked === NEW) {
				name = (await createSeries(me, title, thread)).title;
			} else {
				const s = mine?.find((x) => x.shortname === picked);
				if (!s || !(await addToSeries(me, s.shortname, thread))) {
					toast.error($_('series.full_or_gone'));
					await load(me);
					return;
				}
				name = s.title;
			}
			toast.success($_('series.added', { values: { title: name } }));
			open = false;
		} catch (err) {
			toast.error($_('series.add_failed'), {
				description: err instanceof Error ? err.message : undefined
			});
		} finally {
			busy = false;
		}
	}

	const option =
		'flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-disabled:cursor-not-allowed has-disabled:opacity-60';
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<form class="flex min-w-0 flex-col gap-4" onsubmit={submit}>
			<Dialog.Header>
				<Dialog.Title>{$_('series.add_title')}</Dialog.Title>
				<Dialog.Description>{$_('series.add_description')}</Dialog.Description>
			</Dialog.Header>

			{#if loadError}
				<p class="text-sm text-destructive" role="alert">
					{$_('series.load_failed')}
					<Button variant="link" class="h-auto p-0" onclick={() => me && load(me)}>
						{$_('common.retry')}
					</Button>
				</p>
			{:else if mine === null}
				<div class="flex flex-col gap-2" aria-busy="true">
					<span class="sr-only">{$_('series.loading')}</span>
					<Skeleton class="h-11" />
					<Skeleton class="h-11" />
				</div>
			{:else}
				<fieldset
					class="flex min-w-0 flex-col gap-2"
					aria-describedby={showProblem && picked === null ? `${uid}-pick` : undefined}
				>
					<legend class="mb-1 text-sm font-medium">{$_('series.pick')}</legend>
					<div class="flex max-h-72 flex-col gap-2 overflow-y-auto">
						{#each mine as s (s.shortname)}
							{@const room = hasRoom(s)}
							<label class={option}>
								<input
									type="radio"
									name="{uid}-series"
									value={s.shortname}
									bind:group={picked}
									disabled={!room || busy}
									class="size-4 shrink-0 accent-primary"
								/>
								<span class="min-w-0 flex-1 break-words"><bdi>{s.title}</bdi></span>
								<span class="shrink-0 text-xs text-muted-foreground tabular-nums">
									{room
										? $_('series.parts_count', {
												values: {
													count: s.parts.length,
													n: formatNumber(s.parts.length, i18n.locale)
												}
											})
										: $_('series.full')}
								</span>
							</label>
						{/each}
						<label class={option}>
							<input
								type="radio"
								name="{uid}-series"
								value={NEW}
								bind:group={picked}
								disabled={busy}
								class="size-4 shrink-0 accent-primary"
							/>
							<span class="font-medium">{$_('series.new')}</span>
						</label>
					</div>
					{#if showProblem && picked === null}
						<p id="{uid}-pick" class="text-sm text-destructive">{$_('series.pick_one')}</p>
					{/if}
				</fieldset>

				{#if picked === NEW}
					<div class="flex flex-col gap-1.5">
						<label for="{uid}-title" class="text-sm font-medium">{$_('series.title_label')}</label>
						<Input
							id="{uid}-title"
							bind:value={title}
							maxlength={SERIES_TITLE_MAX}
							placeholder={$_('series.title_placeholder')}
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
				{/if}
			{/if}

			<Dialog.Footer>
				<Button type="button" variant="outline" disabled={busy} onclick={() => (open = false)}>
					{$_('common.cancel')}
				</Button>
				<Button type="submit" disabled={busy || mine === null}>{$_('series.add_submit')}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
