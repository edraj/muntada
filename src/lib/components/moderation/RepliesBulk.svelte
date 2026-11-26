<!--
  Bulk moderation of a thread's replies (round 3): the toolbar (BulkBar) the thread page shows
  after its moderator chose "Select replies" in the thread's moderation menu. Clear, and Delete
  selected (confirmed with the count): each reply goes through the menu's own Delete
  (hardDelete: its side replies go back to the thread first, its author is told, the log keeps
  it), the replies as the page shows them, last first, so a side reply goes before the reply it
  answers. The first failure stops the run: the bar says which reply failed and why, and which
  were done; the replies not tried stay selected. Leaving the page stops the run after the reply
  in hand (a toast says how far it got); closing the tab asks first.
  Props: thread.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { formatNumber } from '$lib/format';
	import { deleteOrder, replyStep, runInOrder, type RunReport } from '$lib/forum/admin/bulk';
	import { replyPicker as picker } from '$lib/forum/admin/picker.svelte';
	import { holdUnload, releaseUnload } from '$lib/forum/admin/unloadGuard';
	import { i18n } from '$lib/i18n';
	import type { Reply, Thread } from '$lib/model/types';
	import BulkBar, { type BulkProgress, type BulkStopped } from './BulkBar.svelte';
	import { bulkErrorText, toastStopped } from './bulkErrors';
	import { replyExcerpt, replyOrder } from './replyPicks';

	interface Props {
		thread: Thread;
	}

	let { thread }: Props = $props();

	let progress = $state<BulkProgress | null>(null);
	let report = $state<BulkStopped | null>(null);
	let notice = $state<string | null>(null);
	let deleteOpen = $state(false);

	let alive = true;
	onDestroy(() => (alive = false));

	const tr = (key: string, values?: Record<string, string | number>) =>
		get(_)(key, values ? { values } : undefined);
	const num = (n: number) => formatNumber(n, i18n.locale);
	const count = $derived(picker.size);
	const none = $derived(count === 0 || picker.busy);
	const nameOf = (r: Reply) =>
		tr('bulkmod.reply_by', { name: r.owner, text: replyExcerpt(r) || '…' });

	async function run() {
		if (none) return;
		const byKey = new Map(picker.keys.map((k, i) => [k, picker.items[i]]));
		const items = deleteOrder(replyOrder(), picker.keys).map((key) => ({
			key,
			item: byKey.get(key)!
		}));
		const verb = tr('bulkmod.verb_delete');
		report = null;
		notice = null;
		picker.busy = true;
		progress = { verb, done: 0, total: items.length };
		holdUnload('bulk-replies');
		let r: RunReport<{ key: string; item: Reply }>;
		try {
			r = await runInOrder(items, (x) => replyStep(x.item), {
				onStep: (done, total) => (progress = { verb, done, total }),
				stop: () => !alive
			});
		} finally {
			releaseUnload('bulk-replies');
			picker.busy = false;
			progress = null;
		}
		picker.drop(r.done.map((x) => x.key));
		if (!r.failed && !r.stopped) {
			const text = tr('bulkmod.done_delete_replies', {
				count: r.done.length,
				n: num(r.done.length)
			});
			// in the bar, which a toast would cover; a toast when the bar is gone
			if (alive) notice = text;
			else toast.success(text);
			return;
		}
		const stopped: BulkStopped = {
			failed: r.failed
				? { name: nameOf(r.failed.item.item), error: bulkErrorText(r.failed.error, tr) }
				: null,
			done: r.done.map((x) => nameOf(x.item)),
			left: r.left.length + (r.failed ? 1 : 0),
			total: items.length
		};
		if (alive) {
			report = stopped;
			return;
		}
		// the page was left: the bar is gone, so a toast says how far the run got
		toastStopped(stopped, tr);
	}

	function confirmDelete() {
		deleteOpen = false;
		void run();
	}
</script>

<BulkBar
	label={$_('bulkmod.toolbar_replies', { values: { title: thread.body.title } })}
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
		{#if count > 0}
			<Button
				variant="ghost"
				size="sm"
				class="h-11 md:h-8"
				disabled={picker.busy}
				onclick={() => picker.drop(picker.keys)}
			>
				{$_('bulkmod.clear')}
			</Button>
		{/if}
	{/snippet}
	{#snippet actions()}
		<Button
			variant="destructive"
			size="sm"
			class="h-11 md:h-8"
			disabled={none}
			onclick={() => (deleteOpen = true)}
		>
			<Trash2Icon />{$_('bulkmod.delete_selected')}
		</Button>
	{/snippet}
</BulkBar>

<Dialog.Root bind:open={deleteOpen}>
	<Dialog.Content showCloseButton={false}>
		<Dialog.Header>
			<Dialog.Title>
				{$_('bulkmod.delete_replies_title', { values: { count, n: num(count) } })}
			</Dialog.Title>
			<Dialog.Description>{$_('bulkmod.delete_replies_body')}</Dialog.Description>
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
