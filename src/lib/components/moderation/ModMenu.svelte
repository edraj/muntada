<!--
  Moderator menu on a post, rendered only when the person moderates the thread's category.
  For the thread: pin/unpin, lock/unlock, move (category picker with progress and resume),
  delete. With `reply`: delete that reply only.
  Moves run in $lib/forum/admin/moves.svelte (not here): on the thread page the move itself
  unmounts this menu, so progress and failures also go to toasts, and an unfinished move of
  this thread (from any menu, before a reload too) shows "Resume move to X" here, resuming
  from where the move began. When the target category became more public since, the resume
  opens the dialog, which says so and offers "Resume anyway" (review C-I6).
  On the thread's own page, deleting the thread goes to its category and moving it follows it
  to its new address; elsewhere (the moderation queue) the cache refresh is enough.
  The delete and move dialogs mount on their first open and then stay mounted.
  On the thread's own page (the page scopes `replyPicker` to it), the thread's menu also offers
  "Select replies" (bulk moderation, round 3): it loads the replies' toolbar and starts selecting.
  For built-in staff, once "Update forum" has added them (feature 7): "Warn the author…" and, for
  admins, "Suspend the author…" (ModActionDialogs, about this post), on a post of someone else.
  On the thread, once "Update forum" brought duplicate questions (round 3): "Duplicate of…"
  (DuplicateDialog, which mounts on its first open) or, on a thread marked one, "Not a duplicate".
  Props: { thread: Thread; reply?: Reply }.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import { get } from 'svelte/store';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import FolderInputIcon from '@lucide/svelte/icons/folder-input';
	import LockIcon from '@lucide/svelte/icons/lock';
	import LockOpenIcon from '@lucide/svelte/icons/lock-open';
	import PinIcon from '@lucide/svelte/icons/pin';
	import PinOffIcon from '@lucide/svelte/icons/pin-off';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import CirclePauseIcon from '@lucide/svelte/icons/circle-pause';
	import ListChecksIcon from '@lucide/svelte/icons/list-checks';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import CopyXIcon from '@lucide/svelte/icons/copy-x';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import {
		canMoveTo,
		hardDelete,
		setLocked,
		setPinned,
		setThreadSlowMode
	} from '$lib/forum/admin/moderation';
	import { cachedDuplicatesState, unmarkDuplicate } from '$lib/forum/duplicates';
	import { cachedSlowModeState } from '$lib/forum/slowMode.svelte';
	import { SLOW_MODE_OPTIONS, slowLabel, slowSeconds } from '$lib/model/slowMode';
	import TimerIcon from '@lucide/svelte/icons/timer';
	import {
		morePublic,
		moveErrorText,
		needsWiderConfirm,
		pendingMoveFor,
		startMove
	} from '$lib/forum/admin/moves.svelte';
	import { pickText } from '$lib/format';
	import { replyPicker } from '$lib/forum/admin/picker.svelte';
	import { postTitle } from '$lib/forum/modlog';
	import { getProfile } from '$lib/forum/profiles';
	import { cachedSuspensionsState } from '$lib/forum/suspensions';
	import DuplicateDialog from './DuplicateDialog.svelte';
	import ModActionDialogs from './ModActionDialogs.svelte';
	import { loadBulkPart } from './bulkParts.svelte';
	import { i18n } from '$lib/i18n';
	import { catOf } from '$lib/model/access';
	import { repliesSubpath, threadUrl } from '$lib/model/paths';
	import type { Category, Reply, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	interface Props {
		thread: Thread;
		reply?: Reply;
	}

	let { thread, reply }: Props = $props();

	let busy = $state(false);
	let deleteOpen = $state(false);
	let moveOpen = $state(false);
	let moveTo = $state('');
	// Each dialog mounts on its first open and then stays (a close animation, a running move's
	// progress): a page of posts would otherwise mount a portal per post that rarely opens.
	let deleteUsed = $state(false);
	let moveUsed = $state(false);

	// Shown at once after a change; the next fetch of `thread` takes over again.
	let pinned = $derived(thread.body.pinned);
	let locked = $derived(thread.body.locked);
	let marked = $derived(!!thread.body.duplicate_of);
	let dupOpen = $state(false);
	let dupUsed = $state(false);
	// duplicate questions wait for "Update forum" (its marker); two deriveds, as susState below
	const dupState = $derived(reply ? null : cachedDuplicatesState());
	const dupReady = $derived(dupState?.data === 'ready');
	/** The thread's own slow mode (0: its category's), once "Update forum" brought slow mode. */
	let slow = $derived(slowSeconds(thread.body.slow_mode_seconds));
	// (two deriveds, as below)
	const slowState = $derived(reply ? null : cachedSlowModeState());
	const slowReady = $derived(slowState?.data === 'ready');
	function slowText(s: number): string {
		const l = slowLabel(s);
		return tr(l.key, { n: l.n });
	}

	const title = $derived(thread.body.title);
	/** This thread's unfinished move (started here or anywhere else in this tab). */
	const pending = $derived(reply ? null : pendingMoveFor(thread.shortname));
	const moving = $derived(pending?.running === true);
	/** The resume waits for the moderator to accept a more public target. */
	const wider = $derived(pending ? needsWiderConfirm(pending) : false);
	const moderates = $derived(session.access.canModerate(catOf(thread)));
	// every other category the person moderates, in forum order; those whose folder refuses this
	// post type are disabled
	const others = $derived(
		forum.categories.filter((c) => c.key !== thread.category && session.access.canModerate(c))
	);
	const targets = $derived(others.filter((c) => canMoveTo(thread, c, session.access.canModerate)));
	const chosen = $derived(others.find((c) => c.key === moveTo));
	/** More people can read the chosen target than the thread's category now. */
	const widerChoice = $derived(!!chosen && morePublic(chosen.tier, thread.tier));
	const catName = (c: Pick<Category, 'key' | 'name'>) => {
		const live = forum.category(c.key);
		return pickText((live ?? c).name, i18n.locale) || c.key;
	};
	// warn / suspend the author (feature 7): built-in staff, on someone else's post
	const post = $derived(reply ?? thread);
	// (two deriveds: an entry the cache makes while one derived runs is not tracked by that one)
	const susState = $derived(session.isModerator ? cachedSuspensionsState() : null);
	const susReady = $derived(susState?.data === 'ready');
	const onAuthor = $derived(
		susReady && !!post.owner && post.owner !== (session.user?.shortname ?? null)
	);
	let actionsUsed = $state(false);
	let dialogs = $state<ReturnType<typeof ModActionDialogs> | null>(null);
	async function onAuthorAction(kind: 'warn' | 'suspend') {
		actionsUsed = true;
		await tick();
		const profile = await getProfile(post.owner).catch(() => null);
		const who = { shortname: post.owner, displayname: profile?.displayname || post.owner };
		const about = { ref: post.ref, title: postTitle(post), thread: thread.body.title };
		if (kind === 'warn') dialogs?.warn(who, about);
		else dialogs?.suspend(who, about);
	}

	/** On the thread's own page (Select replies): the page scopes the reply selection to it. */
	const onPage = $derived(!reply && replyPicker.scope === repliesSubpath(thread.ref));
	async function selectReplies() {
		try {
			await loadBulkPart('RepliesBulk');
			replyPicker.start(repliesSubpath(thread.ref));
		} catch {
			toast.error(tr('bulkmod.load_failed'));
		}
	}

	const pct = $derived(
		pending && pending.total > 0 ? Math.round((pending.done / pending.total) * 100) : 0
	);

	/** Translations for code that may finish after this menu unmounted. */
	const tr = (key: string, values?: Record<string, string | number>) =>
		get(_)(key, values ? { values } : undefined);

	function samePath(a: string, b: string): boolean {
		try {
			return (
				decodeURIComponent(a).replace(/\/+$/, '') === decodeURIComponent(b).replace(/\/+$/, '')
			);
		} catch {
			return a === b;
		}
	}
	const urlOf = (t: Thread) => href(threadUrl(t) as `/${string}`);

	/** Our own error types in the reader's language; anything else is dmart's message. */
	function detail(e: unknown): string {
		const type = (e as { type?: unknown })?.type;
		if (type === 'not_found') return tr('moderation.err_not_found');
		if (type === 'post_type') return tr('moderation.err_post_type');
		if (type === 'same_category') return tr('moderation.err_same_category');
		return e instanceof Error ? e.message : String(e);
	}

	async function run(action: () => Promise<void>, doneKey: string): Promise<boolean> {
		busy = true;
		try {
			await action();
			toast.success(tr(doneKey));
			return true;
		} catch (e) {
			toast.error(tr('moderation.failed'), { description: detail(e) });
			return false;
		} finally {
			busy = false;
		}
	}

	async function togglePin() {
		const next = !pinned;
		if (
			await run(
				() => setPinned(thread, next),
				next ? 'moderation.pinned_done' : 'moderation.unpinned_done'
			)
		)
			pinned = next;
	}

	async function setSlow(value: string) {
		const next = slowSeconds(Number(value));
		if (next === slow) return;
		if (
			await run(
				() => setThreadSlowMode(thread, next),
				next ? 'slowmode.set_done' : 'slowmode.cleared_done'
			)
		)
			slow = next;
	}

	async function toggleLock() {
		const next = !locked;
		if (
			await run(
				() => setLocked(thread, next),
				next ? 'moderation.locked_done' : 'moderation.unlocked_done'
			)
		)
			locked = next;
	}

	function openDuplicate() {
		dupUsed = true;
		dupOpen = true;
	}

	/** After "Duplicate of…": the mark locks the thread. */
	function markedDone() {
		marked = true;
		locked = true;
	}

	async function unmark() {
		const unlocks = thread.body.duplicate_locked === true;
		if (await run(() => unmarkDuplicate(thread), 'duplicates.unmarked_done')) {
			marked = false;
			if (unlocks) locked = false;
		}
	}

	async function confirmDelete() {
		const leave = !reply && samePath(page.url.pathname, urlOf(thread));
		if (!(await run(() => hardDelete(reply ?? thread), 'moderation.deleted_done'))) return;
		deleteOpen = false;
		if (leave) void goto(href(`/c/${encodeURIComponent(thread.category)}`), { replaceState: true });
	}

	function openDelete() {
		deleteUsed = true;
		deleteOpen = true;
	}

	function openMove() {
		if (!pending) moveTo = '';
		moveUsed = true;
		moveOpen = true;
	}

	/**
	 * Starts the move, or resumes this thread's unfinished one (the store then uses the
	 * original source and target). Progress and failure also reach toasts, so they survive
	 * this menu unmounting; when it ends on the thread's old or current page, follow it.
	 */
	async function move(to: Category, allowWider = false) {
		const origin = pending?.from ?? thread;
		const stay = [urlOf(origin), urlOf(thread)];
		const moved = await startMove(thread, to, { allowWider });
		if (!moved) return; // failed: kept for Resume, shown in a toast and in this dialog
		moveOpen = false;
		if (stay.some((u) => samePath(page.url.pathname, u)))
			void goto(urlOf(moved), { replaceState: true });
	}

	function submitMove(e: SubmitEvent) {
		e.preventDefault();
		const to = pending?.to ?? forum.category(moveTo);
		if (to && !moving) void move(to, wider);
	}

	function resume() {
		if (!pending) return;
		// a more public target is never used without the dialog's explanation
		if (wider) openMove();
		else void move(pending.to);
	}
</script>

{#if moderates}
	{#if pending && !moving}
		<Button variant="outline" size="sm" onclick={resume} data-testid="mod-resume-move">
			<RotateCwIcon />
			<span>{$_('moderation.resume_move', { values: { category: catName(pending.to) } })}</span>
		</Button>
	{/if}
	<DropdownMenu.Root dir={i18n.dir}>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button
					{...props}
					variant="ghost"
					size="sm"
					disabled={busy}
					aria-label={$_(reply ? 'moderation.menu_reply' : 'moderation.menu_thread')}
					data-testid="mod-menu"
				>
					<ShieldIcon />
					<span class="hidden sm:inline">{$_('moderation.menu')}</span>
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end" class="w-48">
			{#if reply}
				<DropdownMenu.Item variant="destructive" onSelect={openDelete}>
					<Trash2Icon />
					<span>{$_('moderation.delete_reply')}</span>
				</DropdownMenu.Item>
				{@render authorItems()}
			{:else}
				<DropdownMenu.Item onSelect={togglePin}>
					{#if pinned}
						<PinOffIcon />
						<span>{$_('moderation.unpin')}</span>
					{:else}
						<PinIcon />
						<span>{$_('moderation.pin')}</span>
					{/if}
				</DropdownMenu.Item>
				<DropdownMenu.Item onSelect={toggleLock}>
					{#if locked}
						<LockOpenIcon />
						<span>{$_('moderation.unlock')}</span>
					{:else}
						<LockIcon />
						<span>{$_('moderation.lock')}</span>
					{/if}
				</DropdownMenu.Item>
				{#if dupReady}
					{#if marked}
						<DropdownMenu.Item onSelect={unmark} data-testid="mod-unmark-duplicate">
							<CopyXIcon />
							<span>{$_('duplicates.unmark')}</span>
						</DropdownMenu.Item>
					{:else}
						<DropdownMenu.Item onSelect={openDuplicate} data-testid="mod-mark-duplicate">
							<CopyIcon />
							<span>{$_('duplicates.mark')}</span>
						</DropdownMenu.Item>
					{/if}
				{/if}
				<DropdownMenu.Item onSelect={openMove}>
					<FolderInputIcon class="rtl:-scale-x-100" />
					<span>{$_('moderation.move')}</span>
				</DropdownMenu.Item>
				{#if onPage && !replyPicker.active}
					<DropdownMenu.Item onSelect={() => void selectReplies()} data-testid="mod-select-replies">
						<ListChecksIcon />
						<span>{$_('bulkmod.select_replies')}</span>
					</DropdownMenu.Item>
				{/if}
				{#if slowReady}
					<DropdownMenu.Sub>
						<DropdownMenu.SubTrigger data-testid="mod-slow-mode">
							<TimerIcon />
							<span>{$_('slowmode.menu')}</span>
						</DropdownMenu.SubTrigger>
						<DropdownMenu.SubContent class="w-44">
							<DropdownMenu.RadioGroup value={String(slow)} onValueChange={(v) => void setSlow(v)}>
								{#each SLOW_MODE_OPTIONS as s (s)}
									<DropdownMenu.RadioItem value={String(s)} disabled={busy}>
										{s ? slowText(s) : $_('slowmode.menu_category')}
									</DropdownMenu.RadioItem>
								{/each}
							</DropdownMenu.RadioGroup>
						</DropdownMenu.SubContent>
					</DropdownMenu.Sub>
				{/if}
				<DropdownMenu.Separator />
				<DropdownMenu.Item variant="destructive" onSelect={openDelete}>
					<Trash2Icon />
					<span>{$_('moderation.delete_thread')}</span>
				</DropdownMenu.Item>
				{@render authorItems()}
			{/if}
		</DropdownMenu.Content>
	</DropdownMenu.Root>

	{#snippet authorItems()}
		{#if onAuthor}
			<DropdownMenu.Separator />
			<DropdownMenu.Item onSelect={() => void onAuthorAction('warn')} data-testid="mod-warn-author">
				<TriangleAlertIcon />
				<span>{$_('suspensions.warn_author')}</span>
			</DropdownMenu.Item>
			{#if session.isAdmin}
				<DropdownMenu.Item
					variant="destructive"
					onSelect={() => void onAuthorAction('suspend')}
					data-testid="mod-suspend-author"
				>
					<CirclePauseIcon />
					<span>{$_('suspensions.suspend_author')}</span>
				</DropdownMenu.Item>
			{/if}
		{/if}
	{/snippet}

	{#if actionsUsed}
		<ModActionDialogs bind:this={dialogs} />
	{/if}

	{#if !reply && dupUsed}
		<DuplicateDialog {thread} bind:open={dupOpen} ondone={markedDone} />
	{/if}

	{#if deleteUsed}
		<Dialog.Root bind:open={deleteOpen}>
			<Dialog.Content
				showCloseButton={false}
				escapeKeydownBehavior={busy ? 'ignore' : 'close'}
				interactOutsideBehavior={busy ? 'ignore' : 'close'}
			>
				<Dialog.Header>
					<Dialog.Title>
						{$_(reply ? 'moderation.delete_reply_title' : 'moderation.delete_thread_title')}
					</Dialog.Title>
					<Dialog.Description>
						{#if reply}
							{$_('moderation.delete_reply_body')}
						{:else}
							{$_('moderation.delete_thread_body', { values: { title } })}
						{/if}
					</Dialog.Description>
				</Dialog.Header>
				<Dialog.Footer>
					<Button variant="outline" disabled={busy} onclick={() => (deleteOpen = false)}>
						{$_('common.cancel')}
					</Button>
					<Button variant="destructive" disabled={busy} onclick={confirmDelete}>
						{$_('moderation.delete_confirm')}
					</Button>
				</Dialog.Footer>
			</Dialog.Content>
		</Dialog.Root>
	{/if}

	{#if !reply && moveUsed}
		<Dialog.Root bind:open={moveOpen}>
			<Dialog.Content
				showCloseButton={false}
				escapeKeydownBehavior={moving ? 'ignore' : 'close'}
				interactOutsideBehavior={moving ? 'ignore' : 'close'}
			>
				<form class="grid gap-4" onsubmit={submitMove}>
					<Dialog.Header>
						<Dialog.Title>{$_('moderation.move_title')}</Dialog.Title>
						<Dialog.Description>
							{$_('moderation.move_desc', { values: { title } })}
						</Dialog.Description>
					</Dialog.Header>

					{#if pending}
						<!-- an unfinished move: only its own target, from its own source -->
						<p class="text-sm">
							{$_('moderation.move_pending_to', { values: { category: catName(pending.to) } })}
						</p>
					{:else if targets.length === 0}
						<p class="text-sm text-muted-foreground">{$_('moderation.move_no_targets')}</p>
					{:else}
						<label class="grid gap-1.5 text-sm font-medium">
							{$_('moderation.move_to')}
							<select
								bind:value={moveTo}
								required
								class="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm font-normal text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
							>
								<option value="" disabled>{$_('moderation.move_choose')}</option>
								{#each others as c (c.key)}
									{@const ok = canMoveTo(thread, c, session.access.canModerate)}
									<option value={c.key} disabled={!ok}>
										{ok
											? catName(c)
											: $_('moderation.move_type_not_allowed', { values: { name: catName(c) } })}
									</option>
								{/each}
							</select>
						</label>
						{#if widerChoice && chosen}
							<p
								role="status"
								class="rounded-lg border border-border bg-muted p-3 text-sm text-foreground"
								data-testid="mod-move-wider"
							>
								{$_('moderation.move_wider_warning', {
									values: { to: catName(chosen), from: catName({ key: thread.category, name: {} }) }
								})}
							</p>
						{/if}
					{/if}

					{#if moving && pending}
						<div class="grid gap-1.5">
							<div
								class="h-2 w-full overflow-hidden rounded-full bg-muted"
								role="progressbar"
								aria-label={$_('moderation.move_title')}
								aria-valuemin={0}
								aria-valuemax={100}
								aria-valuenow={pct}
							>
								<div
									class="h-full rounded-full bg-primary transition-all"
									style="width: {pct}%"
								></div>
							</div>
							<p class="text-xs text-muted-foreground tabular-nums">
								{pending.total > 0
									? $_('moderation.move_progress', {
											values: { done: pending.done, total: pending.total }
										})
									: $_('moderation.move_starting')}
							</p>
						</div>
					{:else if pending}
						<div
							role="alert"
							class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
						>
							<p>{$_('moderation.move_failed')}</p>
							<p class="mt-1 text-xs break-words opacity-80">
								{pending.error ? moveErrorText(pending.error) : $_('moderation.move_interrupted')}
							</p>
						</div>
					{/if}

					<Dialog.Footer>
						<Button
							variant="outline"
							type="button"
							disabled={moving}
							onclick={() => (moveOpen = false)}
						>
							{$_('common.cancel')}
						</Button>
						{#if pending || targets.length > 0}
							<Button type="submit" disabled={moving || (!pending && !moveTo)}>
								{pending
									? $_(wider ? 'moderation.move_resume_anyway' : 'moderation.move_resume')
									: $_('moderation.move_submit')}
							</Button>
						{/if}
					</Dialog.Footer>
				</form>
			</Dialog.Content>
		</Dialog.Root>
	{/if}
{/if}
