<!--
  A centered "nothing here" block.
  Props: title (already translated), description?, icon? (a @lucide/svelte icon component),
  class?, children? (actions, e.g. a Button).
  Usage: <EmptyState title={$_('common.coming_soon')} />
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import InboxIcon from '@lucide/svelte/icons/inbox';
	import { cn } from '$lib/utils';

	interface Props {
		title: string;
		description?: string;
		icon?: typeof InboxIcon;
		class?: string;
		children?: Snippet;
	}

	let { title, description, icon: Icon = InboxIcon, class: className, children }: Props = $props();
</script>

<div
	class={cn(
		'flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border px-6 py-12 text-center',
		className
	)}
>
	<div class="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
		<Icon class="size-6" aria-hidden="true" />
	</div>
	<h2 class="text-base font-semibold text-foreground">{title}</h2>
	{#if description}
		<p class="max-w-prose text-sm text-muted-foreground">{description}</p>
	{/if}
	{#if children}
		<div class="mt-2 flex flex-wrap items-center justify-center gap-2">{@render children()}</div>
	{/if}
</div>
