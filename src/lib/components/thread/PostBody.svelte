<!--
  A post's content, as every layout's post draws it (Default's PostItem, Classic's ClassicPost):
  "In reply to <name>" linking back to the post a reply quotes (`quote_of`), on the opening post
  its event's card (EventCard: date, place, RSVPs, calendars), the body set in the
  reading font at 17.5px ("[deleted]" for a deleted post; its formulas and diagrams drawn by
  rich/draw.ts, on whatever HTML is shown, the translation too), then, on the opening post, its custom
  fields, poll and tags.
  A file attached to the post (a marked link to it in the text) shows as its card or player
  (FileCard, mounted by fileCardsIn), the same in every layout.
  Pictures in the body are buttons (pictures.ts): a click, Enter or Space opens the picture viewer
  (PictureViewer, loaded on the first open) on that picture, with the post's other pictures a
  step away; a picture inside a link stays the link. Closing it gives the focus back to the
  picture that opened it. A post the reader had the browser translate (the footer's Translate:
  translate/) shows its translation in the body's place, with its note under it (TranslationNote:
  "Translated from … by your browser · Show original", or the progress) inside the post's live
  region (`role="status"`), which is always there, empty while there is nothing to say. The body
  is marked `data-post-body`: the footer's Listen (listen/) reads its text as shown.
  Under the text, the post's link previews (LinkPreviewCards: the cards it keeps for links alone
  on their lines, as text, with pictures from its own attachments).
  Props: thread, reply? (the post is this reply; else the opening post), quotedAuthor? (who wrote
  the post this reply quotes, when it is loaded).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import CornerUpLeftIcon from '@lucide/svelte/icons/corner-up-left';
	import CustomFields from '$lib/components/post/CustomFields.svelte';
	import EventCard from '$lib/components/post/EventCard.svelte';
	import { fileCardsIn } from '$lib/components/post/fileCardMount';
	import PollBlock from '$lib/components/post/PollBlock.svelte';
	import { cachedProfile } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { renderMarkdown } from '$lib/markdown';
	import { richBlocks } from '$lib/rich/placeholders';
	import { tagPath } from '$lib/model/tags';
	import type { Reply, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import TranslationNote from './translate/TranslationNote.svelte';
	import { findTranslation } from './translate/translation.svelte';
	import type PictureViewer from './PictureViewer.svelte';
	import {
		markPictures,
		opensPicture,
		pictureAt,
		picturesIn,
		toPicture,
		type Picture
	} from './pictures';
	import LinkPreviewCards from './LinkPreviewCards.svelte';
	import MarkdownBody from './MarkdownBody.svelte';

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
	// the reader's translation of this text of the post, when they asked for one (translate/)
	const translation = $derived(
		deleted ? undefined : findTranslation(post.ref, post.body.body, i18n.locale)
	);
	const translated = $derived(translation?.shown ? translation.html : null);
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

	let bodyEl = $state<HTMLElement | null>(null);
	/** What a picture without alt text is called, in the reader's language. */
	const pictureLabel = $derived($_('pictures.picture'));
	// The pictures are buttons named in the reader's language (pictureListeners marks the text's
	// nodes as they arrive; this names them again when the language changes).
	$effect(() => {
		const label = pictureLabel;
		if (bodyEl) markPictures(bodyEl, label);
	});

	/** The viewer, once a picture of this post was opened (its code loads then). */
	let Viewer = $state<typeof PictureViewer | null>(null);
	let viewing = $state<{ pictures: Picture[]; index: number }>({ pictures: [], index: 0 });
	let viewerOpen = $state(false);
	/** The picture that opened the viewer, and its place among the post's pictures. */
	let opener: { img: HTMLImageElement; index: number } | null = null;

	function openPicture(img: HTMLImageElement) {
		if (!bodyEl) return;
		const list = picturesIn(bodyEl);
		const index = list.indexOf(img);
		if (index < 0) return;
		// the focus goes back here on close (a click on a picture may not have focused it)
		img.focus({ preventScroll: true });
		opener = { img, index };
		viewing = { pictures: list.map(toPicture), index };
		if (Viewer) {
			viewerOpen = true;
			return;
		}
		void import('./PictureViewer.svelte').then((m) => {
			Viewer = m.default;
			viewerOpen = true;
		});
	}

	/** Gives the focus back to the picture that opened the viewer (or, redrawn, the one in its place). */
	function restoreFocus() {
		const was = opener;
		opener = null;
		if (!was) return;
		const img = was.img.isConnected ? was.img : bodyEl ? picturesIn(bodyEl)[was.index] : undefined;
		img?.focus({ preventScroll: true });
	}

	/**
	 * The body's pictures, whatever text it shows: they live inside `{@html}`, whose nodes are new
	 * at each render (and when another rendering of the post is swapped in), so one click and one
	 * key listener on the body serve them all, and each new set of nodes is marked as it arrives.
	 */
	function pictureListeners(node: HTMLElement) {
		untrack(() => markPictures(node, pictureLabel));
		// (marking sets attributes only: it never wakes the observer again)
		const observer = new MutationObserver(() => markPictures(node, pictureLabel));
		observer.observe(node, { childList: true, subtree: true });
		const click = (e: MouseEvent) => {
			const img = pictureAt(e.target, node);
			if (!img || e.button !== 0) return;
			e.preventDefault();
			openPicture(img);
		};
		const key = (e: KeyboardEvent) => {
			if (e.defaultPrevented || !opensPicture(e)) return;
			const img = pictureAt(e.target, node);
			if (!img) return;
			e.preventDefault(); // Space would scroll; Enter would reach the page's shortcuts
			openPicture(img);
		};
		node.addEventListener('click', click);
		node.addEventListener('keydown', key);
		return () => {
			observer.disconnect();
			node.removeEventListener('click', click);
			node.removeEventListener('keydown', key);
		};
	}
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
	<MarkdownBody
		html={translated ?? html}
		class="mt-2.5 font-read text-[17.5px] leading-[1.8] break-words"
		lang={translated !== null ? translation?.to : undefined}
		data-post-body
		bind:el={bodyEl}
		{@attach pictureListeners}
		{@attach fileCardsIn(translated ?? html)}
		{@attach richBlocks(translated ?? html, {
			mathFailed: $_('mathdiagrams.math_failed'),
			diagramFailed: $_('mathdiagrams.diagram_failed')
		})}
	/>
	<!-- the post's live region: always there, empty until a translation is asked for, so what
	     comes into it (the progress, the outcome) is read out -->
	<div role="status" data-testid="translation-status">
		{#if translation && translation.phase !== 'original'}
			<TranslationNote {translation} />
		{/if}
	</div>
	<LinkPreviewCards {post} />
{/if}

{#if Viewer}
	<Viewer
		pictures={viewing.pictures}
		bind:index={viewing.index}
		bind:open={viewerOpen}
		onrestore={restoreFocus}
	/>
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
