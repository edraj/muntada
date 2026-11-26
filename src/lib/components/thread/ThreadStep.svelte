<!--
  The previous or next thread of the list the thread was opened from (`k` / `j` while no post is
  focused), disabled at the list's end.
  Props: url (the thread's address; null: none), dir ('prev' | 'next'), class?, labelled? (true:
  "Previous" / "Next" beside the icon from 640px up; else the icon alone, with the label as its
  title).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import ChevronUpIcon from '@lucide/svelte/icons/chevron-up';
	import { Button } from '$lib/components/ui/button';
	import { href } from '$lib/nav';

	interface Props {
		url: string | null;
		dir: 'prev' | 'next';
		class?: string;
		labelled?: boolean;
	}

	let { url, dir, class: className, labelled = false }: Props = $props();

	const label = $derived($_(dir === 'prev' ? 'thread.prev_thread' : 'thread.next_thread'));
	const title = $derived(labelled ? undefined : label);
	const Icon = $derived(dir === 'prev' ? ChevronUpIcon : ChevronDownIcon);
</script>

{#if url}
	<Button
		href={href(url as `/${string}`)}
		variant="outline"
		class={className}
		aria-label={label}
		{title}
		aria-keyshortcuts={dir === 'prev' ? 'k' : 'j'}
	>
		{@render inner()}
	</Button>
{:else}
	<Button variant="outline" class={className} disabled aria-label={label} {title}>
		{@render inner()}
	</Button>
{/if}

{#snippet inner()}
	{#if labelled && dir === 'next'}
		<span class="hidden sm:inline">{$_('thread.next')}</span>
	{/if}
	<Icon aria-hidden="true" />
	{#if labelled && dir === 'prev'}
		<span class="hidden sm:inline">{$_('thread.prev')}</span>
	{/if}
{/snippet}
