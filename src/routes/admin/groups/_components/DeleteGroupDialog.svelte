<!--
  "Delete <group>?", on the group list and on the group's edit page. `ask(group)` opens the
  confirm, which says how many people lose the group's tags and role (its members); deleting
  runs the bookkeeping with its progress ("12 of 40") and lists the people it could not update
  (a toast too). Deleting toasts and calls ondeleted, once the dialog closes when some people
  failed (the group is gone either way).
  Props: busy ($bindable, true while deleting), ondeleted?(group), refocus?() (where the focus
  goes when the dialog closes after a delete: the button that opened it is gone with its row).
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
	import { localName } from '$lib/forum/admin/adminLists';
	import { deleteGroup } from '$lib/forum/admin/groups';
	import { i18n } from '$lib/i18n';
	import type { MemberGroup } from '$lib/model/types';

	interface Props {
		busy?: boolean;
		ondeleted?: (g: MemberGroup) => void;
		refocus?: () => HTMLElement | null;
	}

	let { busy = $bindable(false), ondeleted, refocus }: Props = $props();

	let target = $state<MemberGroup | null>(null);
	let open = $state(false);
	/** The run's progress once confirmed (total 0 until it knows who to update). */
	let run = $state<{ done: number; total: number } | null>(null);
	/** Who the finished run could not update; the group itself is gone. */
	let failed = $state<string[] | null>(null);
	/** ondeleted was called for this target. */
	let reported = false;

	const count = $derived(target?.members.length ?? 0);
	const n = (v: number) => formatNumber(v, i18n.locale);

	export function ask(g: MemberGroup): void {
		target = g;
		run = null;
		failed = null;
		reported = false;
		open = true;
	}

	function report(g: MemberGroup): void {
		if (reported) return;
		reported = true;
		ondeleted?.(g);
	}

	async function confirmDelete(): Promise<void> {
		const g = target;
		if (!g) return;
		busy = true;
		run = { done: 0, total: 0 };
		try {
			const res = await deleteGroup(g.key, {
				onProgress: (done, total) => (run = { done, total })
			});
			if (res.failed.length) {
				// a toast, and the list of who was left out stays in the dialog
				failed = res.failed;
				const c = res.failed.length;
				toast.error($_('membertags.group_delete_failed', { values: { count: c, n: n(c) } }));
				return;
			}
			toast.success($_('membertags.group_deleted'));
			open = false;
			report(g);
		} catch (e) {
			run = null;
			notifyError(e);
		} finally {
			busy = false;
		}
	}

	/** Closing after a run that left some people out (Close, Escape, a click outside). */
	function closeFailed(): void {
		open = false;
		if (target) report(target);
	}

	function onOpenChange(next: boolean): void {
		if (!next && failed) closeFailed();
	}

	/** Closing after a delete: the focus goes to `refocus()`, not back to the removed trigger. */
	function onCloseAutoFocus(e: Event): void {
		const el = reported ? refocus?.() : null;
		if (!el) return;
		e.preventDefault();
		el.focus({ preventScroll: true });
	}
</script>

<Dialog.Root bind:open {onOpenChange}>
	<Dialog.Content
		showCloseButton={false}
		class="sm:max-w-md"
		escapeKeydownBehavior={busy ? 'ignore' : 'close'}
		interactOutsideBehavior={busy ? 'ignore' : 'close'}
		{onCloseAutoFocus}
		data-testid="delete-group-dialog"
	>
		<Dialog.Header>
			<Dialog.Title>
				{$_('membertags.group_delete_title', {
					values: { name: target ? localName(target.name, target.key, i18n.locale) : '' }
				})}
			</Dialog.Title>
			<Dialog.Description>
				{$_('membertags.group_delete_body', { values: { count, n: n(count) } })}
			</Dialog.Description>
		</Dialog.Header>

		{#if run && !failed}
			<RunProgress title={$_('membertags.group_updating')} done={run.done} total={run.total} />
		{/if}

		{#if failed}
			<FailedPeople
				message={$_('membertags.group_delete_failed', {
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
				<Button variant="destructive" disabled={busy} onclick={confirmDelete}>
					{$_('customize.delete')}
				</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
