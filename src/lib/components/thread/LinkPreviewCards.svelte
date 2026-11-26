<!--
  A post's link previews (round 3, feature 14; model/previews.ts), under its text in every layout
  (PostBody): a card per stored preview whose link still stands alone on a line of the post. Each
  card is a link to the page (new tab, nofollow) with the site, the title and the description as
  text, and the picture the post keeps as its own attachment: nothing loads from the other site.
  Props: post (the thread or reply).
-->
<script lang="ts">
	import { mediaFileUrl } from '$lib/forum/attachments';
	import { previewHost, shownPreviews, toPreviews } from '$lib/model/previews';
	import type { Reply, Thread } from '$lib/model/types';

	interface Props {
		post: Thread | Reply;
	}

	let { post }: Props = $props();

	// read again as untrusted, whoever made the post object (toPreviews keeps what is sound)
	const cards = $derived(shownPreviews(post.body.body, toPreviews(post.body.previews)));
</script>

{#if cards.length}
	<ul class="mt-3 flex flex-col gap-2.5" data-testid="link-previews">
		{#each cards as card (card.url)}
			{@const host = previewHost(card.url)}
			{@const picture = card.image
				? mediaFileUrl(post.ref.subpath, post.ref.shortname, card.image)
				: null}
			<li>
				<a
					href={card.url}
					target="_blank"
					rel="nofollow noopener noreferrer ugc"
					class="group flex max-w-xl overflow-hidden rounded-lg border border-border bg-card text-card-foreground transition-colors outline-none hover:bg-accent/40 focus-visible:ring-3 focus-visible:ring-ring/50"
					data-link-preview=""
				>
					{#if picture}
						<img
							src={picture}
							alt=""
							loading="lazy"
							decoding="async"
							class="aspect-square w-24 shrink-0 bg-muted object-cover sm:w-32"
						/>
					{/if}
					<span class="flex min-w-0 flex-col justify-center gap-1 px-3.5 py-3">
						<span class="truncate text-xs text-muted-foreground" dir="auto"
							>{card.site && card.site !== host ? `${card.site} · ${host}` : host}</span
						>
						{#if card.title}
							<span
								class="line-clamp-2 text-[15px] leading-snug font-semibold group-hover:underline"
								dir="auto">{card.title}</span
							>
						{/if}
						{#if card.description}
							<span
								class="line-clamp-2 text-[13.5px] leading-normal text-muted-foreground"
								dir="auto">{card.description}</span
							>
						{/if}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}
