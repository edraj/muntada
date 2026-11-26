<!--
  A member tag's form on a page of its own: /admin/tags/new (`original` null, a fresh `t…` key)
  and /admin/tags/<key>. A back link to the list page it was opened from (`from`), the title
  (with Delete for an existing custom tag; built-ins have none), and the form. Saving creates
  or edits the tag as stored now (ruling R14): an edit whose tag another tab deleted is refused
  and says so here, with a way back to the list (whose tags are read again, so it no longer
  shows the deleted one). Saving goes back to the list, on the page that shows the tag; Cancel
  goes back to where the admin came from. Leaving with unsaved edits, or while a delete updates
  people, asks first.
  Props: original (the tag as stored when the page opened, null when creating), from (the list
  page it was opened from).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import MemberTagForm from '$lib/components/admin/MemberTagForm.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { blankMemberTag, listPath, tagPage } from '$lib/forum/admin/adminLists';
	import { formExit } from '$lib/forum/admin/formExit.svelte';
	import { formText, leaveReason } from '$lib/forum/admin/formState';
	import { guardLeave } from '$lib/forum/admin/leaveGuard.svelte';
	import { saveMemberTag } from '$lib/forum/admin/memberTags';
	import { adminErrorKey } from '$lib/forum/admin/settingsAdmin';
	import { tagName } from '$lib/forum/badges/display';
	import { newKey } from '$lib/forum/badges/keys';
	import { i18n } from '$lib/i18n';
	import type { MemberTag } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import DeleteMemberTagDialog from './DeleteMemberTagDialog.svelte';

	interface Props {
		original: MemberTag | null;
		from: number;
	}

	let { original, from }: Props = $props();

	/** The page edits the tag as it was when the page opened; later reloads leave it be. */
	let draft = $state<MemberTag>(
		untrack(() =>
			original
				? (structuredClone($state.snapshot(original)) as MemberTag)
				: blankMemberTag(newKey('t'))
		)
	);
	/** The form as the page opened it: edits are what differ from it. */
	const baseline = untrack(() => formText(draft));
	let busy = $state(false);
	/** The save found the tag deleted elsewhere: nothing here can be saved any more. */
	let gone = $state(false);
	/** True while the delete dialog deletes. */
	let deleting = $state(false);
	let deleteDialog = $state<ReturnType<typeof DeleteMemberTagDialog> | null>(null);
	const exit = formExit('tags', () => from);

	const dirty = $derived(formText(draft) !== baseline);
	guardLeave(
		'member-tag-form',
		() => leaveReason({ dirty: dirty && !gone, moving: deleting, done: exit.done }),
		(r) => confirm($_(r === 'moving' ? 'membertags.leave_running' : 'customize.leave_unsaved'))
	);

	async function save(next: MemberTag): Promise<void> {
		busy = true;
		try {
			await saveMemberTag($state.snapshot(next) as MemberTag, {
				mode: original ? 'edit' : 'create'
			});
			await forum.load();
			toast.success($_(original ? 'membertags.saved' : 'membertags.created'));
			// back to the list, on the page that shows the tag, scrolled to it
			exit.finish(tagPage(forum.settings?.member_tags ?? [], next.key), next.key);
		} catch (e) {
			if (adminErrorKey(e) === 'membertags.err_tag_gone') {
				gone = true;
				// the tags this tab holds still list it: read them again, so the list doesn't (the
				// form keeps the tag it opened with)
				void forum.load().catch((err) => console.warn('montada: could not reload the forum', err));
			} else notifyError(e);
		} finally {
			busy = false;
		}
	}
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-6">
	<header class="flex flex-col gap-2">
		<a
			href={href(listPath('tags', from))}
			class="-ms-2 inline-flex min-h-9 items-center gap-2 self-start rounded-lg px-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
		>
			<ArrowLeftIcon class="size-4 rtl:-scale-x-100" aria-hidden="true" />
			{$_('membertags.back')}
		</a>
		<div class="flex flex-wrap items-center gap-3">
			<h1 class="min-w-0 flex-1 text-xl font-semibold">
				{original
					? $_('membertags.edit', { values: { name: tagName(original, i18n.locale) } })
					: $_('membertags.new')}
			</h1>
			{#if original && !original.builtin && !gone}
				{@const stored = original}
				<Button
					variant="ghost"
					class="text-destructive hover:text-destructive"
					disabled={busy || deleting}
					data-testid="tag-delete"
					onclick={() => deleteDialog?.ask(stored)}
				>
					<TrashIcon aria-hidden="true" />
					{$_('customize.delete')}
				</Button>
			{/if}
		</div>
	</header>

	{#if gone}
		<div
			class="flex flex-col gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
			role="alert"
			data-testid="tag-gone"
		>
			<p class="flex gap-2">
				<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
				{$_('membertags.err_tag_gone')}
			</p>
			<Button
				href={href(listPath('tags', from))}
				variant="outline"
				size="sm"
				class="ms-6 self-start"
			>
				{$_('membertags.back')}
			</Button>
		</div>
	{/if}

	<Card.Root>
		<Card.Content>
			<MemberTagForm
				bind:draft
				{original}
				{busy}
				locked={gone}
				onsubmit={save}
				oncancel={exit.cancel}
			/>
		</Card.Content>
	</Card.Root>
</div>

<DeleteMemberTagDialog bind:this={deleteDialog} bind:busy={deleting} ondeleted={exit.deleted} />
