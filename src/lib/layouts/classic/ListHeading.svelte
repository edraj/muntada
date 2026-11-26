<!-- Classic's list heading: the title (with the category's colour and lock), a category's Follow
     and Mute for members, and "New thread", then the page's intro. Props: title, category, newHref,
     children (the intro). -->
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

<div class="flex flex-wrap items-center gap-3">
	<h1 class="flex min-w-0 items-center gap-2.5 text-[22px] leading-tight font-semibold">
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
		<div class="ms-auto flex items-center gap-2">
			<FollowTopicButton kind="category" target={category.key} name={title} class="h-11 md:h-10" />
			<MuteCategoryButton {category} class="h-11 md:h-10" />
		</div>
	{/if}
	{#if newHref}
		<Button
			href={newHref}
			class={cn('h-11 gap-2.5 px-3.5 md:h-10', !canMute && 'ms-auto')}
			aria-keyshortcuts="n"
		>
			{$_('listpages.new_thread')}
		</Button>
	{/if}
</div>

{@render children?.()}
