<!--
  Optional poll for a new thread. `poll` is null until "Add a poll"; clean it with cleanPoll()
  before saving. `closes_at` is kept as an ISO (UTC) instant; the input shows local time.
  Props: poll ($bindable Poll | null), errors? (from cleanPoll), disabled?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ChartBarIcon from '@lucide/svelte/icons/chart-bar';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { MAX_POLL_OPTIONS, type PollErrors } from '$lib/forum/posting';
	import type { Poll } from '$lib/model/types';

	interface Props {
		poll?: Poll | null;
		errors?: PollErrors;
		disabled?: boolean;
	}

	let { poll = $bindable(null), errors = {}, disabled = false }: Props = $props();

	const uid = $props.id();

	function nextKey(p: Poll): string {
		const n = p.options.reduce((m, o) => Math.max(m, Number(/^o(\d+)$/.exec(o.key)?.[1] ?? 0)), 0);
		return `o${n + 1}`;
	}

	function start(): void {
		poll = {
			question: '',
			options: [
				{ key: 'o1', label: '' },
				{ key: 'o2', label: '' }
			],
			multiple: false,
			closes_at: null
		};
	}

	function update(change: Partial<Poll>): void {
		if (poll) poll = { ...poll, ...change };
	}

	function setOption(key: string, label: string): void {
		if (poll) update({ options: poll.options.map((o) => (o.key === key ? { ...o, label } : o)) });
	}

	function addOption(): void {
		if (poll && poll.options.length < MAX_POLL_OPTIONS)
			update({ options: [...poll.options, { key: nextKey(poll), label: '' }] });
	}

	function removeOption(key: string): void {
		if (poll && poll.options.length > 2)
			update({ options: poll.options.filter((o) => o.key !== key) });
	}

	const pad = (n: number) => String(n).padStart(2, '0');

	/** ISO instant → the value of a datetime-local input (local wall-clock time). */
	function toLocalInput(iso: string | null): string {
		if (!iso) return '';
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return '';
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
	}

	function setCloses(local: string): void {
		const d = local ? new Date(local) : null; // datetime-local values parse as local time
		update({ closes_at: d && !Number.isNaN(d.getTime()) ? d.toISOString() : null });
	}

	const closesError = $derived(
		errors.closes_at === 'past'
			? $_('post.poll_closes_past')
			: errors.closes_at
				? $_('post.poll_closes_invalid')
				: ''
	);
</script>

{#if !poll}
	<Button variant="outline" size="sm" onclick={start} {disabled}>
		<ChartBarIcon />
		{$_('post.poll_add')}
	</Button>
{:else}
	<fieldset class="flex flex-col gap-3 rounded-[10px] border border-border p-4" {disabled}>
		<legend class="sr-only">{$_('post.poll')}</legend>
		<div class="flex items-center gap-2">
			<span class="flex items-center gap-2 text-sm font-semibold" aria-hidden="true">
				<ChartBarIcon class="size-4" />
				{$_('post.poll')}
			</span>
			<Button variant="ghost" size="sm" class="ms-auto" onclick={() => (poll = null)}>
				<XIcon />
				{$_('post.poll_remove')}
			</Button>
		</div>

		<div class="flex flex-col gap-1.5">
			<Label for="{uid}-q">{$_('post.poll_question')}</Label>
			<Input
				id="{uid}-q"
				value={poll.question}
				oninput={(e) => update({ question: e.currentTarget.value })}
				maxlength={200}
				aria-invalid={errors.question ? true : undefined}
				dir="auto"
			/>
			{#if errors.question}
				<p class="text-xs text-destructive">{$_('post.poll_question_required')}</p>
			{/if}
		</div>

		<div class="flex flex-col gap-1.5">
			<span class="text-sm font-medium" id="{uid}-opts">{$_('post.poll_options')}</span>
			<ol class="flex flex-col gap-2" aria-labelledby="{uid}-opts">
				{#each poll.options as o, i (o.key)}
					<li class="flex items-center gap-2">
						<Input
							value={o.label}
							oninput={(e) => setOption(o.key, e.currentTarget.value)}
							maxlength={100}
							aria-label={$_('post.poll_option_n', { values: { n: i + 1 } })}
							aria-invalid={errors.options && !o.label.trim() ? true : undefined}
							dir="auto"
						/>
						<Button
							variant="ghost"
							size="icon-sm"
							onclick={() => removeOption(o.key)}
							disabled={disabled || poll.options.length <= 2}
							aria-label={$_('post.poll_option_remove', { values: { n: i + 1 } })}
						>
							<XIcon />
						</Button>
					</li>
				{/each}
			</ol>
			{#if errors.options}
				<p class="text-xs text-destructive">
					{$_('post.poll_options_count', { values: { max: MAX_POLL_OPTIONS } })}
				</p>
			{/if}
			{#if poll.options.length < MAX_POLL_OPTIONS}
				<Button variant="outline" size="sm" class="self-start" onclick={addOption}>
					<PlusIcon />
					{$_('post.poll_option_add')}
				</Button>
			{/if}
		</div>

		<div class="flex flex-wrap items-end gap-4">
			<div class="flex items-center gap-2">
				<Checkbox
					id="{uid}-multi"
					checked={poll.multiple}
					onCheckedChange={(c) => update({ multiple: c === true })}
				/>
				<Label for="{uid}-multi">{$_('post.poll_multiple')}</Label>
			</div>
			<div class="flex flex-col gap-1.5">
				<Label for="{uid}-closes">{$_('post.poll_closes_at')}</Label>
				<Input
					id="{uid}-closes"
					type="datetime-local"
					class="w-auto"
					value={toLocalInput(poll.closes_at)}
					onchange={(e) => setCloses(e.currentTarget.value)}
					aria-invalid={closesError ? true : undefined}
				/>
			</div>
		</div>
		{#if closesError}
			<p class="text-xs text-destructive">{closesError}</p>
		{/if}
		<p class="text-xs text-muted-foreground">{$_('post.poll_public_note')}</p>
	</fieldset>
{/if}
