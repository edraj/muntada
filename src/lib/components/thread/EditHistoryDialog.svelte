<!--
  A post's "Edit history" (quick wins §4), for everyone who can read the post: the current
  version, then each kept earlier one, newest first, each with its date and what changed from
  the version before it (editHistory): a changed title, and the text's removed and added lines,
  marked with − and + (and a hidden "Removed:" / "Added:") on the theme's tints. Everything is
  plain text, never markdown: a version shows exactly what was written. When MAX_REVISIONS
  earlier versions are kept, a note says older ones are not. The dialog scrolls as a whole (so
  the keyboard scrolls it from its Close button), which sits at the header's end in either
  direction.
  Props: post, open ($bindable).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { dateTimeFormat, formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import type { DiffKind } from '$lib/lineDiff';
	import { MAX_REVISIONS, editHistory, type VersionKind } from '$lib/model/revisions';
	import type { Reply, Thread } from '$lib/model/types';
	import { cn } from '$lib/utils';

	interface Props {
		post: Thread | Reply;
		open?: boolean;
	}

	let { post, open = $bindable(false) }: Props = $props();

	const history = $derived(editHistory(post));
	const dateFmt = $derived(dateTimeFormat(i18n.locale));

	const KIND_LABEL: Record<VersionKind, string> = {
		current: 'post.history_current',
		earlier: 'post.history_earlier',
		original: 'post.history_original'
	};
</script>

<Dialog.Root bind:open>
	<Dialog.Content
		showCloseButton={false}
		class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-h-[85dvh] sm:max-w-2xl"
	>
		<div class="flex items-start gap-3">
			<Dialog.Header class="min-w-0 flex-1">
				<Dialog.Title>{$_('post.history_title')}</Dialog.Title>
				<Dialog.Description>{$_('post.history_description')}</Dialog.Description>
			</Dialog.Header>
			<Dialog.Close>
				{#snippet child({ props })}
					<Button
						variant="ghost"
						size="icon-sm"
						class="-me-1 -mt-1 shrink-0"
						{...props}
						aria-label={$_('common.close')}
					>
						<XIcon aria-hidden="true" />
					</Button>
				{/snippet}
			</Dialog.Close>
		</div>

		<ol class="flex min-w-0 flex-col">
			{#each history.versions as v, i (i)}
				<li class="border-t border-border py-3 first:border-t-0 first:pt-0">
					<h3 class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm font-semibold">
						{$_(KIND_LABEL[v.kind])}
						<time datetime={v.at.toISOString()} class="font-normal text-muted-foreground">
							{dateFmt.format(v.at)}
						</time>
					</h3>
					{#if v.title !== null}
						<div class="mt-2">
							<p class="text-xs text-muted-foreground">{$_('post.history_title_label')}</p>
							<div class="font-medium">
								{#if v.titleBefore !== null}
									{@render line('del', v.titleBefore)}
									{@render line('add', v.title)}
								{:else}
									{@render line('same', v.title)}
								{/if}
							</div>
						</div>
					{/if}
					{#if v.lines.length}
						<div class="mt-2 rounded-md border border-border bg-muted/40 py-1.5 leading-relaxed">
							{#each v.lines as l, j (j)}
								{@render line(l.kind, l.text)}
							{/each}
						</div>
					{/if}
					{#if v.compared && !v.changed}
						<p class="mt-1.5 text-xs text-muted-foreground">{$_('post.history_unchanged')}</p>
					{/if}
				</li>
			{/each}
		</ol>

		{#if history.capped}
			<p class="border-t border-border pt-3 text-xs text-muted-foreground">
				{$_('post.history_capped', {
					values: { max: formatNumber(MAX_REVISIONS, i18n.locale) }
				})}
			</p>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<!-- One line of a version, as plain text: kept, added (+) or removed (−). -->
{#snippet line(kind: DiffKind, text: string)}
	<svelte:element
		this={kind === 'add' ? 'ins' : kind === 'del' ? 'del' : 'div'}
		class={cn(
			'flex min-h-[1lh] gap-1.5 px-2 no-underline',
			kind === 'add' && 'bg-success/10',
			kind === 'del' && 'bg-destructive/10'
		)}
	>
		<span
			aria-hidden="true"
			class={cn(
				'w-3 shrink-0 text-center font-mono font-semibold select-none',
				kind === 'add' && 'text-success',
				kind === 'del' && 'text-destructive'
			)}
		>
			{kind === 'add' ? '+' : kind === 'del' ? '−' : ''}
		</span>
		{#if kind !== 'same'}
			<span class="sr-only">
				{$_(kind === 'add' ? 'post.history_added' : 'post.history_removed')}
			</span>
		{/if}
		<span dir="auto" class="min-w-0 flex-1 break-words whitespace-pre-wrap">{text}</span>
	</svelte:element>
{/snippet}
