<!--
  Admin › Settings › Pages (model/forumPages.ts): the forum's Rules and About pages, Markdown, each
  at most 20 000 characters and optional, with a preview drawn as readers see it, saved together
  on their own (the /settings/pages entry, then the settings' flags that every layout links by and
  sign-up reads). Until "Update forum" wrote its marker the card says so and turns its controls
  off.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import MarkdownBody from '$lib/components/thread/MarkdownBody.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { saveForumPages } from '$lib/forum/admin/forumPagesAdmin';
	import { cachedForumPages, cachedForumPagesState } from '$lib/forum/forumPages';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { renderMarkdown } from '$lib/markdown';
	import {
		FORUM_PAGE_KEYS,
		FORUM_PAGE_MAX,
		forumPagesErrors,
		type ForumPages
	} from '$lib/model/forumPages';
	import { SUB } from '$lib/model/paths';
	import { PAGE_URLS, href } from '$lib/nav';
	import { invalidateEveryTab } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';

	const uid = $props.id();
	const ready = $derived(cachedForumPagesState());
	const needsUpdate = $derived(ready.data === 'needs_update');
	const off = $derived(ready.data !== 'ready');
	const stored = $derived(cachedForumPages());

	let form = $state<ForumPages | null>(null);
	let saved = $state('');
	let busy = $state(false);
	let errors = $state<string[]>([]);

	$effect(() => {
		if (!form && stored.data) load(stored.data);
	});

	function load(p: ForumPages): void {
		form = { ...p };
		saved = JSON.stringify(form);
		errors = [];
	}

	const dirty = $derived(form !== null && JSON.stringify(form) !== saved);

	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (!form || off) return;
		const next = $state.snapshot(form);
		errors = forumPagesErrors(next);
		if (errors.length) return;
		busy = true;
		try {
			await saveForumPages(next);
			load(next);
			invalidateEveryTab(SUB.settings);
			await forum.load();
			toast.success($_('sitepages.saved'));
		} catch (err) {
			notifyError(err);
		} finally {
			busy = false;
		}
	}
</script>

<Card.Root data-testid="pages-card">
	<Card.Header>
		<Card.Title class="flex items-center gap-2">
			<FileTextIcon class="size-4" aria-hidden="true" />
			{$_('sitepages.admin_title')}
		</Card.Title>
		<Card.Description>{$_('sitepages.admin_intro')}</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if needsUpdate}
			<div class="mb-4">
				<MemberTagsUpdateHint text={$_('sitepages.needs_update')} />
			</div>
		{/if}
		{#if form}
			<form class="flex flex-col gap-5" onsubmit={save} novalidate>
				{#if errors.length}
					<div
						role="alert"
						class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
					>
						<ul class="list-inside list-disc space-y-1">
							{#each errors as err (err)}<li>
									{$_(err, { values: { max: formatNumber(FORUM_PAGE_MAX, i18n.locale) } })}
								</li>{/each}
						</ul>
					</div>
				{/if}

				{#each FORUM_PAGE_KEYS as k (k)}
					{@const text = form[k]}
					<div class="flex flex-col gap-1.5">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<label for="{uid}-{k}" class="text-sm font-medium">{$_(`sitepages.${k}`)}</label>
							{#if forum.settings?.pages[k]}
								<a
									href={href(PAGE_URLS[k])}
									target="_blank"
									rel="noopener"
									class="inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline"
								>
									{$_('sitepages.view')}
									<ExternalLinkIcon class="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
									<span class="sr-only">{$_('sitepages.new_tab')}</span>
								</a>
							{/if}
						</div>
						<textarea
							id="{uid}-{k}"
							bind:value={form[k]}
							rows="8"
							maxlength={FORUM_PAGE_MAX}
							disabled={off || busy}
							dir="auto"
							aria-describedby="{uid}-hint {uid}-{k}-count"
							class="min-h-32 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
						></textarea>
						<div class="flex flex-wrap justify-end gap-2 text-xs text-muted-foreground">
							<p id="{uid}-{k}-count" class="tabular-nums" aria-live="polite">
								{$_('sitepages.count', {
									values: {
										n: formatNumber(text.length, i18n.locale),
										max: formatNumber(FORUM_PAGE_MAX, i18n.locale)
									}
								})}
							</p>
						</div>
						{#if text.trim()}
							<details class="rounded-lg border border-border">
								<summary class="cursor-pointer px-3 py-2 text-sm font-medium">
									{$_('sitepages.preview')}
								</summary>
								<div class="border-t border-border px-3 py-3" data-testid="pages-preview-{k}">
									<MarkdownBody
										html={renderMarkdown(text)}
										class="font-read text-base leading-[1.8] break-words"
									/>
								</div>
							</details>
						{/if}
					</div>
				{/each}
				<p id="{uid}-hint" class="-mt-2 text-xs text-muted-foreground">
					{$_('sitepages.text_hint')}
				</p>

				<div class="flex items-center justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						disabled={!dirty || busy}
						onclick={() => stored.data && load(stored.data)}
					>
						{$_('sitepages.discard')}
					</Button>
					<Button type="submit" disabled={!dirty || busy || off}>
						{busy ? $_('sitepages.saving') : $_('sitepages.save')}
					</Button>
				</div>
			</form>
		{:else if stored.error}
			<p class="text-sm text-destructive">{$_('front.load_failed')}</p>
		{:else}
			<div class="flex flex-col gap-3" aria-busy="true">
				<Skeleton class="h-32 w-full rounded-lg" />
				<Skeleton class="h-32 w-full rounded-lg" />
			</div>
		{/if}
	</Card.Content>
</Card.Root>
