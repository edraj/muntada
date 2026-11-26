<!--
  /new?category=<key>: the new-thread form for members, with a small "Read the rules" link while
  the forum has rules (Admin › Settings › Pages); a sign-in prompt for visitors.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import LockIcon from '@lucide/svelte/icons/lock';
	import ScrollTextIcon from '@lucide/svelte/icons/scroll-text';
	import PenSquareIcon from '@lucide/svelte/icons/square-pen';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import NewThreadForm from '$lib/components/post/NewThreadForm.svelte';
	import { Button } from '$lib/components/ui/button';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	const category = $derived(page.url.searchParams.get('category') ?? undefined);
	const loginHref = $derived(
		href(`/login?next=${encodeURIComponent(page.url.pathname + page.url.search)}`)
	);
	const anywhere = $derived(forum.visibleCategories().some((c) => session.access.canStart(c)));
	const rules = $derived(forum.settings?.pages.rules === true);
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6">
	<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
		<h1 class="text-2xl font-semibold">{$_('post.new_thread_title')}</h1>
		{#if rules && session.user && anywhere}
			<a
				href={href('/rules')}
				target="_blank"
				rel="noopener"
				class="inline-flex items-center gap-1.5 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
				data-testid="new-thread-rules"
			>
				<ScrollTextIcon class="size-4" aria-hidden="true" />
				{$_('sitepages.read_rules')}
				<span class="sr-only">{$_('sitepages.new_tab')}</span>
			</a>
		{/if}
	</div>

	{#if !session.user}
		<EmptyState
			icon={LockIcon}
			title={$_('post.sign_in_to_post')}
			description={$_('post.sign_in_to_post_hint')}
		>
			<Button href={loginHref}>{$_('common.sign_in')}</Button>
		</EmptyState>
	{:else if !anywhere}
		<EmptyState
			icon={PenSquareIcon}
			title={$_('post.no_postable_categories')}
			description={$_('post.no_postable_categories_hint')}
		/>
	{:else}
		{#key category}
			<NewThreadForm {category} />
		{/key}
	{/if}
</div>
