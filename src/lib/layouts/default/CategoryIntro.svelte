<!-- Default's category intro: the parent chip (linked when the reader may open it), the
     description and the sub-forum chips. -->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { session } from '$lib/state/session.svelte';
	import type { CategoryIntroProps } from '../types';

	let { category, parent, subs }: CategoryIntroProps = $props();

	const description = $derived(pickText(category.description, i18n.locale));
</script>

{#if parent || description}
	<div class="flex flex-col gap-1">
		{#if parent}
			<CategoryChip
				category={parent}
				size="sm"
				link={session.access.canRead(parent)}
				class="self-start"
			/>
		{/if}
		{#if description}
			<p class="max-w-prose text-sm text-muted-foreground" dir="auto">{description}</p>
		{/if}
	</div>
{/if}
{#if subs.length}
	<nav class="flex flex-wrap items-center gap-2" aria-label={$_('listpages.subforums')}>
		<span class="text-xs font-medium text-muted-foreground">{$_('listpages.subforums')}</span>
		{#each subs as sub (sub.key)}
			<CategoryChip category={sub} class="min-h-8 rounded-full border border-border bg-card px-3" />
		{/each}
	</nav>
{/if}
