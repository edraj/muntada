<!--
  A group's form on a page of its own: /admin/groups/new (`original` null, a fresh `g…` key) and
  /admin/groups/<key>. A back link to the list page it was opened from (`from`), the title (with
  Delete for an existing group), and the form. Saving creates or edits the group as stored now
  (R14, as for tags: an edit whose group another tab deleted is refused and says so, with a way
  back to the list, which reads the groups again), then updates everyone the change concerns,
  with its progress ("12 of 40") above the buttons. Saved: back to the list, on the page that
  shows the group. Saved but some people not updated: a toast, and the list of them stays here
  with a way back. Cancel goes back to where the admin came from. Leaving with unsaved edits, or
  while a save or delete updates people, asks first.
  Props: original (the group as stored when the page opened, null when creating), from (the
  list page it was opened from).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import FailedPeople from '$lib/components/admin/FailedPeople.svelte';
	import GroupForm from '$lib/components/admin/GroupForm.svelte';
	import RunProgress from '$lib/components/admin/RunProgress.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { formatNumber } from '$lib/format';
	import {
		blankGroup,
		groupPage,
		inTagOrder,
		listPath,
		localName,
		sortGroups
	} from '$lib/forum/admin/adminLists';
	import { formExit } from '$lib/forum/admin/formExit.svelte';
	import { formText, leaveReason } from '$lib/forum/admin/formState';
	import { listGroups, saveGroup } from '$lib/forum/admin/groups';
	import { guardLeave } from '$lib/forum/admin/leaveGuard.svelte';
	import { inRoleOrder } from '$lib/forum/admin/userTags';
	import { adminErrorKey } from '$lib/forum/admin/settingsAdmin';
	import { newKey } from '$lib/forum/badges/keys';
	import { i18n } from '$lib/i18n';
	import { SUB } from '$lib/model/paths';
	import type { MemberGroup } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { invalidate } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import DeleteGroupDialog from './DeleteGroupDialog.svelte';

	interface Props {
		original: MemberGroup | null;
		from: number;
	}

	let { original, from }: Props = $props();

	/**
	 * The page edits the group as it was when the page opened; later reloads leave it be. Its
	 * tags and custom roles in settings order, so ticking a tag and unticking it again is no edit.
	 */
	let draft = $state<MemberGroup>(
		untrack(() => {
			const g = original
				? (structuredClone($state.snapshot(original)) as MemberGroup)
				: blankGroup(newKey('g'));
			return {
				...g,
				tags: inTagOrder(g.tags, forum.settings?.member_tags ?? []),
				custom_roles: inRoleOrder(g.custom_roles, forum.settings?.custom_roles ?? [])
			};
		})
	);
	/** The form as the page opened it: edits are what differ from it. */
	const baseline = untrack(() => formText(draft));
	let busy = $state(false);
	/** The save's progress once it updates people (total 0 until it knows who). */
	let run = $state<{ done: number; total: number } | null>(null);
	/** Saved, but these people were not updated: the form is done, the list stays here. */
	let failed = $state<string[] | null>(null);
	/** Where "Back to groups" goes after such a save: the page that shows the group. */
	let savedPage = $state(1);
	/** The save found the group deleted elsewhere: nothing here can be saved any more. */
	let gone = $state(false);
	/** True while the delete dialog deletes. */
	let deleting = $state(false);
	let deleteDialog = $state<ReturnType<typeof DeleteGroupDialog> | null>(null);
	const exit = formExit('groups', () => from);

	const dirty = $derived(formText(draft) !== baseline);
	guardLeave(
		'group-form',
		() =>
			leaveReason({
				dirty: dirty && !gone && !failed,
				moving: busy || deleting,
				done: exit.done
			}),
		(r) => confirm($_(r === 'moving' ? 'membertags.leave_running' : 'customize.leave_unsaved'))
	);

	const n = (v: number) => formatNumber(v, i18n.locale);

	/** The list page that will show the group: the list is sorted by name, so read it again. */
	async function pageOf(key: string): Promise<number> {
		try {
			return groupPage(sortGroups(await listGroups(), i18n.locale), key);
		} catch {
			return 1;
		}
	}

	async function save(next: MemberGroup): Promise<void> {
		busy = true;
		run = null;
		try {
			const res = await saveGroup($state.snapshot(next) as MemberGroup, original, {
				mode: original ? 'edit' : 'create',
				onProgress: (done, total) => (run = { done, total })
			});
			const page = await pageOf(next.key);
			if (res.failed.length) {
				// the spec's "toast plus a list on the page": the list stays above the buttons
				const c = res.failed.length;
				toast.error($_('membertags.group_save_failed', { values: { count: c, n: n(c) } }));
				savedPage = page;
				failed = res.failed;
				return;
			}
			toast.success($_(original ? 'membertags.group_saved' : 'membertags.group_created'));
			// back to the list, on the page that shows the group, scrolled to it
			exit.finish(page, next.key);
		} catch (e) {
			if (adminErrorKey(e) === 'membertags.err_group_gone') {
				gone = true;
				// the list this tab read still has it: read it again, so it no longer shows
				invalidate(SUB.groups);
			} else notifyError(e);
		} finally {
			busy = false;
			run = null;
		}
	}
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-6">
	<header class="flex flex-col gap-2">
		<a
			href={href(listPath('groups', from))}
			class="-ms-2 inline-flex min-h-9 items-center gap-2 self-start rounded-lg px-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
		>
			<ArrowLeftIcon class="size-4 rtl:-scale-x-100" aria-hidden="true" />
			{$_('membertags.group_back')}
		</a>
		<div class="flex flex-wrap items-center gap-3">
			<h1 class="min-w-0 flex-1 text-xl font-semibold">
				{original
					? $_('membertags.group_edit', {
							values: { name: localName(original.name, original.key, i18n.locale) }
						})
					: $_('membertags.groups_new')}
			</h1>
			{#if original && !gone}
				{@const stored = original}
				<Button
					variant="ghost"
					class="text-destructive hover:text-destructive"
					disabled={busy || deleting}
					data-testid="group-delete"
					onclick={() => deleteDialog?.ask(stored)}
				>
					<TrashIcon aria-hidden="true" />
					{$_('customize.delete')}
				</Button>
			{/if}
		</div>
	</header>

	{#snippet status()}
		{#if gone}
			<div
				class="flex flex-col gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
				role="alert"
				data-testid="group-gone"
			>
				<p class="flex gap-2">
					<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
					{$_('membertags.err_group_gone')}
				</p>
				<Button
					href={href(listPath('groups', from))}
					variant="outline"
					size="sm"
					class="ms-6 self-start"
				>
					{$_('membertags.group_back')}
				</Button>
			</div>
		{:else if failed}
			<FailedPeople
				message={$_('membertags.group_save_failed', {
					values: { count: failed.length, n: n(failed.length) }
				})}
				people={failed}
				testid="group-save-failed"
			>
				<Button href={href(listPath('groups', savedPage, draft.key))} variant="outline" size="sm">
					{$_('membertags.group_back')}
				</Button>
			</FailedPeople>
		{:else if run && run.total > 0}
			<RunProgress title={$_('membertags.group_updating')} done={run.done} total={run.total} />
		{/if}
	{/snippet}

	<Card.Root>
		<Card.Content>
			<GroupForm
				bind:draft
				{original}
				{busy}
				locked={gone || !!failed}
				{status}
				onsubmit={save}
				oncancel={exit.cancel}
			/>
		</Card.Content>
	</Card.Root>
</div>

<DeleteGroupDialog bind:this={deleteDialog} bind:busy={deleting} ondeleted={exit.deleted} />
