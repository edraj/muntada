<!--
  The layout picker on Admin › Theme: one card per layout, with a small drawing of its shape,
  its name and one line. `value` is the chosen layout, `saved` the one in use now.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { LAYOUT_KEYS, type LayoutKey } from '$lib/layouts/keys';
	import { cn } from '$lib/utils';

	interface Props {
		value: LayoutKey;
		saved: LayoutKey;
		onchange: (k: LayoutKey) => void;
	}

	let { value, saved, onchange }: Props = $props();
</script>

<div role="group" aria-label={$_('customize.layout_title')} class="grid gap-3 sm:grid-cols-2">
	{#each LAYOUT_KEYS as key (key)}
		<button
			type="button"
			aria-pressed={value === key}
			class={cn(
				'flex flex-col gap-2 rounded-xl border p-2 text-start transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
				value === key ? 'border-primary ring-1 ring-primary' : 'border-border hover:bg-muted'
			)}
			onclick={() => onchange(key)}
		>
			<span
				class="flex h-24 overflow-hidden rounded-lg border border-border bg-background"
				aria-hidden="true"
			>
				{#if key === 'default'}
					<span class="flex w-1/4 flex-col gap-1.5 border-e border-border bg-muted p-2">
						<span class="h-1.5 rounded-full bg-primary"></span>
						<span class="h-1.5 rounded-full bg-muted-foreground/40"></span>
						<span class="h-1.5 rounded-full bg-muted-foreground/40"></span>
					</span>
					<span class="flex flex-1 flex-col justify-around divide-y divide-border px-2">
						{#each [0, 1, 2, 3] as i (i)}
							<span class="flex flex-1 items-center gap-1.5">
								<span class="size-3 rounded-full bg-secondary"></span>
								<span class="h-1.5 flex-1 rounded-full bg-foreground/30"></span>
							</span>
						{/each}
					</span>
				{:else if key === 'saha'}
					<span class="flex w-1/5 flex-col gap-1.5 border-e border-border bg-muted p-2">
						<span class="h-1.5 rounded-full bg-primary"></span>
						<span class="h-1.5 rounded-full bg-muted-foreground/40"></span>
						<span class="h-1.5 rounded-full bg-muted-foreground/40"></span>
					</span>
					<span class="flex flex-1 flex-col gap-1.5 p-2">
						{#each [0, 1] as i (i)}
							<span class="flex flex-1 gap-1.5 rounded border border-border p-1.5">
								<span class="flex flex-1 flex-col justify-center gap-1">
									<span class="h-1.5 w-3/4 rounded-full bg-foreground/50"></span>
									<span class="h-1 rounded-full bg-foreground/30"></span>
									<span class="h-1 w-2/3 rounded-full bg-foreground/30"></span>
								</span>
								<span class="w-1/4 rounded bg-secondary"></span>
							</span>
						{/each}
					</span>
					<span class="flex w-1/5 flex-col gap-1.5 border-s border-border bg-muted p-2">
						<span class="h-1.5 rounded-full bg-foreground/50"></span>
						<span class="h-1 rounded-full bg-muted-foreground/40"></span>
						<span class="h-1 w-2/3 rounded-full bg-muted-foreground/40"></span>
					</span>
				{:else if key === 'classic'}
					<span class="flex flex-1 flex-col">
						<span class="flex h-5 items-center gap-1.5 bg-primary px-2">
							<span class="h-1.5 w-8 rounded-full bg-primary-foreground/80"></span>
							<span class="h-1.5 w-5 rounded-full bg-primary-foreground/40"></span>
						</span>
						<span class="m-2 flex flex-1 flex-col overflow-hidden rounded border border-border">
							<span class="flex h-4 items-center bg-muted px-1.5">
								<span class="h-1.5 w-12 rounded-full bg-foreground/50"></span>
							</span>
							{#each [0, 1, 2] as i (i)}
								<span class="flex flex-1 items-center gap-1.5 border-t border-border px-1.5">
									<span class="h-1.5 flex-1 rounded-full bg-foreground/30"></span>
									<span class="h-1.5 w-4 rounded-full bg-muted-foreground/40"></span>
									<span class="h-1.5 w-6 rounded-full bg-muted-foreground/40"></span>
								</span>
							{/each}
						</span>
					</span>
				{:else if key === 'jawab'}
					<span class="flex flex-1 flex-col">
						<span class="flex h-5 items-center border-b border-border bg-card px-2">
							<span class="h-1.5 w-10 rounded-full bg-foreground/50"></span>
						</span>
						<span class="flex flex-1 flex-col divide-y divide-border px-2">
							{#each [0, 1, 2] as i (i)}
								<span class="flex flex-1 items-center gap-1.5">
									<span class="h-4 w-5 rounded border border-border bg-secondary"></span>
									<span class="h-1.5 flex-1 rounded-full bg-foreground/30"></span>
								</span>
							{/each}
						</span>
					</span>
				{:else if key === 'halqa'}
					<!-- the icon rail, the conversation list, the chat with its bubbles and composer -->
					<span
						class="flex w-[12%] flex-col items-center gap-1.5 border-e border-border bg-card py-2"
					>
						<span class="size-2.5 rounded-full border-2 border-primary"></span>
						<span class="size-2.5 rounded-sm bg-muted-foreground/40"></span>
						<span class="size-2.5 rounded-sm bg-muted-foreground/40"></span>
					</span>
					<span class="flex w-[34%] flex-col gap-1.5 border-e border-border bg-card p-1.5">
						{#each [0, 1, 2] as i (i)}
							<span class={cn('flex items-center gap-1 rounded p-0.5', i === 0 && 'bg-accent')}>
								<span class="size-3 shrink-0 rounded-full bg-secondary"></span>
								<span class="flex flex-1 flex-col gap-0.5">
									<span class="h-1 rounded-full bg-foreground/50"></span>
									<span class="h-1 w-2/3 rounded-full bg-muted-foreground/40"></span>
								</span>
							</span>
						{/each}
					</span>
					<span class="flex flex-1 flex-col justify-end gap-1 p-1.5">
						<span class="h-2.5 w-2/3 rounded-full border border-border bg-card"></span>
						<span class="h-2.5 w-1/2 self-end rounded-full bg-accent"></span>
						<span class="h-3 rounded-full bg-muted"></span>
					</span>
				{:else}
					<span class="m-2 flex-1 rounded bg-muted"></span>
				{/if}
			</span>
			<span class="flex items-center justify-between gap-2 px-0.5">
				<span class="min-w-0 truncate text-sm font-medium">{$_(`customize.layout_${key}`)}</span>
				{#if saved === key}
					<span
						class="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground"
					>
						{$_('customize.layout_in_use')}
					</span>
				{/if}
			</span>
			<span class="px-0.5 text-xs text-muted-foreground">{$_(`customize.layout_${key}_line`)}</span>
		</button>
	{/each}
</div>
