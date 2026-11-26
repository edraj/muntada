<!--
  "Publish later" in the new-thread form (feature 13): off, the thread is posted now; on, a date
  and time 5 minutes to 90 days ahead (the author's own zone), and the thread waits in the
  author's Scheduled posts until then. The form shows it only while montada_jobs runs
  (forum/scheduled.ts cachedJobs).
  Props: at ($bindable: the datetime-local value, null while off), error? (scheduleError's
  reason), disabled?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ClockIcon from '@lucide/svelte/icons/clock';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import {
		SCHEDULE_MAX_MS,
		SCHEDULE_MIN_MS,
		localInputValue,
		type ScheduleError
	} from '$lib/forum/scheduled';
	import { href } from '$lib/nav';

	interface Props {
		at?: string | null;
		error?: ScheduleError | null;
		disabled?: boolean;
	}

	let { at = $bindable(null), error = null, disabled = false }: Props = $props();

	const uid = $props.id();

	const QUARTER_MS = 15 * 60_000;

	/** An hour from now, on the next quarter hour: a time that is fine as it stands. */
	function suggestion(): string {
		const t = Date.now() + 60 * 60_000;
		return localInputValue(new Date(Math.ceil(t / QUARTER_MS) * QUARTER_MS));
	}

	function toggle(on: boolean): void {
		at = on ? suggestion() : null;
	}

	// the input's own bounds (the form checks again when it posts)
	const min = $derived(at !== null ? localInputValue(new Date(Date.now() + SCHEDULE_MIN_MS)) : '');
	const max = $derived(at !== null ? localInputValue(new Date(Date.now() + SCHEDULE_MAX_MS)) : '');
</script>

<div class="flex flex-col gap-2 rounded-lg border border-border p-3" data-testid="publish-later">
	<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
		<div class="flex items-center gap-2">
			<Checkbox
				id="{uid}-later"
				checked={at !== null}
				onCheckedChange={(c) => toggle(c === true)}
				{disabled}
			/>
			<Label for="{uid}-later" class="inline-flex items-center gap-1.5">
				<ClockIcon class="size-4 text-muted-foreground" aria-hidden="true" />
				{$_('scheduled.later_label')}
			</Label>
		</div>
		<a
			href={href('/scheduled')}
			class="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
		>
			{$_('scheduled.your_scheduled')}
		</a>
	</div>
	{#if at !== null}
		<div class="flex flex-col gap-1.5">
			<Label for="{uid}-at">{$_('scheduled.later_time')}</Label>
			<Input
				id="{uid}-at"
				type="datetime-local"
				class="w-auto max-w-full self-start"
				bind:value={at}
				{min}
				{max}
				{disabled}
				aria-invalid={error ? true : undefined}
				aria-describedby="{uid}-hint"
			/>
			{#if error}
				<p class="text-xs text-destructive" role="alert">{$_(`scheduled.err_${error}`)}</p>
			{/if}
			<p id="{uid}-hint" class="text-xs text-muted-foreground">{$_('scheduled.later_hint')}</p>
		</div>
	{/if}
</div>
