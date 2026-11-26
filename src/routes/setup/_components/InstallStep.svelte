<!--
  Step 4: run the idempotent installer with a live checklist, its steps grouped by category
  (setup/checklist.ts): one row per category with its steps' status rolled up ("3 of 8" while it
  runs), its steps listed when opened, and a failed step named under its row (the row opens). A
  failed run can be retried (each step creates only what is missing). On an installed forum (admin mode) the same step
  updates it (wizard.update: the installer with its stored settings, review C1), converges the
  custom roles on the server (a role it could not converge fails the update; a server that does
  not enforce folder content rules is pointed out), re-applies member tags to everyone with its
  progress ("12 of 40"; the people it could not update are toasted and listed, and the update
  still counts as done), then shows what the follow plugin check found. Props: wizard.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import CircleDashedIcon from '@lucide/svelte/icons/circle-dashed';
	import CircleXIcon from '@lucide/svelte/icons/circle-x';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import FailedPeople from '$lib/components/admin/FailedPeople.svelte';
	import RunProgress from '$lib/components/admin/RunProgress.svelte';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { checklistRows, type ChecklistRow } from '$lib/setup/checklist';
	import { stepLabel } from '$lib/setup/installer';
	import { REAPPLY_STEP, type StepStatus, type Wizard } from '$lib/setup/wizard.svelte';
	import { cn } from '$lib/utils';
	import FollowAlertsNote from './FollowAlertsNote.svelte';
	import FormError from '../../(auth)/login/_components/FormError.svelte';

	let { wizard }: { wizard: Wizard } = $props();

	const updating = $derived(wizard.mode === 'admin');
	/** The step's words: install, or update an installed forum. */
	const say = (install: string, update: string) => $_(updating ? update : install);
	const n = (v: number) => formatNumber(v, i18n.locale);

	async function run(): Promise<void> {
		if (!updating) return wizard.install();
		await wizard.update();
		// the update is done; member tags it could not apply are toasted, and listed below
		const count = wizard.reapplyFailed.length;
		if (count) toast.error($_('membertags.wizard_failed', { values: { count, n: n(count) } }));
		else if (wizard.progress[REAPPLY_STEP] === 'failed') toast.error($_('membertags.wizard_error'));
	}

	/** A step's name (member tags' Re-apply has its words with the other member tags strings). */
	const label = (id: string) =>
		id === REAPPLY_STEP ? $_('membertags.wizard_step') : $_(stepLabel(id));

	const rows = $derived(checklistRows(wizard.progress, wizard.stepErrors));
	const failed = $derived(rows.some((r) => r.status === 'failed'));
	/** A row's name: its category's, or its one step's when no category names it. */
	const rowLabel = (r: ChecklistRow) => (r.labelKey ? $_(r.labelKey) : label(r.steps[0].id));
	/** The update went through, but member tags are not applied to everyone. */
	const tagsBehind = $derived(wizard.installed && wizard.progress[REAPPLY_STEP] === 'failed');

	const ICONS: Record<StepStatus, typeof CircleCheckIcon> = {
		pending: CircleDashedIcon,
		running: LoaderIcon,
		created: CircleCheckIcon,
		exists: CircleCheckIcon,
		updated: CircleCheckIcon,
		failed: CircleXIcon
	};

	/** A status icon's color. */
	const tone = (status: StepStatus) =>
		status === 'pending'
			? 'text-muted-foreground'
			: status === 'running'
				? 'animate-spin text-primary'
				: status === 'failed'
					? 'text-destructive'
					: 'text-primary';
</script>

<!-- A row's icon, name, status ("3 of 8" while a category runs) and its failed step's error. -->
{#snippet head(row: ChecklistRow)}
	{@const Icon = ICONS[row.status]}
	{@const many = row.steps.length > 1}
	<Icon class={cn('mt-0.5 size-4 shrink-0', tone(row.status))} aria-hidden="true" />
	<div class="flex min-w-0 flex-1 flex-col gap-0.5">
		<div class="flex flex-wrap items-center justify-between gap-x-3">
			<span class="text-sm font-medium">{rowLabel(row)}</span>
			<span
				class={cn(
					'text-xs',
					row.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'
				)}
			>
				{$_(`setup.status_${row.status}`)}
				{#if many && row.status === 'running'}
					<span class="tabular-nums">
						{$_('setup.group_progress', {
							values: { done: n(row.done), total: n(row.steps.length) }
						})}
					</span>
				{/if}
			</span>
		</div>
		{#if row.failed?.error}
			<p class="text-xs break-words text-destructive" dir="auto">
				{many ? `${label(row.failed.id)}: ` : ''}{row.failed.error}
			</p>
		{/if}
	</div>
	{#if many}
		<ChevronRightIcon
			class="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 rtl:-scale-x-100 rtl:group-open:-rotate-90"
			aria-hidden="true"
		/>
	{:else}
		<!-- the chevron's room, so every row's status lines up -->
		<span class="size-4 shrink-0" aria-hidden="true"></span>
	{/if}
{/snippet}

<div class="flex flex-col gap-4">
	<p class="text-sm text-muted-foreground">{say('setup.install_intro', 'setup.update_intro')}</p>

	<ul class="flex flex-col divide-y divide-border rounded-xl border border-border">
		{#each rows as row (row.id)}
			<li data-testid="install-group" data-group={row.id}>
				{#if row.steps.length > 1}
					<details class="group" open={row.status === 'failed'}>
						<summary
							class="flex cursor-pointer list-none items-start gap-3 px-4 py-2.5 [&::-webkit-details-marker]:hidden"
						>
							{@render head(row)}
						</summary>
						<ul class="flex flex-col gap-1.5 border-t border-border/60 py-2.5 ps-11 pe-4">
							{#each row.steps as s (s.id)}
								{@const Icon = ICONS[s.status]}
								<li class="flex items-start gap-2 text-xs" data-testid="install-step">
									<Icon class={cn('mt-px size-3.5 shrink-0', tone(s.status))} aria-hidden="true" />
									<span class="min-w-0 flex-1">{label(s.id)}</span>
									<span
										class={s.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}
									>
										{$_(`setup.status_${s.status}`)}
									</span>
								</li>
							{/each}
						</ul>
					</details>
				{:else}
					<div class="flex items-start gap-3 px-4 py-2.5">{@render head(row)}</div>
				{/if}
			</li>
		{/each}
	</ul>

	{#if wizard.enforceOff}
		<p
			class="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
			role="alert"
			data-testid="enforce-off"
		>
			<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
			<span>{$_('roles.warn_enforce_off')}</span>
		</p>
	{/if}

	{#if wizard.reapply}
		<RunProgress
			title={$_('membertags.reapply_title')}
			done={wizard.reapply.done}
			total={wizard.reapply.total}
			hint={$_('membertags.wizard_hint')}
		/>
	{:else if wizard.reapplyFailed.length}
		<FailedPeople
			message={$_('membertags.wizard_failed', {
				values: { count: wizard.reapplyFailed.length, n: n(wizard.reapplyFailed.length) }
			})}
			people={wizard.reapplyFailed}
			testid="reapply-failed"
		/>
	{/if}

	<p class="flex items-center gap-2 text-sm font-medium text-foreground" aria-live="polite">
		{#if tagsBehind}
			<CircleCheckIcon class="size-4 text-primary" aria-hidden="true" />
			{$_('membertags.wizard_done_partial')}
		{:else if wizard.installed}
			<CircleCheckIcon class="size-4 text-primary" aria-hidden="true" />
			{say('setup.install_done', 'setup.update_done')}
		{:else if wizard.busy}
			<span class="sr-only">{say('setup.installing', 'setup.updating')}</span>
		{/if}
	</p>

	{#if !wizard.installed}
		<FormError error={wizard.error} />
		<div>
			<Button onclick={run} disabled={wizard.busy} aria-busy={wizard.busy}>
				{#if wizard.busy}
					<LoaderIcon class="animate-spin" aria-hidden="true" />
					{say('setup.installing', 'setup.updating')}
				{:else if failed}
					{say('setup.install_retry', 'setup.update_retry')}
				{:else}
					{say('setup.install_start', 'setup.update_start')}
				{/if}
			</Button>
		</div>
	{/if}

	{#if updating}
		<FollowAlertsNote {wizard} />
	{/if}
</div>
