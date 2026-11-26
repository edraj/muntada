<!--
  A list row's "Duplicate" mark (model/duplicates.ts), drawn in place of "Closed" on a thread staff
  marked a duplicate of another: an icon and the word, its title saying what it means. Drawn from
  the thread's own mark (nothing is stored before "Update forum" brings duplicates).
  Props: class? (the layout's mark style).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import { cn } from '$lib/utils';

	let { class: className = '' }: { class?: string } = $props();
</script>

<span
	class={cn('inline-flex items-center gap-1', className)}
	title={$_('duplicates.chip_hint')}
	data-testid="duplicate-chip"
>
	<CopyIcon class="size-3 shrink-0" aria-hidden="true" />{$_('duplicates.chip')}
	<span class="sr-only">: {$_('duplicates.chip_hint')}</span>
</span>
