<!-- /new?category=<key>: the new-thread form for members; a sign-in prompt for visitors. -->
<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import LockIcon from '@lucide/svelte/icons/lock';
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
</script>

<div class="mx-auto flex w-full max-w-3xl flex-col gap-6">
	<h1 class="text-2xl font-semibold">{$_('post.new_thread_title')}</h1>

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
