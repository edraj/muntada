<!--
  A category's place in the forum: its parent's chip, a chevron, then its own chip ("Rengy › News");
  just its chip when it is a top-level category. The parent links to its page only when the reader
  may open it (a members-only parent still shows its name to a visitor, unlinked).
  Props: category (a Category, or a bare key when the category is unknown), size?, chip? (classes
  for each chip), class?.
-->
<script lang="ts">
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import type { Category } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		category: Category | string;
		size?: 'sm' | 'default';
		chip?: string;
		class?: string;
	}

	let { category, size = 'sm', chip, class: className }: Props = $props();

	const parent = $derived(
		typeof category !== 'string' && category.parent && category.parent !== category.key
			? (forum.category(category.parent) ?? null)
			: null
	);
</script>

<span class={cn('inline-flex max-w-full min-w-0 items-center gap-1', className)}>
	{#if parent}
		<CategoryChip category={parent} {size} link={session.access.canRead(parent)} class={chip} />
		<ChevronRightIcon
			class="size-3.5 shrink-0 text-muted-foreground rtl:-scale-x-100"
			aria-hidden="true"
		/>
	{/if}
	<CategoryChip {category} {size} class={chip} />
</span>
