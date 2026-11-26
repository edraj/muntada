<!--
  Step 4: run the idempotent installer with a live step list; a failed run can be retried
  (each step creates only what is missing). On an installed forum (admin mode) the same step
  updates it (wizard.update: the installer with its stored settings, review C1), converges the
  custom roles on the server (a role it could not converge fails the update; a server that does
  not enforce folder content rules is pointed out), re-applies member tags to everyone with its
  progress ("12 of 40"; the people it could not update are toasted and listed, and the update
  still counts as done), then shows what the follow plugin check found. Props: wizard.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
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

	const entries = $derived(Object.entries(wizard.progress) as [string, StepStatus][]);
	const failed = $derived(entries.some(([, s]) => s === 'failed'));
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
</script>

<div class="flex flex-col gap-4">
	<p class="text-sm text-muted-foreground">{say('setup.install_intro', 'setup.update_intro')}</p>

	<ul class="flex flex-col divide-y divide-border rounded-xl border border-border">
		{#each entries as [id, status] (id)}
			{@const Icon = ICONS[status]}
			<li class="flex items-start gap-3 px-4 py-2.5">
				<Icon
					class={cn(
						'mt-0.5 size-4 shrink-0',
						status === 'pending' && 'text-muted-foreground',
						status === 'running' && 'animate-spin text-primary',
						(status === 'created' || status === 'exists' || status === 'updated') && 'text-primary',
						status === 'failed' && 'text-destructive'
					)}
					aria-hidden="true"
				/>
				<div class="flex min-w-0 flex-1 flex-col gap-0.5">
					<div class="flex flex-wrap items-center justify-between gap-x-3">
						<span class="text-sm font-medium">{label(id)}</span>
						<span
							class={cn(
								'text-xs',
								status === 'failed' ? 'text-destructive' : 'text-muted-foreground'
							)}
						>
							{$_(`setup.status_${status}`)}
						</span>
					</div>
					{#if wizard.stepErrors[id]}
						<p class="text-xs break-words text-destructive" dir="auto">{wizard.stepErrors[id]}</p>
					{/if}
				</div>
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
