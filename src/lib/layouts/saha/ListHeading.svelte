<!--
  Saha's list heading: the title (with the category's colour and lock), a category's Follow and Mute for
  members, and "New thread"; for
  members who may start a thread, a "Start a thread" box that opens the new-thread page (in the
  category, on a category page); from 768px up the order tabs (the lists that are not per-member,
  the current one marked), then the page's intro. Props: title, category, newHref, children.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import LockIcon from '@lucide/svelte/icons/lock';
	import PencilIcon from '@lucide/svelte/icons/pen-line';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import FollowTopicButton from '$lib/components/forum/FollowTopicButton.svelte';
	import MuteCategoryButton from '$lib/components/forum/MuteCategoryButton.svelte';
	import { Button } from '$lib/components/ui/button';
	import { href, listUrl, listsFor, navAt } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import type { ListHeadingProps } from '../types';

	let { title, category, newHref, children }: ListHeadingProps = $props();

	const at = $derived(navAt(page.url.pathname, forum.settings));
	// Tabs only on the list pages, and never the per-member lists.
	const tabs = $derived(at && 'list' in at ? listsFor(false) : []);
	const me = $derived(session.isMember ? (session.user?.shortname ?? null) : null);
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

{#if me && newHref}
	<a
		href={newHref}
		class="flex min-h-12 items-center gap-3 rounded-xl border border-border bg-card px-4 text-sm text-muted-foreground hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
		data-testid="saha-start"
	>
		<Avatar user={me} size="sm" />
		<span class="flex-1">{$_('saha.lists.start_thread')}</span>
		<PencilIcon class="size-4" aria-hidden="true" />
	</a>
{/if}

{#if tabs.length}
	<nav aria-label={$_('saha.lists.order')} class="hidden md:block" data-testid="saha-order">
		<ul class="m-0 flex list-none gap-1 p-0">
			{#each tabs as k (k)}
				{@const here = !!at && 'list' in at && at.list === k}
				<li>
					<a
						href={href(listUrl(k, forum.settings))}
						aria-current={here ? 'page' : undefined}
						class={cn(
							'inline-flex min-h-9 items-center rounded-lg px-3 text-sm text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
							here && 'bg-muted font-semibold'
						)}
					>
						{$_(`shell.list_${k}`)}
					</a>
				</li>
			{/each}
		</ul>
	</nav>
{/if}
