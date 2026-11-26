<!--
  Rendered Markdown as a post draws it (PostBody, and the forum's Rules and About pages): the
  sanitized HTML in a `.md` block, with its paragraphs, headings, lists, quotes, code, pictures
  and tables styled. Props: html (from renderMarkdown, which sanitizes it), class? (added to the
  block's own).
-->
<script lang="ts">
	import { cn } from '$lib/utils';

	import type { HTMLAttributes } from 'svelte/elements';

	let {
		html,
		class: className,
		el = $bindable(),
		...rest
	}: Omit<HTMLAttributes<HTMLDivElement>, 'class'> & {
		html: string;
		class?: string;
		/** The body's element (PostBody's picture viewer and translation work on it). */
		el?: HTMLElement | null;
	} = $props();
</script>

<div bind:this={el} class={cn('md', className)} dir="auto" {...rest}>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown sanitizes (DOMPurify + media allowlist); PostBody's translation changes only its text nodes' data (translateHtml) -->
	{@html html}
</div>

<style>
	.md
		:global(
			:where(
				p,
				ul,
				ol,
				blockquote,
				pre,
				table,
				h1,
				h2,
				h3,
				h4,
				hr,
				div[data-math],
				div[data-diagram]
			)
		) {
		margin-block: 0.7em;
	}
	.md
		:global(
			:where(
				p,
				ul,
				ol,
				blockquote,
				pre,
				table,
				h1,
				h2,
				h3,
				h4,
				div[data-math],
				div[data-diagram]
			):first-child
		) {
		margin-block-start: 0;
	}
	.md
		:global(
			:where(
				p,
				ul,
				ol,
				blockquote,
				pre,
				table,
				h1,
				h2,
				h3,
				h4,
				div[data-math],
				div[data-diagram]
			):last-child
		) {
		margin-block-end: 0;
	}
	.md :global(a) {
		color: var(--primary);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.md :global(:where(h1, h2, h3, h4)) {
		font-weight: 600;
		line-height: 1.35;
	}
	.md :global(h1) {
		font-size: 1.3em;
	}
	.md :global(h2) {
		font-size: 1.18em;
	}
	.md :global(h3) {
		font-size: 1.08em;
	}
	.md :global(ul) {
		list-style: disc;
		padding-inline-start: 1.5em;
	}
	.md :global(ol) {
		list-style: decimal;
		padding-inline-start: 1.5em;
	}
	.md :global(blockquote) {
		border-inline-start: 3px solid var(--border);
		padding-inline-start: 0.85em;
		color: var(--muted-foreground);
	}
	.md :global(code) {
		border-radius: calc(var(--radius) - 4px);
		background: var(--muted);
		padding: 0.1em 0.3em;
		font-family: ui-monospace, monospace;
		font-size: 0.85em;
	}
	.md :global(pre) {
		overflow-x: auto;
		border-radius: calc(var(--radius) - 2px);
		background: var(--muted);
		padding: 0.75em;
		direction: ltr;
		text-align: start;
		line-height: 1.55;
	}
	.md :global(pre code) {
		background: none;
		padding: 0;
	}
	.md :global(img) {
		max-width: 100%;
		height: auto;
		border-radius: calc(var(--radius) - 2px);
	}
	.md :global(img[data-picture]) {
		cursor: zoom-in;
	}
	.md :global(img[data-picture]:focus-visible) {
		outline: 2px solid var(--ring);
		outline-offset: 2px;
	}
	.md :global(table) {
		display: block;
		overflow-x: auto;
		border-collapse: collapse;
		font-size: 0.9em;
	}
	.md :global(:where(th, td)) {
		border: 1px solid var(--border);
		padding: 0.3em 0.6em;
	}
	.md :global(hr) {
		border-color: var(--border);
	}
	/* a formula or diagram's source, in its placeholder, is its only block: no margins of its own */
	.md :global(:where(div[data-math], div[data-diagram]) > pre) {
		margin-block: 0;
	}
</style>
