<!--
  A post's content, as every layout's post draws it (Default's PostItem, Classic's ClassicPost):
  "In reply to <name>" linking back to the post a reply quotes (`quote_of`), on the opening post
  its event's card (EventCard: date, place, RSVPs, calendars), the body set in the
  reading font at 17.5px ("[deleted]" for a deleted post), then, on the opening post, its custom
  fields, poll and tags.
  Props: thread, reply? (the post is this reply; else the opening post), quotedAuthor? (who wrote
  the post this reply quotes, when it is loaded).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CornerUpLeftIcon from '@lucide/svelte/icons/corner-up-left';
	import CustomFields from '$lib/components/post/CustomFields.svelte';
	import EventCard from '$lib/components/post/EventCard.svelte';
	import PollBlock from '$lib/components/post/PollBlock.svelte';
	import { cachedProfile } from '$lib/forum/profiles';
	import { renderMarkdown } from '$lib/markdown';
	import { tagPath } from '$lib/model/tags';
	import type { Reply, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';

	interface Props {
		thread: Thread;
		reply?: Reply;
		quotedAuthor?: string | null;
	}

	let { thread, reply, quotedAuthor }: Props = $props();

	const post = $derived<Thread | Reply>(reply ?? thread);
	const deleted = $derived(post.body.deleted);
	// the post's place: its own pictures load from where it is now, even after a move
	const html = $derived(deleted ? '' : renderMarkdown(post.body.body, post.ref));
	const postType = $derived(
		thread.postType ? forum.settings?.post_types.find((p) => p.key === thread.postType) : undefined
	);
	const showFields = $derived(!reply && !deleted && !!postType && postType.fields.length > 0);
	const showPoll = $derived(
		!reply && !deleted && !!thread.body.poll && forum.settings?.features.polls !== false
	);
	const showEvent = $derived(
		!reply && !deleted && !!thread.body.event && forum.settings?.features.events === true
	);
	const quoteOf = $derived(reply && !deleted ? reply.body.quote_of : null);
	const quotedProfile = $derived(quotedAuthor ? cachedProfile(quotedAuthor) : null);
	const quotedName = $derived(
		quotedAuthor ? quotedProfile?.data?.displayname || quotedAuthor : null
	);
</script>

{#if quoteOf}
	<a
		href="#{encodeURIComponent(quoteOf)}"
		class="mt-2.5 inline-flex max-w-full items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground hover:underline"
	>
		<CornerUpLeftIcon class="size-3.5 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
		<span class="truncate">
			{#if quotedName}
				{$_('thread.quoting', { values: { name: quotedName } })}
			{:else}
				{$_('thread.quoting_post')}
			{/if}
		</span>
	</a>
{/if}

{#if showEvent}
	<div class="mt-2.5">
		<EventCard {thread} />
	</div>
{/if}

{#if deleted}
	<p class="mt-2.5 text-sm text-muted-foreground italic">{$_('front.deleted')}</p>
{:else}
	<div class="md mt-2.5 font-read text-[17.5px] leading-[1.8] break-words" dir="auto">
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown sanitizes (DOMPurify + media allowlist) -->
		{@html html}
	</div>
{/if}

{#if showFields && postType}
	<div class="mt-4">
		<CustomFields {postType} values={thread.body.fields} />
	</div>
{/if}
{#if showPoll}
	<div class="mt-4">
		<PollBlock {thread} />
	</div>
{/if}
{#if !reply && !deleted && thread.body.tags.length}
	<ul class="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[13.5px] text-muted-foreground">
		{#each thread.body.tags as tag (tag)}
			{@const path = tagPath(tag)}
			<li dir="auto">
				{#if path}
					<a href={href(path)} class="hover:text-foreground hover:underline">#{tag}</a>
				{:else}
					#{tag}
				{/if}
			</li>
		{/each}
	</ul>
{/if}

<style>
	.md :global(:where(p, ul, ol, blockquote, pre, table, h1, h2, h3, h4, hr)) {
		margin-block: 0.7em;
	}
	.md :global(:where(p, ul, ol, blockquote, pre, table, h1, h2, h3, h4):first-child) {
		margin-block-start: 0;
	}
	.md :global(:where(p, ul, ol, blockquote, pre, table, h1, h2, h3, h4):last-child) {
		margin-block-end: 0;
	}
	.md :global(a) {
		color: var(--primary);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.md :global(:where(h1, h2, h3, h4)) {
		font-weight: 600;
		line-height: 1.35;
	}
	.md :global(h1) {
		font-size: 1.3em;
	}
	.md :global(h2) {
		font-size: 1.18em;
	}
	.md :global(h3) {
		font-size: 1.08em;
	}
	.md :global(ul) {
		list-style: disc;
		padding-inline-start: 1.5em;
	}
	.md :global(ol) {
		list-style: decimal;
		padding-inline-start: 1.5em;
	}
	.md :global(blockquote) {
		border-inline-start: 3px solid var(--border);
		padding-inline-start: 0.85em;
		color: var(--muted-foreground);
	}
	.md :global(code) {
		border-radius: calc(var(--radius) - 4px);
		background: var(--muted);
		padding: 0.1em 0.3em;
		font-family: ui-monospace, monospace;
		font-size: 0.85em;
	}
	.md :global(pre) {
		overflow-x: auto;
		border-radius: calc(var(--radius) - 2px);
		background: var(--muted);
		padding: 0.75em;
		direction: ltr;
		text-align: start;
		line-height: 1.55;
	}
	.md :global(pre code) {
		background: none;
		padding: 0;
	}
	.md :global(img) {
		max-width: 100%;
		height: auto;
		border-radius: calc(var(--radius) - 2px);
	}
	.md :global(table) {
		display: block;
		overflow-x: auto;
		border-collapse: collapse;
		font-size: 0.9em;
	}
	.md :global(:where(th, td)) {
		border: 1px solid var(--border);
		padding: 0.3em 0.6em;
	}
	.md :global(hr) {
		border-color: var(--border);
	}
</style>
