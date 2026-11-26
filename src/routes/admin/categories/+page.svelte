<!--
  The category list: top-level categories with their sub-forums under them, reordered with the
  arrows or by dragging, 20 top-level categories (each with all its sub-forums) per page, the
  page in `?page=N`. New and Edit open the form on a page of its own; Delete asks here.
-->
<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import CornerDownRightIcon from '@lucide/svelte/icons/corner-down-right';
	import EyeIcon from '@lucide/svelte/icons/eye';
	import FolderTreeIcon from '@lucide/svelte/icons/folder-tree';
	import GripVerticalIcon from '@lucide/svelte/icons/grip-vertical';
	import LockIcon from '@lucide/svelte/icons/lock';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import UsersIcon from '@lucide/svelte/icons/users';
	import { iconFor } from '$lib/components/admin/IconPicker.svelte';
	import { tierLabelKey } from '$lib/model/tiers';
	import { DragReorder } from '$lib/components/admin/dragReorder.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { refocusReorder } from '$lib/components/admin/reorderFocus';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Pager, revealList } from '$lib/components/ui/pagination';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import {
		categoryFamilies,
		categoryPage,
		editPath,
		listPath,
		localName,
		newPath,
		otherName,
		rowId,
		type CategoryRow
	} from '$lib/forum/admin/adminLists';
	import { reorder, saveOrder } from '$lib/forum/admin/categoriesAdmin';
	import { categoryPictures } from '$lib/forum/admin/categoryPicture';
	import { i18n } from '$lib/i18n';
	import { TIERS } from '$lib/model/tiers';
	import type { Category, TierKey } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { groupPage, pageCount, readPage } from '$lib/pagination';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import DeleteCategoryDialog from './_components/DeleteCategoryDialog.svelte';
	import SectionsPanel from './_components/SectionsPanel.svelte';

	/** A reorder is being saved. */
	let busy = $state(false);
	/** The delete dialog is checking or deleting. */
	let deleting = $state(false);
	let deleteDialog = $state<ReturnType<typeof DeleteCategoryDialog> | null>(null);
	/** Optimistic order while a reorder is being saved. */
	let pending = $state<Category[] | null>(null);
	const drag = new DragReorder();
	let list = $state<HTMLElement | null>(null);
	/** Still shown: a reorder that ends after the admin left does not bring the list back. */
	let alive = true;
	onDestroy(() => (alive = false));

	const locked = $derived(busy || deleting);
	const source = $derived(pending ?? forum.categories);
	const postTypes = $derived(forum.settings?.post_types ?? []);
	const families = $derived(categoryFamilies(source));
	const pages = $derived(pageCount(families.length));
	const current = $derived(readPage(page.url.searchParams.get('page'), pages));
	/** This page's top-level categories, each followed by all its sub-forums. */
	const rows = $derived(groupPage(families, current));

	const nameOf = (c: Category) => localName(c.name, c.key, i18n.locale);
	const typeLabel = (key: string) => {
		const pt = postTypes.find((p) => p.key === key);
		return pt ? localName(pt.label, key, i18n.locale) : key;
	};
	/** The name of the section a category is in ('' when none, or one that no longer exists). */
	const sectionOf = (c: Category): string => {
		const s = forum.settings?.sections.find((x) => x.key === c.section);
		return s ? localName(s.name, s.key, i18n.locale) : '';
	};
	const tierName = (t: TierKey) => $_(tierLabelKey(t));
	const TIER_ICON = { public: EyeIcon, members: UsersIcon, staff: LockIcon, roles: LockIcon };
	const pageHref = (n: number) => href(listPath('categories', n));

	/** Another page from the pager: the list's top comes into view and takes the focus. */
	async function toPage(n: number): Promise<void> {
		await goto(pageHref(n), { noScroll: true, keepFocus: true });
		await tick();
		revealList(list);
	}

	/** Shows the page that holds `key`: a reorder can take a category to the next page. */
	async function follow(key: string): Promise<void> {
		const target = categoryPage(families, key);
		if (alive && target !== current)
			await goto(pageHref(target), { replaceState: true, noScroll: true, keepFocus: true });
	}

	/** Every category's picture, by key; kept as it was when a read fails. */
	let pictures = $state(new Map<string, string>());
	async function loadPictures(): Promise<void> {
		try {
			pictures = await categoryPictures();
		} catch (e) {
			console.warn('montada: could not read the category pictures', e);
		}
	}
	onMount(() => void loadPictures());

	async function applyOrder(
		movedKey: string,
		beforeKey: string | null,
		focus?: { key: string; dir: 'up' | 'down' }
	): Promise<void> {
		if (locked) return; // one reorder at a time: each one starts from the saved order
		const prev = forum.categories;
		const next = reorder(prev, movedKey, beforeKey);
		if (next === prev) return;
		const shown = focus?.key ?? movedKey;
		pending = next;
		busy = true;
		void follow(shown);
		try {
			await saveOrder(prev, next);
			await forum.load(); // a reorder changes no picture: the map stays as it is
			toast.success($_('customize.order_saved'));
		} catch (e) {
			notifyError(e);
			await forum.load().catch(() => {});
		} finally {
			pending = null;
			busy = false;
		}
		await follow(shown);
		if (focus) await refocusReorder(rowId('categories', focus.key), focus.dir);
	}

	function step(row: CategoryRow, by: -1 | 1): void {
		const i = row.siblings.findIndex((c) => c.key === row.cat.key);
		const j = i + by;
		if (j < 0 || j >= row.siblings.length) return;
		const focus = { key: row.cat.key, dir: by === -1 ? 'up' : 'down' } as const;
		if (by === -1) void applyOrder(row.cat.key, row.siblings[j].key, focus);
		else void applyOrder(row.siblings[j].key, row.cat.key, focus);
	}

	// native drag and drop, within one parent
	const parentOf = (key: string) => source.find((c) => c.key === key)?.parent ?? null;

	function onDrop(e: DragEvent, row: CategoryRow): void {
		const r = drag.drop(
			e,
			row.cat.key,
			row.siblings.map((c) => c.key)
		);
		if (r) void applyOrder(r.moved, r.before);
	}
</script>

<div class="flex flex-col gap-6">
	<header class="flex flex-wrap items-start gap-3">
		<div class="flex min-w-0 flex-1 flex-col gap-1">
			<h1 class="text-xl font-semibold">{$_('customize.categories_title')}</h1>
			<p class="text-sm text-muted-foreground">{$_('customize.categories_intro')}</p>
		</div>
		<Button href={href(newPath('categories', current))}>
			<PlusIcon aria-hidden="true" />
			{$_('customize.category_new')}
		</Button>
	</header>

	<SectionsPanel />

	<section class="flex min-w-0 flex-col gap-4">
		{#if !forum.settings}
			<div class="flex flex-col gap-2" aria-busy="true">
				{#each [0, 1, 2, 3] as i (i)}
					<Skeleton class="h-14 w-full rounded-lg" />
				{/each}
			</div>
		{:else if rows.length === 0}
			<EmptyState
				icon={FolderTreeIcon}
				title={$_('customize.category_empty')}
				description={$_('customize.category_empty_hint')}
			/>
		{:else}
			<ul
				bind:this={list}
				class="flex scroll-mt-4 flex-col gap-2 outline-none"
				aria-label={$_('customize.categories_title')}
				tabindex="-1"
			>
				{#each rows as row (row.cat.key)}
					{@const c = row.cat}
					{@const Icon = iconFor(c.icon)}
					{@const TierIcon = TIER_ICON[TIERS[c.tier]?.read ?? 'public']}
					{@const idx = row.siblings.findIndex((s) => s.key === c.key)}
					<li
						id={rowId('categories', c.key)}
						data-depth={row.depth}
						class={cn(
							'relative flex scroll-mt-4 items-center gap-2 rounded-lg border border-border bg-card p-2 pe-3 transition-colors',
							row.depth === 1 && 'ms-8',
							drag.dragKey === c.key && 'opacity-50',
							drag.dropAt?.key === c.key && !drag.dropAt.after && 'border-t-2 border-t-primary',
							drag.dropAt?.key === c.key && drag.dropAt.after && 'border-b-2 border-b-primary'
						)}
						draggable={!locked}
						ondragstart={(e) => drag.start(e, c.key, locked)}
						ondragover={(e) =>
							drag.over(e, c.key, parentOf(drag.dragKey ?? '') === (c.parent ?? null))}
						ondragleave={() => drag.leave(c.key)}
						ondrop={(e) => onDrop(e, row)}
						ondragend={() => drag.end()}
					>
						<span
							class="flex cursor-grab items-center text-muted-foreground active:cursor-grabbing"
							title={$_('customize.drag_handle', { values: { name: nameOf(c) } })}
						>
							<GripVerticalIcon class="size-4" aria-hidden="true" />
						</span>
						{#if row.depth === 1}
							<CornerDownRightIcon
								class="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100"
								aria-hidden="true"
							/>
						{/if}
						<span
							data-testid="category-icon"
							class="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted"
							style:color={c.color || undefined}
						>
							{#if pictures.get(c.key)}
								<img
									src={pictures.get(c.key)}
									alt=""
									draggable="false"
									class="size-full rounded-md object-cover"
								/>
							{:else if Icon}<Icon class="size-4" aria-hidden="true" />{/if}
						</span>
						<div class="flex min-w-0 flex-1 flex-col gap-1">
							<div class="flex min-w-0 flex-wrap items-baseline gap-x-2">
								<span class="truncate font-medium" dir="auto">{nameOf(c)}</span>
								{#if otherName(c.name, c.key, i18n.locale)}
									<span class="truncate text-sm text-muted-foreground" dir="auto">
										{otherName(c.name, c.key, i18n.locale)}
									</span>
								{/if}
								<span class="font-mono text-xs text-muted-foreground" dir="ltr">{c.key}</span>
							</div>
							<div class="flex flex-wrap items-center gap-1.5 text-xs">
								<span
									class={cn(
										'inline-flex items-start gap-1 rounded-full px-2 py-0.5',
										c.tier === 'staff' || c.tier === 'priv'
											? 'bg-destructive/10 text-destructive'
											: 'bg-secondary text-secondary-foreground'
									)}
								>
									<!-- on the label's first line (16px): it wraps on a phone -->
									<TierIcon class="mt-0.5 size-3 shrink-0" aria-hidden="true" />
									{tierName(c.tier)}
								</span>
								{#if row.depth === 0 && sectionOf(c)}
									<span
										data-testid="section-label"
										class="rounded-full border border-dashed border-border px-2 py-0.5 text-muted-foreground"
									>
										{$_('customize.section_label', { values: { name: sectionOf(c) } })}
									</span>
								{/if}
								{#each c.post_types as pt (pt)}
									<span class="rounded-full border border-border px-2 py-0.5 text-muted-foreground">
										{typeLabel(pt)}
									</span>
								{/each}
							</div>
						</div>
						<div class="flex shrink-0 items-center gap-0.5">
							<Button
								variant="ghost"
								size="icon-sm"
								disabled={locked || idx <= 0}
								aria-label={$_('customize.move_up', { values: { name: nameOf(c) } })}
								data-reorder="up"
								onclick={() => step(row, -1)}
							>
								<ArrowUpIcon />
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								disabled={locked || idx >= row.siblings.length - 1}
								aria-label={$_('customize.move_down', { values: { name: nameOf(c) } })}
								data-reorder="down"
								onclick={() => step(row, 1)}
							>
								<ArrowDownIcon />
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								href={href(editPath('categories', c.key, current))}
								aria-label={$_('customize.category_edit', { values: { name: nameOf(c) } })}
								data-edit
							>
								<PencilIcon />
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								class="text-destructive"
								disabled={locked}
								aria-label={$_('customize.delete_confirm_title', { values: { name: nameOf(c) } })}
								onclick={() => deleteDialog?.ask(c)}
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
				label={$_('customize.categories_pages')}
				onpage={toPage}
			/>
		{/if}
	</section>
</div>

<DeleteCategoryDialog bind:this={deleteDialog} bind:busy={deleting} />
