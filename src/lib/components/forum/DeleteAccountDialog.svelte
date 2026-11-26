<!--
  "Delete your account?" (round 2, feature 5): opened from the Your data card. It says plainly
  what happens (it can't be undone, posts stay under "Deleted member", the profile is cleared
  first, the username can never be used again) and asks for the username typed in. On opening it
  checks that the account is not the dmart server's own admin. Then it wipes the profile
  (deleteAccount.ts), deletes the account (`/user/delete`), ends the session here and goes home.
  When the delete fails after the wipe it says so, and "Try again" retries the delete only.
  Props: open ($bindable), user (the member's username), name (the stored "Deleted member").
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { deleteOwnAccount, isGlobalAdmin } from '$lib/dmart/client';
	import { wipeOwnProfile } from '$lib/forum/deleteAccount';
	import { removePresence } from '$lib/forum/presence';
	import { forgetPush } from '$lib/forum/push';
	import { forgetSearchAlerts } from '$lib/forum/searchAlerts';
	import { href } from '$lib/nav';
	import { presence } from '$lib/state/presence.svelte';
	import { session } from '$lib/state/session.svelte';

	let {
		open = $bindable(false),
		user,
		name
	}: { open?: boolean; user: string; name: string } = $props();

	type Phase = 'checking' | 'refused' | 'ready' | 'clearing' | 'deleting';
	let phase = $state<Phase>('checking');
	let typed = $state('');
	/** The profile is wiped: a retry only deletes. */
	let wiped = $state(false);
	let error = $state<{ key: string; detail: string } | null>(null);
	const busy = $derived(phase === 'clearing' || phase === 'deleting');
	const matches = $derived(typed.trim() === user);

	// Each opening starts over (a wipe already done stays done), and checks the account first.
	let checked = 0;
	$effect(() => {
		if (!open) return;
		const run = ++checked;
		typed = '';
		error = null;
		phase = 'checking';
		isGlobalAdmin().then((admin) => {
			if (run === checked) phase = admin ? 'refused' : 'ready';
		});
	});

	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (busy || phase !== 'ready' || !matches) return;
		error = null;
		try {
			if (!wiped) {
				phase = 'clearing';
				// presence writes stop first: the account can't write once it is gone
				presence.halt(user);
				await removePresence(user).catch((err) => console.warn('montada: presence', err));
				// no phone of a deleted account is sent to (best effort, like presence)
				await forgetPush(user).catch((err) => console.warn('montada: phone notifications', err));
				// nor alerted for a saved search (best effort too)
				await forgetSearchAlerts(user).catch((err) => console.warn('montada: search alerts', err));
				await wipeOwnProfile(user, name);
				wiped = true;
			}
			phase = 'deleting';
			await deleteOwnAccount();
		} catch (err) {
			phase = 'ready';
			error = {
				key: wiped ? 'yourdata.failed_delete' : 'yourdata.failed_wipe',
				detail: err instanceof Error ? err.message : ''
			};
			return;
		}
		session.forgetDeleted();
		open = false;
		toast.success($_('yourdata.deleted'));
		await goto(href('/'));
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content
		showCloseButton={false}
		escapeKeydownBehavior={busy ? 'ignore' : 'close'}
		interactOutsideBehavior={busy ? 'ignore' : 'close'}
		class="sm:max-w-lg"
	>
		<form class="grid gap-4" onsubmit={submit} novalidate data-testid="delete-account-dialog">
			<Dialog.Header>
				<Dialog.Title>{$_('yourdata.dialog_title')}</Dialog.Title>
				<Dialog.Description>
					{phase === 'refused' ? $_('yourdata.refused_server_admin') : $_('yourdata.dialog_desc')}
				</Dialog.Description>
			</Dialog.Header>

			{#if phase === 'checking'}
				<p class="text-sm text-muted-foreground" role="status">{$_('yourdata.checking')}</p>
			{:else if phase !== 'refused'}
				<ul class="m-0 flex list-disc flex-col gap-1.5 ps-5 text-sm">
					<li class="font-medium">{$_('yourdata.point_final')}</li>
					<li>{$_('yourdata.point_posts', { values: { name } })}</li>
					<li>{$_('yourdata.point_profile')}</li>
					<li>
						{$_('yourdata.point_name', { values: { user } })}
					</li>
				</ul>
				<p class="text-sm text-muted-foreground">{$_('yourdata.point_download')}</p>
				<div class="grid gap-1.5">
					<Label for="delete-account-confirm">
						{$_('yourdata.confirm_label', { values: { user } })}
					</Label>
					<Input
						id="delete-account-confirm"
						bind:value={typed}
						autocomplete="off"
						autocapitalize="off"
						spellcheck={false}
						dir="ltr"
						disabled={busy}
						data-testid="delete-account-confirm"
					/>
				</div>
				{#if busy}
					<p class="text-sm text-muted-foreground" role="status">
						{$_(phase === 'clearing' ? 'yourdata.clearing' : 'yourdata.deleting')}
					</p>
				{/if}
				{#if error}
					<div
						class="rounded-lg bg-destructive/10 p-2 text-sm break-words text-destructive"
						role="alert"
						data-testid="delete-account-error"
					>
						<p class="font-medium">{$_(error.key)}</p>
						{#if error.detail}<p dir="auto">{error.detail}</p>{/if}
					</div>
				{/if}
			{/if}

			<Dialog.Footer>
				<Button variant="outline" type="button" disabled={busy} onclick={() => (open = false)}>
					{$_('common.cancel')}
				</Button>
				{#if phase !== 'refused' && phase !== 'checking'}
					<Button
						type="submit"
						variant="destructive"
						disabled={busy || !matches}
						aria-busy={busy || undefined}
						data-testid="delete-account-submit"
					>
						{$_(error ? 'yourdata.retry' : 'yourdata.submit')}
					</Button>
				{/if}
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
