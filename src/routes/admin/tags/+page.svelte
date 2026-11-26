<!--
  The member tag list (member tags spec, "Admin: Member tags"), 20 per page, the page in
  `?page=N`: each tag as its chip with its name in the other language, Built-in, how many
  people show it (one read of /badges), arrows or dragging (within the page) to reorder (the display order on posts), Edit,
  and Delete for custom tags. New and Edit open the form on a page of its own; Delete asks
  here. Re-apply, at the top, recalculates everyone with its progress ("12 of 40") and lists
  the people it could not update, and the accounts no longer in the forum whose tags and
  records it removed; a notice says when the last runs left some out of date. On a forum not
  updated for member tags yet, a hint links to the setup page, and Re-apply, New tag and Delete
  are off (they would only fail).
-->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import GripVerticalIcon from '@lucide/svelte/icons/grip-vertical';
	import LockIcon from '@lucide/svelte/icons/lock';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import UsersIcon from '@lucide/svelte/icons/users';
	import FailedPeople from '$lib/components/admin/FailedPeople.svelte';
	import { DragReorder } from '$lib/components/admin/dragReorder.svelte';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import RunProgress from '$lib/components/admin/RunProgress.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { refocusReorder } from '$lib/components/admin/reorderFocus';
	import MemberTagChip from '$lib/components/forum/MemberTagChip.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Pager, revealList } from '$lib/components/ui/pagination';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber, formatRelative } from '$lib/format';
	import {
		editPath,
		listPath,
		newPath,
		otherName,
		placeBefore,
		rowId,
		stepItem,
		tagPage
	} from '$lib/forum/admin/adminLists';
	import { STATUS_TAG, fetchBadgesStatus, reapplyAll } from '$lib/forum/admin/bookkeeping';
	import { guardLeave } from '$lib/forum/admin/leaveGuard.svelte';
	import { moveMemberTag, placeMemberTag } from '$lib/forum/admin/memberTags';
	import { builtinNames, tagName } from '$lib/forum/badges/display';
	import { cachedMemberTagsState } from '$lib/forum/upgrade';
	import { i18n } from '$lib/i18n';
	import { defaultMemberTags } from '$lib/model/defaults';
	import type { MemberTag } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { cn } from '$lib/utils';
	import { pageCount, pageSlice, readPage } from '$lib/pagination';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import DeleteMemberTagDialog from './_components/DeleteMemberTagDialog.svelte';
	import { tagHolders } from './_components/tagHolders';

	/** A reorder is being saved. */
	let busy = $state(false);
	/** The delete dialog is deleting. */
	let deleting = $state(false);
	let deleteDialog = $state<ReturnType<typeof DeleteMemberTagDialog> | null>(null);
	/** Optimistic order while a reorder is being saved. */
	let pending = $state<MemberTag[] | null>(null);
	const drag = new DragReorder();
	let list = $state<HTMLElement | null>(null);
	/** Re-apply's progress while it runs (total 0 while it reads who to recalculate). */
	let run = $state<{ done: number; total: number } | null>(null);
	/** The people the last Re-apply could not update. */
	let failed = $state<string[]>([]);
	/** The gone accounts the last Re-apply removed the tags and records of. */
	let removed = $state<string[]>([]);
	/** Still shown: a move that ends after the admin left does not bring them back here. */
	let alive = true;
	onDestroy(() => (alive = false));

	const reapplying = $derived(run !== null);
	const locked = $derived(busy || deleting || reapplying);
	const tags = $derived(pending ?? forum.settings?.member_tags ?? []);
	const pages = $derived(pageCount(tags.length));
	const current = $derived(readPage(page.url.searchParams.get('page'), pages));
	const shown = $derived(pageSlice(tags, current));
	const holders = $derived(tagHolders());
	/** The built-ins' current names, for the intro (renamed ones too). */
	const builtins = $derived(
		builtinNames(forum.settings?.member_tags ?? defaultMemberTags(), i18n.locale)
	);
	const status = $derived(cached('admin:badges-status', [STATUS_TAG], fetchBadgesStatus));
	/** Before "Update forum" there is nothing to re-apply, and no folder to write tags to. */
	const upgrade = $derived(cachedMemberTagsState());
	const needsUpdate = $derived(upgrade.data === 'needs_update');

	// A run goes on after an in-app navigation, but its progress and failures are no longer
	// shown; closing the tab stops it. Ask first.
	guardLeave(
		'member-tags-run',
		() => (reapplying || deleting ? 'moving' : null),
		() => confirm($_('membertags.leave_running'))
	);

	const nameOf = (t: MemberTag) => tagName(t, i18n.locale);
	const n = (v: number) => formatNumber(v, i18n.locale);
	const pageHref = (p: number) => href(listPath('tags', p));

	/** Another page from the pager: the list's top comes into view and takes the focus. */
	async function toPage(p: number): Promise<void> {
		await goto(pageHref(p), { noScroll: true, keepFocus: true });
		await tick();
		revealList(list);
	}

	/** Shows the page that holds `key`: a move can take a tag to the next or previous page. */
	async function follow(key: string): Promise<void> {
		const target = tagPage(tags, key);
		if (alive && target !== current)
			await goto(pageHref(target), { replaceState: true, noScroll: true, keepFocus: true });
	}

	/** Saves a new order, optimistic while it runs; `write` is the change to the stored order. */
	async function apply(
		key: string,
		next: MemberTag[],
		write: () => Promise<void>
	): Promise<boolean> {
		pending = next;
		busy = true;
		void follow(key);
		try {
			await write();
			await forum.load();
			toast.success($_('customize.order_saved'));
			return true;
		} catch (e) {
			notifyError(e);
			await forum.load().catch(() => {});
			return false;
		} finally {
			pending = null;
			busy = false;
		}
	}

	async function step(t: MemberTag, delta: -1 | 1): Promise<void> {
		if (locked) return; // one move at a time: each one starts from the saved order
		const next = stepItem(tags, t.key, delta);
		if (next === tags) return;
		await apply(t.key, next, () => moveMemberTag(t.key, delta));
		await follow(t.key);
		await refocusReorder(rowId('tags', t.key), delta === -1 ? 'up' : 'down');
	}

	/**
	 * Dropped on a row of this page: the dragged tag goes before the one the drop chose. The drop
	 * reads the whole order, so after this page's last row means before the next page's first.
	 */
	async function onDrop(e: DragEvent, key: string): Promise<void> {
		const r = drag.drop(
			e,
			key,
			tags.map((t) => t.key)
		);
		if (!r || locked) return;
		const next = placeBefore(tags, (t) => t.key, r.moved, r.before);
		await apply(r.moved, next, () => placeMemberTag(r.moved, r.before));
		await follow(r.moved);
	}

	async function reapply(): Promise<void> {
		if (locked || needsUpdate) return;
		run = { done: 0, total: 0 };
		failed = [];
		removed = [];
		try {
			const res = await reapplyAll({ onProgress: (done, total) => (run = { done, total }) });
			failed = res.failed;
			removed = res.removed;
			const count = res.failed.length;
			const gone = res.removed.length;
			// the spec's "toast plus a list on the page": the lists stay under the header
			const description = gone
				? $_('membertags.reapply_removed', { values: { count: gone, n: n(gone) } })
				: undefined;
			if (count)
				toast.error($_('membertags.reapply_failed', { values: { count, n: n(count) } }), {
					description
				});
			else toast.success($_('membertags.reapply_done'), { description });
		} catch (e) {
			notifyError(e);
		} finally {
			run = null;
			void status.refresh();
		}
	}
</script>

<div class="flex flex-col gap-6">
	<header class="flex flex-wrap items-start gap-3">
		<div class="flex min-w-0 flex-1 basis-64 flex-col gap-1">
			<h1 class="text-xl font-semibold">{$_('membertags.title')}</h1>
			<p class="text-sm text-muted-foreground">
				{$_('membertags.intro', { values: { names: builtins } })}
			</p>
		</div>
		<div class="flex flex-wrap items-center gap-2">
			<Button
				variant="outline"
				disabled={locked || !forum.settings || needsUpdate}
				title={$_('membertags.reapply_hint')}
				onclick={reapply}
				data-testid="reapply"
			>
				<RefreshCwIcon class={reapplying ? 'animate-spin' : ''} aria-hidden="true" />
				{$_('membertags.reapply')}
			</Button>
			<!-- a disabled link would still look clickable: a disabled button until the update -->
			<Button
				href={needsUpdate ? undefined : href(newPath('tags', current))}
				disabled={needsUpdate}
				data-testid="tag-new"
			>
				<PlusIcon aria-hidden="true" />
				{$_('membertags.new')}
			</Button>
		</div>
	</header>

	{#if needsUpdate}
		<MemberTagsUpdateHint />
	{/if}

	{#if run}
		<RunProgress
			title={$_('membertags.reapply_title')}
			done={run.done}
			total={run.total}
			hint={$_('membertags.reapply_hint')}
		/>
	{:else}
		{#if failed.length}
			<FailedPeople
				message={$_('membertags.reapply_failed', {
					values: { count: failed.length, n: n(failed.length) }
				})}
				people={failed}
				testid="reapply-failed"
			/>
		{/if}
		{#if removed.length}
			<FailedPeople
				message={$_('membertags.reapply_removed', {
					values: { count: removed.length, n: n(removed.length) }
				})}
				people={removed}
				label={$_('membertags.removed_people')}
				tone="info"
				testid="reapply-removed"
			/>
		{/if}
	{/if}
	{#if !run && !failed.length && status.data?.stale}
		{@const since = status.data.since}
		<p
			class="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
			role="status"
			data-testid="badges-stale-notice"
		>
			<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
			{since
				? $_('membertags.stale_since', { values: { when: formatRelative(since, i18n.locale) } })
				: $_('membertags.stale')}
		</p>
	{/if}

	<section class="flex min-w-0 flex-col gap-4">
		{#if !forum.settings}
			<div class="flex flex-col gap-2" aria-busy="true">
				{#each [0, 1, 2] as i (i)}
					<Skeleton class="h-16 w-full rounded-lg" />
				{/each}
			</div>
		{:else}
			<ul
				bind:this={list}
				class="flex scroll-mt-4 flex-col gap-2 outline-none"
				aria-label={$_('membertags.title')}
				tabindex="-1"
			>
				{#each shown as t (t.key)}
					{@const idx = tags.findIndex((x) => x.key === t.key)}
					{@const other = otherName(t.name, t.key, i18n.locale)}
					{@const count = holders.data?.get(t.key) ?? 0}
					<li
						id={rowId('tags', t.key)}
						class={cn(
							'flex scroll-mt-4 items-center gap-3 rounded-lg border border-border bg-card p-3',
							drag.dragKey === t.key && 'opacity-50',
							drag.dropAt?.key === t.key && !drag.dropAt.after && 'border-t-2 border-t-primary',
							drag.dropAt?.key === t.key && drag.dropAt.after && 'border-b-2 border-b-primary'
						)}
						data-testid="tag-row"
						draggable={!locked}
						ondragstart={(e) => drag.start(e, t.key, locked)}
						ondragover={(e) => drag.over(e, t.key, true)}
						ondragleave={() => drag.leave(t.key)}
						ondrop={(e) => onDrop(e, t.key)}
						ondragend={() => drag.end()}
					>
						<span
							class="flex cursor-grab items-center text-muted-foreground active:cursor-grabbing"
							title={$_('customize.drag_handle', { values: { name: nameOf(t) } })}
						>
							<GripVerticalIcon class="size-4" aria-hidden="true" />
						</span>
						<div class="flex min-w-0 flex-1 flex-col gap-1.5">
							<div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
								<MemberTagChip tag={t} />
								{#if other}
									<span class="min-w-0 truncate text-sm text-muted-foreground" dir="auto">
										{other}
									</span>
								{/if}
							</div>
							<div
								class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
							>
								{#if t.builtin}
									<span class="inline-flex items-center gap-1" data-testid="tag-builtin">
										<LockIcon class="size-3.5 shrink-0" aria-hidden="true" />
										{$_('membertags.builtin')}
									</span>
								{/if}
								{#if holders.data}
									<span class="inline-flex items-center gap-1" data-testid="tag-people">
										<UsersIcon class="size-3.5 shrink-0" aria-hidden="true" />
										{$_('membertags.people_count', { values: { count, n: n(count) } })}
									</span>
								{:else if !holders.error}
									<Skeleton class="h-3.5 w-20" />
								{/if}
							</div>
						</div>
						<div class="flex shrink-0 items-center gap-0.5">
							<Button
								variant="ghost"
								size="icon-sm"
								disabled={locked || idx <= 0}
								aria-label={$_('customize.move_up', { values: { name: nameOf(t) } })}
								data-reorder="up"
								onclick={() => step(t, -1)}
							>
								<ArrowUpIcon />
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								disabled={locked || idx >= tags.length - 1}
								aria-label={$_('customize.move_down', { values: { name: nameOf(t) } })}
								data-reorder="down"
								onclick={() => step(t, 1)}
							>
								<ArrowDownIcon />
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								href={href(editPath('tags', t.key, current))}
								aria-label={$_('membertags.edit', { values: { name: nameOf(t) } })}
								data-edit
							>
								<PencilIcon />
							</Button>
							{#if t.builtin}
								<!-- keeps the arrows and Edit in line with the rows that have Delete -->
								<span class="size-7 shrink-0" aria-hidden="true"></span>
							{:else}
								<Button
									variant="ghost"
									size="icon-sm"
									class="text-destructive"
									disabled={locked || needsUpdate}
									aria-label={$_('membertags.delete_named', { values: { name: nameOf(t) } })}
									data-testid="tag-delete"
									onclick={() => deleteDialog?.ask(t)}
								>
									<TrashIcon />
								</Button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			<Pager
				page={current}
				count={pages}
				href={pageHref}
				label={$_('membertags.pages')}
				onpage={toPage}
			/>
		{/if}
	</section>
</div>

<DeleteMemberTagDialog bind:this={deleteDialog} bind:busy={deleting} />
