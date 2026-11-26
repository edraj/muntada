<!--
  Bulk moderation of a category's threads (round 3): the toolbar (BulkBar) a category page shows
  while its moderator selects rows. Select all (the rows loaded, up to 100), Clear, then the
  moderation menu's thread actions over the selected threads: Move to… (a category picker, as the
  menu's: only categories the person moderates, those refusing a selected thread's post type
  disabled, a warning when more people can read the target), Lock, Unlock, Pin, Unpin, and
  Delete… (confirmed with the count). Each thread goes through the single action (bulk.ts), in
  the list's order, with progress; one already as asked is skipped. The first failure stops the
  run: the bar says which thread failed and why, and which were done; the threads not tried stay
  selected. Moved and deleted threads leave the selection; locked or pinned ones stay selected, so
  another action can follow. Leaving the page stops the run after the thread in hand (a toast
  says how far it got); closing the tab asks first.
  Props: picker (the list's), category (the list's category), rows (() => the rows loaded, in
  order: Select all).
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import FolderInputIcon from '@lucide/svelte/icons/folder-input';
	import LockIcon from '@lucide/svelte/icons/lock';
	import LockOpenIcon from '@lucide/svelte/icons/lock-open';
	import PinIcon from '@lucide/svelte/icons/pin';
	import PinOffIcon from '@lucide/svelte/icons/pin-off';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { formatNumber, pickText } from '$lib/format';
	import {
		moveTargets,
		runInOrder,
		threadStep,
		type RunReport,
		type ThreadAction
	} from '$lib/forum/admin/bulk';
	import { morePublic } from '$lib/forum/admin/moves.svelte';
	import type { Picker } from '$lib/forum/admin/picker.svelte';
	import { holdUnload, releaseUnload } from '$lib/forum/admin/unloadGuard';
	import { i18n } from '$lib/i18n';
	import type { Category, Thread } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import BulkBar, { type BulkProgress, type BulkStopped } from './BulkBar.svelte';
	import { bulkErrorText, toastStopped } from './bulkErrors';

	interface Props {
		picker: Picker<Thread>;
		category: Category;
		rows: () => { key: string; item: Thread }[];
	}

	let { picker, category, rows }: Props = $props();

	let progress = $state<BulkProgress | null>(null);
	let report = $state<BulkStopped | null>(null);
	let notice = $state<string | null>(null);
	let deleteOpen = $state(false);
	let moveOpen = $state(false);
	let moveTo = $state('');

	/** False once the page is left: a run then stops after the thread in hand. */
	let alive = true;
	onDestroy(() => (alive = false));

	/** Translations for a run that may end after this toolbar is gone. */
	const tr = (key: string, values?: Record<string, string | number>) =>
		get(_)(key, values ? { values } : undefined);
	const num = (n: number) => formatNumber(n, i18n.locale);

	const count = $derived(picker.size);
	const none = $derived(count === 0 || picker.busy);
	const catName = (c: Pick<Category, 'key' | 'name'>) =>
		pickText((forum.category(c.key) ?? c).name, i18n.locale) || c.key;

	const targets = $derived(
		moveOpen
			? moveTargets(picker.items, category.key, forum.categories, session.access.canModerate)
			: []
	);
	const usable = $derived(targets.filter((x) => x.ok));
	const chosen = $derived(usable.find((x) => x.category.key === moveTo)?.category ?? null);
	const wider = $derived(!!chosen && morePublic(chosen.tier, category.tier));

	/** The selected threads in the list's order (those no longer on the page last). */
	function selection(): { key: string; item: Thread }[] {
		const at = new Map(rows().map((r, i) => [r.key, i]));
		const items = picker.items;
		return picker.keys
			.map((key, i) => ({ key, item: items[i] }))
			.sort(
				(a, b) =>
					(at.get(a.key) ?? Number.MAX_SAFE_INTEGER) - (at.get(b.key) ?? Number.MAX_SAFE_INTEGER)
			);
	}

	const VERB: Record<ThreadAction, string> = {
		lock: 'bulkmod.verb_lock',
		unlock: 'bulkmod.verb_unlock',
		pin: 'bulkmod.verb_pin',
		unpin: 'bulkmod.verb_unpin',
		move: 'bulkmod.verb_move',
		delete: 'bulkmod.verb_delete'
	};

	async function run(action: ThreadAction, to?: Category) {
		if (picker.busy || picker.size === 0) return;
		const items = selection();
		const verb = tr(VERB[action]);
		report = null;
		notice = null;
		picker.busy = true;
		progress = { verb, done: 0, total: items.length };
		holdUnload('bulk-threads');
		let r: RunReport<{ key: string; item: Thread }>;
		try {
			r = await runInOrder(items, (x) => threadStep(action, x.item, to), {
				onStep: (done, total) => (progress = { verb, done, total }),
				stop: () => !alive
			});
		} finally {
			releaseUnload('bulk-threads');
			picker.busy = false;
			progress = null;
		}
		finish(action, r, items.length);
	}

	function finish(
		action: ThreadAction,
		r: RunReport<{ key: string; item: Thread }>,
		total: number
	) {
		const finished = [...r.done, ...r.skipped];
		// moved and deleted threads have left the list; locked or pinned ones stay selected, read
		// as they are now (the list's copy may come later), so a next Lock skips them
		if (action === 'move' || action === 'delete') picker.drop(finished.map((x) => x.key));
		else picker.update(r.done.map((x) => [x.key, applied(action, x.item)] as const));
		if (!r.failed && !r.stopped) {
			const done = tr(`bulkmod.done_${action}`, { count: r.done.length, n: num(r.done.length) });
			const skipped = r.skipped.length
				? tr('bulkmod.skipped', { count: r.skipped.length, n: num(r.skipped.length) })
				: '';
			const text = skipped ? `${done} ${skipped}` : done;
			// in the bar, which a toast would cover; a toast when the bar is gone
			if (alive) notice = text;
			else toast.success(text);
			return;
		}
		const stopped: BulkStopped = {
			failed: r.failed
				? { name: r.failed.item.item.body.title, error: bulkErrorText(r.failed.error, tr) }
				: null,
			done: finished.map((x) => x.item.body.title),
			left: r.left.length + (r.failed ? 1 : 0),
			total
		};
		if (alive) {
			report = stopped;
			return;
		}
		// the page was left: the bar is gone, so a toast says how far the run got
		toastStopped(stopped, tr);
	}

	/** `t` as a Lock, Unlock, Pin or Unpin left it. */
	function applied(action: ThreadAction, t: Thread): Thread {
		const flag = action === 'lock' || action === 'unlock' ? 'locked' : 'pinned';
		return { ...t, body: { ...t.body, [flag]: action === 'lock' || action === 'pin' } };
	}

	function openMove() {
		moveTo = '';
		moveOpen = true;
	}

	function submitMove(e: SubmitEvent) {
		e.preventDefault();
		const to = chosen;
		if (!to) return;
		moveOpen = false;
		void run('move', to);
	}

	function confirmDelete() {
		deleteOpen = false;
		void run('delete');
	}

	const btn = 'h-11 md:h-8';
</script>

<BulkBar
	label={$_('bulkmod.toolbar_threads')}
	{count}
	busy={picker.busy}
	capped={picker.capped}
	{progress}
	{notice}
	{report}
	ondismiss={() => (report = null)}
	onclose={() => picker.stop()}
>
	{#snippet tools()}
		<Button
			variant="ghost"
			size="sm"
			class={btn}
			disabled={picker.busy}
			onclick={() => picker.pickAll(rows())}
			data-testid="bulk-select-all"
		>
			{$_('bulkmod.select_all')}
		</Button>
		{#if count > 0}
			<Button
				variant="ghost"
				size="sm"
				class={btn}
				disabled={picker.busy}
				onclick={() => picker.drop(picker.keys)}
			>
				{$_('bulkmod.clear')}
			</Button>
		{/if}
	{/snippet}
	{#snippet actions()}
		{@render act('move', 'bulkmod.move', FolderInputIcon, openMove)}
		{@render act('lock', 'moderation.lock', LockIcon, () => run('lock'))}
		{@render act('unlock', 'moderation.unlock', LockOpenIcon, () => run('unlock'))}
		{@render act('pin', 'moderation.pin', PinIcon, () => run('pin'))}
		{@render act('unpin', 'moderation.unpin', PinOffIcon, () => run('unpin'))}
		{@render act('delete', 'bulkmod.delete', Trash2Icon, () => (deleteOpen = true))}
	{/snippet}
</BulkBar>

<!-- One action: its icon, and its name (only to screen readers and as a tooltip in a narrow bar,
     as Halqa's list column or a phone). -->
{#snippet act(key: string, labelKey: string, Icon: typeof LockIcon, onclick: () => void)}
	<Button
		variant={key === 'delete' ? 'destructive' : 'outline'}
		size="sm"
		class={btn}
		disabled={none}
		{onclick}
		title={$_(labelKey)}
		data-testid="bulk-{key}"
	>
		<Icon class={key === 'move' ? 'rtl:-scale-x-100' : undefined} />
		<span class="@max-2xl:sr-only">{$_(labelKey)}</span>
	</Button>
{/snippet}

<Dialog.Root bind:open={deleteOpen}>
	<Dialog.Content showCloseButton={false}>
		<Dialog.Header>
			<Dialog.Title>
				{$_('bulkmod.delete_threads_title', { values: { count, n: num(count) } })}
			</Dialog.Title>
			<Dialog.Description>{$_('bulkmod.delete_threads_body')}</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => (deleteOpen = false)}>
				{$_('common.cancel')}
			</Button>
			<Button variant="destructive" disabled={none} onclick={confirmDelete}>
				{$_('bulkmod.delete_confirm', { values: { count, n: num(count) } })}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={moveOpen}>
	<Dialog.Content showCloseButton={false}>
		<form class="grid gap-4" onsubmit={submitMove}>
			<Dialog.Header>
				<Dialog.Title>
					{$_('bulkmod.move_title', { values: { count, n: num(count) } })}
				</Dialog.Title>
				<Dialog.Description>{$_('bulkmod.move_desc')}</Dialog.Description>
			</Dialog.Header>

			{#if usable.length === 0}
				<p class="text-sm text-muted-foreground">{$_('bulkmod.move_no_targets')}</p>
			{:else}
				<label class="grid gap-1.5 text-sm font-medium">
					{$_('moderation.move_to')}
					<select
						bind:value={moveTo}
						required
						class="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm font-normal text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
						data-testid="bulk-move-to"
					>
						<option value="" disabled>{$_('moderation.move_choose')}</option>
						{#each targets as x (x.category.key)}
							<option value={x.category.key} disabled={!x.ok}>
								{x.ok
									? catName(x.category)
									: $_('bulkmod.move_type_not_allowed', { values: { name: catName(x.category) } })}
							</option>
						{/each}
					</select>
				</label>
				{#if wider && chosen}
					<p
						role="status"
						class="rounded-lg border border-border bg-muted p-3 text-sm text-foreground"
						data-testid="bulk-move-wider"
					>
						{$_('moderation.move_wider_warning', {
							values: { to: catName(chosen), from: catName(category) }
						})}
					</p>
				{/if}
			{/if}

			<Dialog.Footer>
				<Button variant="outline" type="button" onclick={() => (moveOpen = false)}>
					{$_('common.cancel')}
				</Button>
				{#if usable.length > 0}
					<Button type="submit" disabled={!chosen || none}>{$_('moderation.move_submit')}</Button>
				{/if}
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
