<!--
  One section of What you missed (round 3): its heading, then its threads in rank order, each
  with its title (a link), category, author and when it was started. Plain rows on purpose: no
  unread marks, no counts, nothing to mark as read (it is a digest, never an Unread list).
  Props: id (the section's own id: the heading's, and its rows' test id), title, items, empty (the
  text shown without items).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { formatRelative } from '$lib/format';
	import type { MissedItem } from '$lib/forum/missed';
	import { i18n } from '$lib/i18n';
	import { threadUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';

	interface Props {
		id: string;
		title: string;
		items: readonly MissedItem[];
		empty: string;
	}

	let { id, title, items, empty }: Props = $props();

	const link = (t: MissedItem['thread']) => href(threadUrl(t) as `/${string}`);
</script>

<section aria-labelledby="{id}-title" class="flex flex-col gap-2" data-testid={id}>
	<h2 id="{id}-title" class="text-base font-semibold text-foreground">{title}</h2>
	{#if items.length}
		<ol class="m-0 list-none border-t border-border p-0">
			{#each items as { thread: t } (`${t.ref.subpath}/${t.shortname}`)}
				<li class="flex flex-col gap-1 border-b border-border px-1 py-3" data-testid="missed-row">
					<a href={link(t)} class="font-medium break-words text-foreground hover:underline"
						><bdi>{t.body.title || $_('front.untitled_thread')}</bdi></a
					>
					<div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
						<CategoryChip category={forum.category(t.category) ?? t.category} size="sm" />
						<span>
							{$_('missed.started_by')}
							<UserLink user={t.owner} class="font-medium text-foreground" />
						</span>
						<time class="tabular-nums" datetime={t.createdAt.toISOString()}>
							{formatRelative(t.createdAt, i18n.locale)}
						</time>
					</div>
				</li>
			{/each}
		</ol>
	{:else}
		<p class="m-0 text-sm text-muted-foreground">{empty}</p>
	{/if}
</section>
