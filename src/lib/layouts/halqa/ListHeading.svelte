<!--
  Halqa's list heading. Inside Halqa's shell the list column's header already holds the forum's
  name, New thread, the search and the tabs, so this is only the title: on a category page its
  name (with its colour and lock) and, for members, its Follow and Mute; on Latest and Following a heading for
  screen readers alone (the tabs show which list it is); on Top this week the list's name. Beside a
  thread the title is a second-level heading: the thread's is the page's. On a page of its own
  (Saved, or a category set to Halqa inside another layout's shell) the title, Follow, Mute and New
  thread. Then what the page adds under it (`children`: a category's intro, a newcomer's threads
  waiting for review), on the rows' edge in the list column. Props: title, category, newHref,
  children.
-->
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
	import { halqaShell, isBeside } from './context';

	let { title, category, newHref, children }: ListHeadingProps = $props();

	const shell = halqaShell();
	const level = isBeside() ? 'h2' : 'h1';
	/** Drawn in the list column (not on a page of its own, as Saved). */
	const inColumn = $derived(!!shell?.current);
	const canMute = $derived(!!category && session.isMember && !mutes.refused);
	/** Latest and Following in the list column: the tabs say which list it is. */
	const tabbed = $derived(
		!category &&
			!!shell?.current &&
			'list' in shell.current &&
			(shell.current.list === 'latest' || shell.current.list === 'following')
	);
</script>

{#if inColumn && tabbed}
	<svelte:element this={level} class="sr-only">{title}</svelte:element>
{:else}
	<div class={cn('flex flex-wrap items-center gap-x-3 gap-y-2', inColumn && 'px-3 pt-1')}>
		<svelte:element
			this={level}
			class={cn(
				'flex min-w-0 items-center gap-2 leading-tight font-bold',
				inColumn ? 'text-lg' : 'text-[22px]'
			)}
		>
			{#if category}
				<span
					class="size-3 shrink-0 rounded-full bg-muted-foreground"
					style:background-color={category.color || null}
					aria-hidden="true"
				></span>
			{/if}
			<bdi class="min-w-0 truncate">{title}</bdi>
			{#if category?.tier === 'priv'}
				<LockIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
				<span class="sr-only">{$_('front.private_category')}</span>
			{/if}
		</svelte:element>
		{#if canMute && category}
			<div class="ms-auto flex items-center gap-2">
				<FollowTopicButton kind="category" target={category.key} name={title} class="h-11 md:h-9" />
				<MuteCategoryButton {category} class="h-11 md:h-9" />
			</div>
		{/if}
		{#if newHref && !inColumn}
			<Button
				href={newHref}
				class={cn('h-11 rounded-full px-4 md:h-10', !canMute && 'ms-auto')}
				aria-keyshortcuts="n"
			>
				{$_('listpages.new_thread')}
			</Button>
		{/if}
	</div>
{/if}

{#if inColumn}
	<!-- the intro and what the page adds (a newcomer's threads waiting for review), on the rows'
	     edge in the list column -->
	<div class="flex flex-col gap-4 px-3 empty:hidden">{@render children?.()}</div>
{:else}
	{@render children?.()}
{/if}
