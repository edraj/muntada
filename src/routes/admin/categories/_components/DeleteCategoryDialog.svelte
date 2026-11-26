<!--
  "Delete <name>?" for a category, on the list and on its edit page. `ask(category)` first
  checks that no tier move of it is unfinished (its threads would sit elsewhere), then opens
  the confirm; deleting reloads the forum data, toasts, and calls ondeleted.
  Props: busy ($bindable, true while checking or deleting), ondeleted?(category).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { localName } from '$lib/forum/admin/adminLists';
	import { deleteCategory, findUnfinishedMove } from '$lib/forum/admin/categoriesAdmin';
	import { i18n } from '$lib/i18n';
	import type { Category } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';

	interface Props {
		busy?: boolean;
		ondeleted?: (c: Category) => void;
	}

	let { busy = $bindable(false), ondeleted }: Props = $props();

	let target = $state<Category | null>(null);
	let open = $state(false);

	/** A category whose tier move did not finish cannot be deleted (its threads sit elsewhere). */
	export async function ask(c: Category): Promise<void> {
		busy = true;
		try {
			if (await findUnfinishedMove(c)) {
				notifyError(new Error('customize.err_move_unfinished'));
				return;
			}
			target = c;
			open = true;
		} catch (e) {
			notifyError(e);
		} finally {
			busy = false;
		}
	}

	async function confirmDelete(): Promise<void> {
		const c = target;
		if (!c) return;
		busy = true;
		try {
			await deleteCategory(c, forum.categories);
			await forum.load();
			toast.success($_('customize.category_deleted'));
			open = false;
			ondeleted?.(c);
		} catch (e) {
			notifyError(e);
		} finally {
			busy = false;
		}
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content showCloseButton={false} class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>
				{$_('customize.delete_confirm_title', {
					values: { name: target ? localName(target.name, target.key, i18n.locale) : '' }
				})}
			</Dialog.Title>
			<Dialog.Description>{$_('customize.delete_confirm_body')}</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="ghost" disabled={busy} onclick={() => (open = false)}>
				{$_('customize.cancel')}
			</Button>
			<Button variant="destructive" disabled={busy} onclick={confirmDelete}>
				{$_('customize.delete')}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
