<!--
  The chat pane beside a conversation list (from 64rem), before a thread is opened: Halqa's ring and
  a line saying to pick a conversation. Held in view like the list column (under the announcement
  bar while it shows). No props.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import Ring from './Ring.svelte';
</script>

<div
	class="sticky top-[var(--announce-top,0px)] flex h-[calc(100dvh-var(--announce-top,0px))] min-w-0 flex-1 flex-col items-center justify-center gap-3 px-8 text-center"
	data-testid="halqa-chat-empty"
>
	<Ring class="size-14 text-muted-foreground/60" />
	<p class="text-base font-semibold text-foreground">{$_('halqa.shell.pick')}</p>
	<p class="max-w-xs text-sm text-muted-foreground">{$_('halqa.shell.pick_hint')}</p>
</div>
