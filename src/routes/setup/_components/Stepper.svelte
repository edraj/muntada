<!--
  The wizard's progress: numbered steps, done ones checked, the current one marked.
  Props: step (1-based current step), labels (translated, one per step).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CheckIcon from '@lucide/svelte/icons/check';
	import { cn } from '$lib/utils';

	let { step, labels }: { step: number; labels: string[] } = $props();
</script>

<ol aria-label={$_('setup.steps_label')} class="flex items-center gap-1 sm:gap-2">
	{#each labels as label, i (i)}
		{@const n = i + 1}
		<li
			class="flex min-w-0 flex-1 items-center gap-2"
			aria-current={n === step ? 'step' : undefined}
		>
			<span
				class={cn(
					'flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
					n < step && 'border-primary bg-primary text-primary-foreground',
					n === step && 'border-primary text-primary',
					n > step && 'border-border text-muted-foreground'
				)}
			>
				{#if n < step}
					<CheckIcon class="size-4" aria-hidden="true" />
				{:else}
					{n}
				{/if}
			</span>
			<!-- six labels do not fit one row: only the current one shows, the rest are for screen readers -->
			<span
				class={cn(
					n === step ? 'hidden shrink-0 text-sm font-medium text-foreground sm:inline' : 'sr-only'
				)}
			>
				{label}
			</span>
			{#if n === step}
				<span class="sr-only sm:hidden">{label}</span>
			{/if}
			{#if n < labels.length}
				<span class="h-px min-w-2 flex-1 bg-border" aria-hidden="true"></span>
			{/if}
		</li>
	{/each}
</ol>
