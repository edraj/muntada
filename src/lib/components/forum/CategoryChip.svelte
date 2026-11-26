<!--
  A category's colored chip (dot + name), linking to /c/<key>.
  Props: category (a Category, or a bare key when the category is unknown), link? (true),
  size? ('sm' | 'default'), class?.
-->
<script lang="ts">
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import type { Category } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { cn } from '$lib/utils';

	interface Props {
		category: Category | string;
		link?: boolean;
		size?: 'sm' | 'default';
		class?: string;
	}

	let { category, link = true, size = 'default', class: className }: Props = $props();

	const key = $derived(typeof category === 'string' ? category : category.key);
	const name = $derived(
		typeof category === 'string' ? category : pickText(category.name, i18n.locale) || category.key
	);
	const color = $derived(typeof category === 'string' ? '' : category.color);
	const classes = $derived(
		cn(
			'inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md text-muted-foreground',
			size === 'sm' ? 'text-xs' : 'text-sm',
			link && 'hover:text-foreground',
			className
		)
	);
</script>

{#snippet inner()}
	<span
		class={cn('shrink-0 rounded-sm bg-muted-foreground', size === 'sm' ? 'size-2.5' : 'size-3')}
		style:background-color={color || null}
		aria-hidden="true"
	></span>
	<bdi class="truncate">{name}</bdi>
{/snippet}

{#if link}
	<a href={href(`/c/${encodeURIComponent(key)}`)} class={classes}>{@render inner()}</a>
{:else}
	<span class={classes}>{@render inner()}</span>
{/if}
