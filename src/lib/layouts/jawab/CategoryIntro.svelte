<!--
  Jawab's category intro: the description, then the sub-categories as a row of chips.
  Props: category, parent, subs.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import type { CategoryIntroProps } from '../types';

	let { category, subs }: CategoryIntroProps = $props();

	const description = $derived(pickText(category.description, i18n.locale));
</script>

{#if description}
	<p class="max-w-prose text-sm text-muted-foreground" dir="auto">{description}</p>
{/if}
{#if subs.length}
	<nav aria-label={$_('jawab.lists.subcategories')}>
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
