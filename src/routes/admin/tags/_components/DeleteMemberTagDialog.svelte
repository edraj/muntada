<!--
  "Delete <tag>?" for a custom member tag, on the list and on its edit page (built-ins have no
  Delete). `ask(tag)` opens the confirm, which says how many people lose the tag (from the
  shared count of /badges); deleting runs the bookkeeping with its progress ("12 of 40"), and
  lists the people it could not update. Deleting reloads the forum data, toasts, and calls
  ondeleted, once the dialog closes when some people failed.
  Props: busy ($bindable, true while deleting), ondeleted?(tag).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import FailedPeople from '$lib/components/admin/FailedPeople.svelte';
	import RunProgress from '$lib/components/admin/RunProgress.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { formatNumber } from '$lib/format';
	import { deleteMemberTag } from '$lib/forum/admin/memberTags';
	import { tagName } from '$lib/forum/badges/display';
	import { i18n } from '$lib/i18n';
	import type { MemberTag } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { tagHolders } from './tagHolders';

	interface Props {
		busy?: boolean;
		ondeleted?: (t: MemberTag) => void;
	}

	let { busy = $bindable(false), ondeleted }: Props = $props();

	let target = $state<MemberTag | null>(null);
	let open = $state(false);
	/** The run's progress once confirmed (total 0 while it reads who holds the tag). */
	let run = $state<{ done: number; total: number } | null>(null);
	/** Who the finished run could not update; the tag itself is gone. */
	let failed = $state<string[] | null>(null);
	/** ondeleted was called for this target. */
	let reported = false;

	/** The count the confirm showed: the run rewrites /badges, which must not change the text. */
	let confirmed = $state<number | null>(null);

	const holders = $derived(open ? tagHolders() : null);
	const count = $derived(confirmed ?? (target ? (holders?.data?.get(target.key) ?? 0) : 0));
	const counted = $derived(!!holders?.data || !!holders?.error);
	const n = (v: number) => formatNumber(v, i18n.locale);

	export function ask(t: MemberTag): void {
		if (t.builtin) return;
		target = t;
		run = null;
		failed = null;
		confirmed = null;
		reported = false;
		open = true;
	}

	async function confirmDelete(): Promise<void> {
		const t = target;
		if (!t) return;
		busy = true;
		run = { done: 0, total: 0 };
		if (holders?.data) confirmed = count;
		try {
			const res = await deleteMemberTag(t.key, {
				onProgress: (done, total) => (run = { done, total })
			});
			await forum.load().catch(() => {});
			if (res.failed.length) {
				// a toast, and the list of who was left out stays in the dialog
				failed = res.failed;
				const c = res.failed.length;
				toast.error($_('membertags.delete_failed', { values: { count: c, n: n(c) } }));
				return;
			}
			toast.success($_('membertags.deleted'));
			open = false;
			reported = true;
			ondeleted?.(t);
		} catch (e) {
			run = null;
			confirmed = null;
			notifyError(e);
		} finally {
			busy = false;
		}
	}

	/**
	 * Closing after a run that left some people out (Close, Escape, a click outside): the tag
	 * is deleted all the same.
	 */
	function closeFailed(): void {
		open = false;
		if (target && !reported) {
			reported = true;
			ondeleted?.(target);
		}
	}

	function onOpenChange(next: boolean): void {
		if (!next && failed) closeFailed();
	}
</script>

<Dialog.Root bind:open {onOpenChange}>
	<Dialog.Content
		showCloseButton={false}
		class="sm:max-w-md"
		escapeKeydownBehavior={busy ? 'ignore' : 'close'}
		interactOutsideBehavior={busy ? 'ignore' : 'close'}
		data-testid="delete-tag-dialog"
	>
		<Dialog.Header>
			<Dialog.Title>
				{$_('membertags.delete_title', {
					values: { name: target ? tagName(target, i18n.locale) : '' }
				})}
			</Dialog.Title>
			<Dialog.Description>
				{#if holders?.data}
					{$_('membertags.delete_body', { values: { count, n: n(count) } })}
				{:else if holders?.error}
					<!-- the count could not be read (no /badges yet): say what happens without it -->
					{$_('membertags.delete_body_unknown')}
				{:else}
					{$_('membertags.delete_counting')}
				{/if}
			</Dialog.Description>
		</Dialog.Header>

		{#if run && !failed}
			<RunProgress title={$_('membertags.deleting')} done={run.done} total={run.total} />
		{/if}

		{#if failed}
			<FailedPeople
				message={$_('membertags.delete_failed', {
					values: { count: failed.length, n: n(failed.length) }
				})}
				people={failed}
			/>
		{/if}

		<Dialog.Footer>
			{#if failed}
				<Button onclick={closeFailed}>{$_('common.close')}</Button>
			{:else}
				<Button variant="ghost" disabled={busy} onclick={() => (open = false)}>
					{$_('customize.cancel')}
				</Button>
				<Button variant="destructive" disabled={busy || !counted} onclick={confirmDelete}>
					{$_('customize.delete')}
				</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
