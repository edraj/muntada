<!-- Default's list heading: the title (with the category's colour and lock), a category's Follow
     and Mute for members (on phones too, at the end of their own row), "New thread" from 768px up (on
     phones the list switcher names the page, so the heading is for screen readers only), then
     the page's intro. -->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import LockIcon from '@lucide/svelte/icons/lock';
	import FollowTopicButton from '$lib/components/forum/FollowTopicButton.svelte';
	import MuteCategoryButton from '$lib/components/forum/MuteCategoryButton.svelte';
	import { Button } from '$lib/components/ui/button';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import type { ListHeadingProps } from '../types';

	let { title, category, newHref, children }: ListHeadingProps = $props();

	const canMute = $derived(!!category && session.isMember && !mutes.refused);
</script>

<div class="max-md:contents md:flex md:flex-wrap md:items-center md:gap-3">
	<h1
		class="sr-only md:not-sr-only md:flex md:items-center md:gap-2.5 md:text-[22px] md:leading-tight md:font-semibold"
	>
		{#if category}
			<span
				class="size-3 shrink-0 rounded-[3px] bg-muted-foreground"
				style:background-color={category.color || null}
				aria-hidden="true"
			></span>
		{/if}
		<bdi>{title}</bdi>
		{#if category?.tier === 'priv'}
			<LockIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
			<span class="sr-only">{$_('front.private_category')}</span>
		{/if}
	</h1>
	{#if canMute && category}
		<div class="flex items-center gap-2 max-md:self-end md:ms-auto">
			<FollowTopicButton kind="category" target={category.key} name={title} class="h-9 md:h-10" />
			<MuteCategoryButton {category} class="h-9 md:h-10" />
		</div>
	{/if}
	{#if newHref}
		<Button
			href={newHref}
			class={cn('hidden h-10 gap-2.5 px-3.5 md:inline-flex', !canMute && 'ms-auto')}
			aria-keyshortcuts="n"
		>
			{$_('listpages.new_thread')}
		</Button>
	{/if}
</div>

{@render children?.()}
