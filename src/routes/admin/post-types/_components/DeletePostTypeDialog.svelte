<!--
  "Delete <name>?" for a post type, on the list and on its edit page. `ask(postType)` opens the
  confirm; deleting reloads the forum data, toasts, and calls ondeleted.
  Props: busy ($bindable, true while deleting), ondeleted?(postType).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { localName } from '$lib/forum/admin/adminLists';
	import { deletePostType } from '$lib/forum/admin/postTypesAdmin';
	import { i18n } from '$lib/i18n';
	import type { PostType } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';

	interface Props {
		busy?: boolean;
		ondeleted?: (p: PostType) => void;
	}

	let { busy = $bindable(false), ondeleted }: Props = $props();

	let target = $state<PostType | null>(null);
	let open = $state(false);

	export function ask(p: PostType): void {
		target = p;
		open = true;
	}

	async function confirmDelete(): Promise<void> {
		const p = target;
		if (!p) return;
		busy = true;
		try {
			await deletePostType(p.key);
			await forum.load();
			toast.success($_('customize.post_type_deleted'));
			open = false;
			ondeleted?.(p);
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
					values: { name: target ? localName(target.label, target.key, i18n.locale) : '' }
				})}
			</Dialog.Title>
			<Dialog.Description>{$_('customize.post_type_delete_body')}</Dialog.Description>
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
