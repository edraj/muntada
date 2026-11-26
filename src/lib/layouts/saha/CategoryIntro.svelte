<!--
  Saha's category intro: on a sub-category its parent's chip (linked when the reader may open it),
  the description, then the sub-categories as a row of chips. Props: category, parent, subs.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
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
				class="self-start max-md:min-h-11"
			/>
		{/if}
		{#if description}
			<p class="max-w-prose text-sm text-muted-foreground" dir="auto">{description}</p>
		{/if}
	</div>
{/if}
{#if subs.length}
	<nav aria-label={$_('saha.lists.subcategories')}>
		<ul class="m-0 flex list-none flex-wrap gap-2 p-0">
			{#each subs as c (c.key)}
				<li>
					<a
						href={href(`/c/${encodeURIComponent(c.key)}`)}
						class="inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-sm text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:min-h-9"
					>
						<span
							class="size-2.5 shrink-0 rounded-sm bg-muted-foreground"
							style:background-color={c.color || null}
							aria-hidden="true"
						></span>
						<bdi>{pickText(c.name, i18n.locale) || c.key}</bdi>
					</a>
				</li>
			{/each}
		</ul>
	</nav>
{/if}
