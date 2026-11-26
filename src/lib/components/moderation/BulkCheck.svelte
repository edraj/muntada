<!--
  Bulk moderation's checkbox (round 3) on a thread row or a reply, while a moderator is selecting:
  a native checkbox in a 44px target (36px from 768px up), above a card's covering title link.
  A click ticks or unticks its item; shift-click ticks (or unticks) the range from the last one
  clicked (Picker.click, `order()`: the keys as shown). Frozen while a run is going. Tells the
  picker its item while it is on the page, for a range that reaches it.
  Props: picker, key, item, label (its accessible name: "Select “title”"), order (() => the keys
  in the order shown), group? (the `data-bulk-pick` value its page finds the checkboxes by), class?.
-->
<script lang="ts" generics="T">
	import type { Picker } from '$lib/forum/admin/picker.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		picker: Picker<T>;
		key: string;
		item: T;
		label: string;
		order: () => readonly string[];
		group?: string;
		class?: string;
	}

	let { picker, key, item, label, order, group = 'rows', class: className }: Props = $props();

	$effect(() => picker.register(key, item));

	function onclick(e: MouseEvent) {
		// the row's own click (select mode toggles a row) must not take it twice
		e.stopPropagation();
		picker.click(key, e.shiftKey, order());
		// a refused click (a run is going) leaves the box as the picker says
		(e.currentTarget as HTMLInputElement).checked = picker.has(key);
	}
</script>

<label
	class={cn(
		'relative z-10 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-muted md:size-9',
		className
	)}
	data-bulk-pick={group}
	data-key={key}
>
	<input
		type="checkbox"
		class="size-4.5 cursor-pointer accent-primary disabled:cursor-default"
		checked={picker.has(key)}
		disabled={picker.busy}
		aria-label={label}
		{onclick}
	/>
</label>
