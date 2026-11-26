<!--
  A category's form on a page of its own: /admin/categories/new (`original` null) and
  /admin/categories/<key>. A back link to the list page it was opened from (`from`), the title
  (with Delete for an existing category), the notices an edit may need (the access changed
  elsewhere, post types still in use, an unfinished move to resume, a move's progress), and the
  form. Saving goes back to the list, on the page that shows the category; Cancel goes back to
  where the admin came from. Leaving with unsaved edits, or while threads are being moved, asks
  first (closing the tab stops a running move: review C-I5, C-M8).
  The form's Roles section only lists the custom roles that reach this category, each a link to
  its own page on Roles, the one place a role's powers in a category change (CategoryRoles).
  Saving writes the category alone and never asks for an administrator's sign-in.
  Props: original (the category as stored when the page opened, null when creating), from
  (the list page it was opened from).
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import RotateCcwIcon from '@lucide/svelte/icons/rotate-ccw';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import CategoryForm from '$lib/components/admin/CategoryForm.svelte';
	import { tierLabelKey } from '$lib/model/tiers';
	import { adminErrorText, notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import * as Dialog from '$lib/components/ui/dialog';
	import {
		blankCategory,
		categoryFamilies,
		categoryPage,
		listBase,
		listPath,
		localName
	} from '$lib/forum/admin/adminLists';
	import {
		PostTypesInUseError,
		createCategory,
		inspectCategory,
		planCategoryEdit,
		prepareCategoryEdit,
		saveCategoryEdit,
		storedCategory,
		type TypeUse
	} from '$lib/forum/admin/categoriesAdmin';
	import {
		applyCategoryPicture,
		categoryPicture,
		type PictureChange
	} from '$lib/forum/admin/categoryPicture';
	import { formText, leaveReason } from '$lib/forum/admin/formState';
	import { guardLeave } from '$lib/forum/admin/leaveGuard.svelte';
	import { cachedTemplatesState } from '$lib/forum/templates';
	import { cachedCustomRolesState, cachedReplyLevelsState } from '$lib/forum/upgrade';
	import { i18n } from '$lib/i18n';
	import type { Category, TierKey } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import CategoryRoles from './CategoryRoles.svelte';
	import DeleteCategoryDialog from './DeleteCategoryDialog.svelte';

	interface Props {
		original: Category | null;
		from: number;
	}

	let { original, from }: Props = $props();

	interface Editing {
		draft: Category;
		original: Category | null;
	}
	interface Move {
		to: TierKey;
		done: number;
		total: number;
		failed: boolean;
		error?: string;
	}
	/** A tier move as read from the stored category just before the confirm. */
	interface PlannedMove {
		from: TierKey;
		to: TierKey;
		threads: number;
	}
	/**
	 * Threads of this category stored under another tier: `count` null after a move that
	 * emptied the entry's folder (findUnfinishedMove), a number when both folders hold
	 * threads (findSplitMove).
	 */
	interface Unfinished {
		tier: TierKey;
		count: number | null;
	}

	const postTypes = $derived(forum.settings?.post_types ?? []);

	/** The page edits the category as it was when the page opened; later reloads leave it be. */
	let editing = $state<Editing>(
		untrack(() =>
			original
				? { draft: structuredClone($state.snapshot(original)) as Category, original }
				: { draft: blankCategory(forum.categories, postTypes), original: null }
		)
	);
	/** The form as it last matched the stored category (or the blank one): edits differ from it. */
	let baseline = $state(untrack(() => formText(editing.draft)));
	let threadCount = $state<number | null>(untrack(() => (original ? null : 0)));
	/** The picture change the form holds, and the stored picture's address (null when none). */
	let picture = $state<PictureChange>({ kind: 'keep' });
	let pictureUrl = $state<string | null>(null);
	let unfinished = $state<Unfinished | null>(null);
	let busy = $state(false);
	let move = $state<Move | null>(null);
	let confirmMove = $state(false);
	/** The move the confirm shows, and the one a Resume after a failure repeats. */
	let planned = $state<PlannedMove | null>(null);
	/** The confirm is for resuming an earlier, unfinished move (not for a tier just picked). */
	let resuming = $state(false);
	/** The stored tier changed elsewhere and this form picked a tier: reload first. */
	let stale = $state<TierKey | null>(null);
	/** Unticked post types that still have threads here: the save is refused. */
	let blocked = $state<TypeUse[]>([]);
	/** True while the delete dialog checks or deletes. */
	let deleting = $state(false);
	let deleteDialog = $state<ReturnType<typeof DeleteCategoryDialog> | null>(null);
	/** Saved or deleted: the page is on its way back to the list and leaves without asking. */
	let done = $state(false);
	/** Still shown: a save that ends after the admin left does not take them back to the list. */
	let alive = true;
	onDestroy(() => (alive = false));

	/** The custom roles: the Roles section lists them, and the form refuses a key one still holds. */
	const customRoles = $derived(forum.settings?.custom_roles ?? []);
	// Two steps, as the Roles pages do: a reaction that creates the cache entry does not track
	// what it reads from it, so `.data` read in the same $derived would never update.
	const rolesState = $derived(cachedCustomRolesState());
	const rolesReady = $derived(rolesState.data === 'ready');
	const replyState = $derived(cachedReplyLevelsState());
	const replyReady = $derived(replyState.data === 'ready');
	/** The starting text for new threads is offered once "Update forum" brought it. */
	const templatesState = $derived(cachedTemplatesState());

	const dirty = $derived(formText(editing.draft) !== baseline || picture.kind !== 'keep');
	const moving = $derived(!!move && !move.failed && busy);

	guardLeave(
		'category-form',
		() => leaveReason({ dirty, moving, done }),
		(r) => confirm($_(r === 'moving' ? 'customize.leave_moving' : 'customize.leave_unsaved'))
	);

	const others = $derived(forum.categories.filter((c) => c.key !== editing.original?.key));
	const nameOf = (c: Category) => localName(c.name, c.key, i18n.locale);
	const typeLabel = (key: string) => {
		const pt = postTypes.find((p) => p.key === key);
		return pt ? localName(pt.label, key, i18n.locale) : key;
	};
	const tierName = (t: TierKey) => $_(tierLabelKey(t));

	/** Cancel steps back in history when the admin came from the list, so it keeps its scroll. */
	let cameFromList = false;
	afterNavigate(({ from: prev }) => {
		cameFromList = !!prev && prev.url.pathname.replace(/\/+$/, '') === href(listBase('categories'));
	});

	function cancel(): void {
		if (cameFromList) history.back();
		else void goto(href(listPath('categories', from)), { replaceState: true });
	}

	/** Back to the list once saved: on the page that shows the category, scrolled to it. */
	function finish(key: string): void {
		done = true;
		if (!alive) return;
		const page = categoryPage(categoryFamilies(forum.categories), key);
		void goto(href(listPath('categories', page, key)), { replaceState: true });
	}

	function deleted(): void {
		done = true;
		if (alive) void goto(href(listPath('categories', from)), { replaceState: true });
	}

	/**
	 * Writes the category with `save`, reloads the forum, shows the save's toasts (`saved`) and
	 * goes back to the list.
	 */
	async function commit(key: string, save: () => Promise<void>, saved: () => void): Promise<void> {
		await save();
		await forum.load();
		saved();
		finish(key);
	}

	/**
	 * Thread count and interrupted-move detection for the category being edited, from one read
	 * of its tier folders (inspectCategory).
	 */
	function inspect(c: Category): void {
		const key = c.key;
		const current = () => editing.original?.key === key;
		const { threads, move } = inspectCategory(c);
		threads
			.then((n) => {
				if (current()) threadCount = n;
			})
			.catch(() => {
				if (current()) threadCount = 0;
			});
		move
			.then((u) => {
				if (current()) unfinished = u;
			})
			.catch(() => {});
	}

	untrack(() => {
		if (original) {
			inspect(original);
			const key = original.key;
			categoryPicture(key)
				.then((url) => (pictureUrl = url))
				.catch(() => {});
		}
	});

	/**
	 * Wraps a category write so the picture follows it. A picture that fails is reported with
	 * its own toast, never rethrown: the category is stored, and `commit` treating it as unsaved
	 * would make a retry of a new category fail with "key taken".
	 */
	function withPicture(
		key: string,
		change: PictureChange,
		write: () => Promise<void>
	): () => Promise<void> {
		return async () => {
			await write();
			try {
				await applyCategoryPicture(key, change);
			} catch (e) {
				console.warn('montada: could not save the category picture', e);
				toast.error($_('customize.err_picture_not_saved'));
				return;
			}
			if (change.kind === 'keep') return;
			// the preview follows what is stored, so it never falls back to the old picture
			pictureUrl = await categoryPicture(key).catch(() =>
				change.kind === 'remove' ? null : pictureUrl
			);
			picture = { kind: 'keep' };
		};
	}

	function resetFlags(): void {
		move = null;
		unfinished = null;
		planned = null;
		stale = null;
		blocked = [];
		resuming = false;
	}

	/**
	 * After the tier changed elsewhere: the stored category becomes the form's starting point,
	 * and the fields this form changed (except the tier) are kept on top of it.
	 */
	async function reloadEditing(): Promise<void> {
		if (!editing.original) return;
		const start = editing.original;
		const draft = $state.snapshot(editing.draft) as Category;
		busy = true;
		try {
			const fresh = await storedCategory(start.key);
			if (!fresh) throw new Error('customize.err_category_gone');
			const kept = planCategoryEdit(start, { ...draft, tier: start.tier }, fresh).next;
			resetFlags();
			threadCount = null;
			editing = { draft: kept, original: fresh };
			baseline = formText(fresh);
			inspect(fresh);
			void forum.load().catch(() => {});
		} catch (e) {
			notifyError(e);
		} finally {
			busy = false;
		}
	}

	/** Shows what the save was refused for (review C-I1, C-C1). */
	function refused(e: unknown): void {
		if (e instanceof PostTypesInUseError) blocked = e.inUse;
		if (e instanceof Error && e.message === 'customize.err_tier_changed') {
			const key = editing.original?.key;
			if (key)
				void storedCategory(key)
					.then((c) => {
						if (c && editing.original?.key === key) stale = c.tier;
					})
					.catch(() => {});
		}
	}

	/**
	 * Create, or plan the edit against the category as stored NOW (review C-C1): a tier move
	 * is confirmed as stored tier → picked tier, an untouched tier keeps the stored one, and
	 * unticked post types that still have threads refuse the save (review C-I1).
	 */
	async function submit(draft: Category): Promise<void> {
		if (!editing.original) {
			busy = true;
			try {
				const next = $state.snapshot(draft) as Category;
				const withPic = withPicture(next.key, $state.snapshot(picture) as PictureChange, () =>
					createCategory(next)
				);
				await commit(next.key, withPic, () => {
					toast.success($_('customize.category_created'));
				});
			} catch (e) {
				notifyError(e);
			} finally {
				busy = false;
			}
			return;
		}
		busy = true;
		blocked = [];
		stale = null;
		let next: PlannedMove | null = null;
		try {
			const check = await prepareCategoryEdit(editing.original, $state.snapshot(draft) as Category);
			if (check.inUse.length) throw new PostTypesInUseError(check.inUse);
			if (check.plan.move) next = { ...check.plan.move, threads: check.threads };
		} catch (e) {
			refused(e);
			notifyError(e);
			if (resuming) cancelMove();
			return;
		} finally {
			busy = false;
		}
		if (next && (next.threads > 0 || resuming)) {
			planned = next;
			confirmMove = true;
			return;
		}
		// an empty category moves nothing anyone could read: no confirm needed
		await runUpdate(next);
	}

	/**
	 * Saves the draft against the freshly read stored version (saveCategoryEdit). `confirmed`
	 * is the move the admin confirmed; a Resume after a failure repeats it.
	 */
	async function runUpdate(confirmed: PlannedMove | null): Promise<void> {
		if (!editing.original) return;
		confirmMove = false;
		const start = editing.original;
		const draft = $state.snapshot(editing.draft) as Category;
		busy = true;
		planned = confirmed;
		if (confirmed) move = { to: confirmed.to, done: 0, total: 0, failed: false };
		try {
			let plan: Awaited<ReturnType<typeof saveCategoryEdit>> | null = null;
			const withPic = withPicture(
				start.key,
				$state.snapshot(picture) as PictureChange,
				async () => {
					try {
						plan = await saveCategoryEdit(start, draft, {
							confirmed: confirmed ? { from: confirmed.from, to: confirmed.to } : undefined,
							onProgress: (moved, total) => {
								if (confirmed) move = { to: confirmed.to, done: moved, total, failed: false };
							}
						});
					} catch (e) {
						// the move stays resumable: say so here, whichever way the save was run
						if (confirmed && move)
							move = {
								...move,
								failed: true,
								error: adminErrorText(e).detail ?? adminErrorText(e).title
							};
						refused(e);
						throw e;
					}
				}
			);
			await commit(start.key, withPic, () => {
				toast.success($_('customize.category_saved'));
				const kept = (plan as { keptTier?: TierKey } | null)?.keptTier;
				if (kept) toast.warning($_('customize.tier_kept', { values: { tier: tierName(kept) } }));
			});
		} catch (e) {
			if (confirmed && move && !move.failed)
				move = {
					...move,
					failed: true,
					error: adminErrorText(e).detail ?? adminErrorText(e).title
				};
			refused(e);
			notifyError(e);
		} finally {
			busy = false;
		}
	}

	/** Resuming changes who can read: it goes through the same from → to confirm. */
	function resumeUnfinished(): void {
		if (!unfinished) return;
		editing.draft.tier = unfinished.tier;
		resuming = true;
		void submit(editing.draft);
	}

	/** Leaving the confirm without confirming puts back the tier a resume had picked. */
	function cancelMove(): void {
		if (resuming && editing.original) editing.draft.tier = editing.original.tier;
		resuming = false;
		confirmMove = false;
		if (!move) planned = null;
	}

	function confirmMoveNow(): void {
		resuming = false;
		void runUpdate(planned);
	}
</script>

{#snippet rolesSection()}
	{#if rolesReady}
		<CategoryRoles
			roles={customRoles}
			category={editing.original?.key ?? ''}
			tier={editing.draft.tier}
		/>
	{/if}
{/snippet}

<div class="mx-auto flex w-full max-w-5xl flex-col gap-6">
	<header class="flex flex-col gap-2">
		<a
			href={href(listPath('categories', from))}
			class="-ms-2 inline-flex min-h-9 items-center gap-2 self-start rounded-lg px-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
		>
			<ArrowLeftIcon class="size-4 rtl:-scale-x-100" aria-hidden="true" />
			{$_('customize.back_to_categories')}
		</a>
		<div class="flex flex-wrap items-center gap-3">
			<h1 class="min-w-0 flex-1 text-xl font-semibold">
				{editing.original
					? $_('customize.category_edit', { values: { name: nameOf(editing.original) } })
					: $_('customize.category_new')}
			</h1>
			{#if editing.original}
				{@const stored = editing.original}
				<Button
					variant="ghost"
					class="text-destructive hover:text-destructive"
					disabled={busy || deleting || unfinished !== null}
					onclick={() => deleteDialog?.ask(stored)}
				>
					<TrashIcon aria-hidden="true" />
					{$_('customize.delete')}
				</Button>
			{/if}
		</div>
	</header>

	{#if stale}
		<div
			class="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
			role="alert"
		>
			<p>{$_('customize.stale_tier', { values: { tier: tierName(stale) } })}</p>
			<Button size="sm" class="self-start" disabled={busy} onclick={reloadEditing}>
				<RotateCcwIcon />
				{$_('customize.stale_reload')}
			</Button>
		</div>
	{/if}

	{#if blocked.length}
		<div
			class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
			role="alert"
		>
			{$_('customize.type_in_use', {
				values: {
					list: blocked
						.map((u) =>
							$_('customize.type_in_use_item', {
								values: { type: typeLabel(u.type), count: u.count }
							})
						)
						.join(', ')
				}
			})}
		</div>
	{/if}

	{#if unfinished && !move}
		<div
			class="flex flex-col gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm"
			role="status"
		>
			{#if unfinished.count === null}
				<p class="font-medium">
					{$_('customize.move_unfinished', { values: { tier: tierName(unfinished.tier) } })}
				</p>
				<p class="text-muted-foreground">{$_('customize.move_unfinished_hint')}</p>
			{:else}
				<!-- both tiers hold threads: an interrupted move, or a stray (review C-I5) -->
				<p class="font-medium">
					{$_('customize.move_split', {
						values: { count: unfinished.count, tier: tierName(unfinished.tier) }
					})}
				</p>
				<p class="text-muted-foreground">
					{$_('customize.move_split_hint', { values: { tier: tierName(unfinished.tier) } })}
				</p>
			{/if}
			<Button size="sm" class="self-start" disabled={busy} onclick={resumeUnfinished}>
				<RotateCcwIcon />
				{$_('customize.move_resume')}
			</Button>
		</div>
	{/if}

	{#if move}
		{@const pct = move.total ? Math.round((move.done / move.total) * 100) : 0}
		<div class="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm" role="status">
			<p class="font-medium">
				{move.total
					? $_('customize.move_progress', { values: { done: move.done, total: move.total } })
					: $_('customize.move_preparing')}
			</p>
			<div
				class="h-2 overflow-hidden rounded-full bg-muted"
				role="progressbar"
				aria-valuemin={0}
				aria-valuemax={move.total || 1}
				aria-valuenow={move.done}
			>
				<div
					class={cn(
						'h-full rounded-full transition-all',
						move.failed ? 'bg-destructive' : 'bg-primary'
					)}
					style:width="{move.failed && !move.total ? 100 : pct}%"
				></div>
			</div>
			{#if move.failed}
				<p class="text-destructive">{$_('customize.move_failed')}</p>
				{#if move.error}<p class="text-xs text-muted-foreground">{move.error}</p>{/if}
				<Button size="sm" class="self-start" disabled={busy} onclick={() => runUpdate(planned)}>
					<RotateCcwIcon />
					{$_('customize.move_resume')}
				</Button>
			{:else}
				<p class="text-xs text-muted-foreground">{$_('customize.move_leave_warning')}</p>
			{/if}
		</div>
	{/if}

	<Card.Root>
		<Card.Content>
			<CategoryForm
				bind:draft={editing.draft}
				original={editing.original}
				{others}
				{postTypes}
				{threadCount}
				{busy}
				bind:picture
				{pictureUrl}
				{customRoles}
				privateReady={rolesReady}
				{replyReady}
				{rolesSection}
				templateState={templatesState.data}
				onsubmit={submit}
				oncancel={cancel}
			/>
		</Card.Content>
	</Card.Root>
</div>

<Dialog.Root
	bind:open={confirmMove}
	onOpenChange={(open) => {
		if (!open) cancelMove();
	}}
>
	<Dialog.Content showCloseButton={false} class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>
				{$_(resuming ? 'customize.move_resume_title' : 'customize.move_confirm_title', {
					values: { name: nameOf(editing.original ?? editing.draft) }
				})}
			</Dialog.Title>
			<Dialog.Description>
				{#if resuming}
					{$_('customize.move_resume_body')}
				{:else}
					{$_('customize.move_warning', {
						values: {
							name: nameOf(editing.original ?? editing.draft),
							count: planned?.threads ?? threadCount ?? 0
						}
					})}
				{/if}
			</Dialog.Description>
		</Dialog.Header>
		{#if planned}
			<!-- the stored tier read just now, never the form's snapshot (review C-C1) -->
			<p class="text-sm">
				<span class="text-muted-foreground">{tierName(planned.from)}</span>
				<span aria-hidden="true" class="mx-1 inline-block rtl:-scale-x-100">→</span>
				<span class="font-medium">{tierName(planned.to)}</span>
			</p>
		{/if}
		<Dialog.Footer>
			<Button variant="ghost" onclick={cancelMove}>{$_('customize.cancel')}</Button>
			<Button onclick={confirmMoveNow}>{$_('customize.move_confirm')}</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<DeleteCategoryDialog bind:this={deleteDialog} bind:busy={deleting} ondeleted={deleted} />
