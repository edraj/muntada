<!--
  The post type list, 20 per page, the page in `?page=N`. New and Edit open the form on a page
  of its own; Delete asks here.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import ShapesIcon from '@lucide/svelte/icons/shapes';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import { iconFor } from '$lib/components/admin/IconPicker.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Pager, revealList } from '$lib/components/ui/pagination';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import {
		editPath,
		listPath,
		localName,
		newPath,
		otherName,
		rowId
	} from '$lib/forum/admin/adminLists';
	import { i18n } from '$lib/i18n';
	import type { PostType } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { pageCount, pageSlice, readPage } from '$lib/pagination';
	import { forum } from '$lib/state/forum.svelte';
	import DeletePostTypeDialog from './_components/DeletePostTypeDialog.svelte';

	/** The delete dialog is deleting. */
	let deleting = $state(false);
	let deleteDialog = $state<ReturnType<typeof DeletePostTypeDialog> | null>(null);
	let list = $state<HTMLElement | null>(null);

	const types = $derived(forum.settings?.post_types ?? []);
	const pages = $derived(pageCount(types.length));
	const current = $derived(readPage(page.url.searchParams.get('page'), pages));
	const shown = $derived(pageSlice(types, current));

	const usage = (key: string) => forum.categories.filter((c) => c.post_types.includes(key)).length;
	const labelOf = (p: PostType) => localName(p.label, p.key, i18n.locale);
	const pageHref = (n: number) => href(listPath('post-types', n));

	/** Another page from the pager: the list's top comes into view and takes the focus. */
	async function toPage(n: number): Promise<void> {
		await goto(pageHref(n), { noScroll: true, keepFocus: true });
		await tick();
		revealList(list);
	}
</script>

<div class="flex flex-col gap-6">
	<header class="flex flex-wrap items-start gap-3">
		<div class="flex min-w-0 flex-1 flex-col gap-1">
			<h1 class="text-xl font-semibold">{$_('customize.post_types_title')}</h1>
			<p class="text-sm text-muted-foreground">{$_('customize.post_types_intro')}</p>
		</div>
		<Button href={href(newPath('post-types', current))}>
			<PlusIcon aria-hidden="true" />
			{$_('customize.post_type_new')}
		</Button>
	</header>

	<section class="flex min-w-0 flex-col gap-4">
		{#if !forum.settings}
			<div class="flex flex-col gap-2" aria-busy="true">
				{#each [0, 1, 2] as i (i)}
					<Skeleton class="h-16 w-full rounded-lg" />
				{/each}
			</div>
		{:else if types.length === 0}
			<EmptyState icon={ShapesIcon} title={$_('customize.post_type_empty')} />
		{:else}
			<ul
				bind:this={list}
				class="flex scroll-mt-4 flex-col gap-2 outline-none"
				aria-label={$_('customize.post_types_title')}
				tabindex="-1"
			>
				{#each shown as p (p.key)}
					{@const Icon = iconFor(p.icon)}
					<li
						id={rowId('post-types', p.key)}
						class="flex scroll-mt-4 items-center gap-3 rounded-lg border border-border bg-card p-3"
					>
						<span
							class="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
						>
							{#if Icon}<Icon class="size-4" aria-hidden="true" />{/if}
						</span>
						<div class="flex min-w-0 flex-1 flex-col gap-1">
							<div class="flex min-w-0 flex-wrap items-baseline gap-x-2">
								<span class="truncate font-medium" dir="auto">{labelOf(p)}</span>
								{#if otherName(p.label, p.key, i18n.locale)}
									<span class="truncate text-sm text-muted-foreground" dir="auto"
										>{otherName(p.label, p.key, i18n.locale)}</span
									>
								{/if}
								<span class="font-mono text-xs text-muted-foreground" dir="ltr">{p.key}</span>
							</div>
							<div class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
								{#if p.qa}
									<span class="rounded-full bg-secondary px-2 py-0.5 text-secondary-foreground">
										{$_('customize.qa_badge')}
									</span>
								{/if}
								<span>
									{$_('customize.post_type_fields_count', { values: { count: p.fields.length } })}
								</span>
								<span aria-hidden="true">·</span>
								<span>{$_('customize.post_type_used_by', { values: { count: usage(p.key) } })}</span
								>
							</div>
						</div>
						<div class="flex shrink-0 items-center gap-0.5">
							<Button
								variant="ghost"
								size="icon-sm"
								href={href(editPath('post-types', p.key, current))}
								aria-label={$_('customize.post_type_edit', { values: { name: labelOf(p) } })}
							>
								<PencilIcon />
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								class="text-destructive"
								disabled={deleting}
								aria-label={$_('customize.delete_confirm_title', {
									values: { name: labelOf(p) }
								})}
								onclick={() => deleteDialog?.ask(p)}
							>
								<TrashIcon />
							</Button>
						</div>
					</li>
				{/each}
			</ul>
			<Pager
				page={current}
				count={pages}
				href={pageHref}
				label={$_('customize.post_types_pages')}
				onpage={toPage}
			/>
		{/if}
	</section>
</div>

<DeletePostTypeDialog bind:this={deleteDialog} bind:busy={deleting} />
