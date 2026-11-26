<!--
  The "?" button and its popover: a cheat sheet for syntax to type (mostly what has no toolbar
  button). Each row is a label and its literal syntax. No props.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CircleQuestionMarkIcon from '@lucide/svelte/icons/circle-question-mark';
	import * as Popover from '$lib/components/ui/popover';
	import { i18n } from '$lib/i18n';

	// a click outside closes the popover; focus stays where the person clicked
	let outside = false;

	// each row's label is `post.editor_help_<key>`, or the full key in `label`
	const ROWS: readonly { key: string; syntax: string; label?: string }[] = [
		{ key: 'highlight', syntax: '<mark>text</mark>' },
		{ key: 'key', syntax: '<kbd>Ctrl</kbd>' },
		{ key: 'sub', syntax: 'H<sub>2</sub>O' },
		{ key: 'sup', syntax: 'm<sup>2</sup>' },
		{ key: 'rtl', syntax: '<p dir="rtl">…</p>' },
		{ key: 'mention', syntax: '@name' },
		{ key: 'spoiler', syntax: '||text||' },
		{ key: 'hidden_block', syntax: '<details><summary>…</summary>…</details>' },
		{ key: 'math_inline', syntax: '$x^2$', label: 'mathdiagrams.help_inline' },
		{ key: 'math_display', syntax: '$$x^2$$', label: 'mathdiagrams.help_display' },
		{ key: 'diagram', syntax: '```mermaid', label: 'mathdiagrams.help_diagram' }
	];
</script>

<Popover.Root>
	<Popover.Trigger
		type="button"
		class="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
		title={$_('post.editor_help')}
		aria-label={$_('post.editor_help')}
	>
		<CircleQuestionMarkIcon class="size-4" aria-hidden="true" />
	</Popover.Trigger>
	<Popover.Content
		role="dialog"
		aria-label={$_('post.editor_help')}
		dir={i18n.dir}
		class="w-80"
		trapFocus={false}
		onInteractOutside={() => (outside = true)}
		onCloseAutoFocus={(e) => {
			if (outside) e.preventDefault();
			outside = false;
		}}
	>
		<p class="text-muted-foreground">{$_('post.editor_help_intro')}</p>
		<dl class="flex flex-col gap-1.5">
			{#each ROWS as row (row.key)}
				<!-- a long syntax wraps under its label -->
				<div class="flex flex-wrap items-baseline justify-between gap-x-3">
					<dt>{$_(row.label ?? `post.editor_help_${row.key}`)}</dt>
					<dd class="min-w-0">
						<code dir="ltr" class="rounded bg-muted px-1 text-xs wrap-anywhere">{row.syntax}</code>
					</dd>
				</div>
			{/each}
		</dl>
	</Popover.Content>
</Popover.Root>
