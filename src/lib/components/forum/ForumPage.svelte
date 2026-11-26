<!--
  The forum's Rules or About page (/rules, /about; model/forumPages.ts): its title, then its
  Markdown drawn as a post's body is, in the main column of every layout. The pages are read from
  /settings/pages here only. A page with no text reads as not found (and its head as noindex);
  admins get a link to the card that edits it.
  Props: key ('rules' | 'about').
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import FileXIcon from '@lucide/svelte/icons/file-x';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import MarkdownBody from '$lib/components/thread/MarkdownBody.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { cachedForumPages } from '$lib/forum/forumPages';
	import { renderMarkdown } from '$lib/markdown';
	import type { ForumPageKey } from '$lib/model/forumPages';
	import { href } from '$lib/nav';
	import { useSeo } from '$lib/seo/page.svelte';
	import { session } from '$lib/state/session.svelte';
	import { markWelcome } from '$lib/state/welcome.svelte';

	let { key }: { key: ForumPageKey } = $props();

	const pages = $derived(cachedForumPages());
	/** The page's text once read ('' when not written); null while it loads or failed. */
	const text = $derived(pages.data ? pages.data[key] : null);
	const missing = $derived(text !== null && !text.trim());
	const html = $derived(text?.trim() ? renderMarkdown(text) : '');

	useSeo(() => ({ kind: 'forumpage', path: `/${key}`, text: missing ? null : text, missing }));

	// The welcome checklist's "Read the forum rules": a signed-in member was shown the rules.
	$effect(() => {
		const user = session.user?.shortname;
		if (key === 'rules' && user && html) markWelcome(user, { rules: true });
	});
</script>

{#if text === null && pages.error}
	<EmptyState title={$_('front.load_failed')} description={pages.error.message}>
		<Button variant="outline" onclick={() => pages.refresh()}>{$_('common.retry')}</Button>
	</EmptyState>
{:else if text === null}
	<div class="mx-auto flex w-full max-w-3xl flex-col gap-4" aria-busy="true">
		<Skeleton class="h-8 w-48" />
		<Skeleton class="h-4 w-full" />
		<Skeleton class="h-4 w-5/6" />
		<Skeleton class="h-4 w-2/3" />
	</div>
{:else if missing}
	<EmptyState
		title={$_('pages.not_found_title')}
		description={$_('pages.not_found_hint')}
		icon={FileXIcon}
	>
		<Button href={href('/')} variant="outline">{$_('front.back_home')}</Button>
	</EmptyState>
{:else}
	<article class="mx-auto flex w-full max-w-3xl flex-col" data-testid="forum-page-{key}">
		<header class="flex flex-wrap items-center justify-between gap-2">
			<h1 class="text-2xl font-semibold">{$_(`sitepages.${key}_title`)}</h1>
			{#if session.isAdmin}
				<Button href={href('/admin/settings')} variant="ghost" size="sm">
					<PencilIcon aria-hidden="true" />
					{$_('sitepages.edit')}
				</Button>
			{/if}
		</header>
		<MarkdownBody {html} class="mt-4 font-read text-[17.5px] leading-[1.8] break-words" />
	</article>
{/if}
