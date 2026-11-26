<!--
  A wiki thread's "Wiki" mark (model/wiki.ts), as every layout's opening post draws it beside its
  pinned and closed marks: an icon and the word, its title saying who may edit the text. Drawn
  from the thread's own flag (nothing is stored before "Update forum" brings wiki posts).
  Props: class? (the layout's mark style).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import NotebookPenIcon from '@lucide/svelte/icons/notebook-pen';
	import { cn } from '$lib/utils';

	let { class: className = '' }: { class?: string } = $props();
</script>

<span
	class={cn('inline-flex items-center gap-1', className)}
	title={$_('wiki.badge_hint')}
	data-testid="wiki-badge"
>
	<NotebookPenIcon class="size-3.5 shrink-0" aria-hidden="true" />{$_('wiki.badge')}
	<span class="sr-only">: {$_('wiki.badge_hint')}</span>
</span>
