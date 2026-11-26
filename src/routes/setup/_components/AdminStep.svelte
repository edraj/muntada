<!--
  Step 6 (optional): give a forum account the forum admin roles, while the wizard still holds
  the global admin session: an existing account by its username, or a new one created here
  (NewAccountForm). Also the second step of the "make a forum admin" flow on an installed
  forum. The account then gets its member tags at once (ruling R18), with the run's progress;
  an admin it could not update is toasted and listed (Re-apply fixes it later), and is a forum
  admin all the same. A new account that could not be made admin is left in the existing
  account's tab, ready to retry. Props: wizard.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import FailedPeople from '$lib/components/admin/FailedPeople.svelte';
	import RunProgress from '$lib/components/admin/RunProgress.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import * as Tabs from '$lib/components/ui/tabs';
	import { formatNumber } from '$lib/format';
	import { validateUsername, type AuthErrorView } from '$lib/forum/auth';
	import { i18n } from '$lib/i18n';
	import type { Wizard } from '$lib/setup/wizard.svelte';
	import FormError from '../../(auth)/login/_components/FormError.svelte';
	import NewAccountForm from './NewAccountForm.svelte';

	let { wizard }: { wizard: Wizard } = $props();

	let tab = $state<'existing' | 'new'>('existing');
	let user = $state('');
	let busy = $state(false);
	let done = $state<string[]>([]);
	let error = $state<AuthErrorView | null>(null);

	const n = (v: number) => formatNumber(v, i18n.locale);
	const behind = $derived(wizard.adminTags.failed);

	/** Makes `u` a forum admin; false, with `error` set, when it could not. */
	async function promote(u: string): Promise<boolean> {
		try {
			await wizard.makeAdmin(u);
		} catch (err) {
			const msg = (err as Error)?.message ?? '';
			// the wizard's own refusals are i18n keys; anything else is dmart's reason
			error = /^setup\.[a-z_]+$/.test(msg)
				? { key: msg, detail: null }
				: { key: 'setup.admin_failed', detail: msg || null };
			return false;
		}
		if (!done.includes(u)) done = [...done, u];
		// an admin all the same; their member tags wait for a Re-apply (listed below)
		if (wizard.adminTags.failed.includes(u))
			toast.error($_('membertags.wizard_admin_failed', { values: { count: 1, n: n(1) } }));
		return true;
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		const u = user.trim();
		if (busy || !u) return;
		error = null;
		if (validateUsername(u) !== 'ok') {
			error = { key: 'setup.admin_invalid', detail: null };
			return;
		}
		busy = true;
		try {
			if (await promote(u)) user = '';
		} finally {
			busy = false;
		}
	}

	/** The new account exists: make it admin, or leave it in the existing account's tab to retry. */
	async function created(u: string): Promise<void> {
		error = null;
		busy = true;
		try {
			if (await promote(u)) return;
			user = u;
			tab = 'existing';
			toast.error($_('setup.create_not_admin', { values: { user: u } }));
		} finally {
			busy = false;
		}
	}
</script>

<div class="flex flex-col gap-4">
	<p class="text-sm text-muted-foreground">{$_('setup.admin_intro')}</p>

	<Tabs.Root bind:value={tab}>
		<Tabs.List class="w-fit">
			<Tabs.Trigger value="existing" class="px-3" disabled={busy}>
				{$_('setup.admin_tab_existing')}
			</Tabs.Trigger>
			<Tabs.Trigger value="new" class="px-3" disabled={busy}>
				{$_('setup.admin_tab_new')}
			</Tabs.Trigger>
		</Tabs.List>
		<Tabs.Content value="existing" class="pt-3">
			<form class="flex max-w-sm flex-col gap-3" onsubmit={submit} novalidate>
				<div class="flex flex-col gap-2">
					<Label for="setup-forum-admin">{$_('setup.admin_user')}</Label>
					<Input
						id="setup-forum-admin"
						bind:value={user}
						autocomplete="off"
						autocapitalize="none"
						spellcheck={false}
						dir="auto"
						maxlength={64}
					/>
				</div>
				<FormError {error} />
				<Button type="submit" class="self-start" disabled={busy || !user.trim()} aria-busy={busy}>
					{busy ? $_('setup.admin_working') : $_('setup.admin_submit')}
				</Button>
			</form>
		</Tabs.Content>
		<Tabs.Content value="new" class="pt-3">
			<p class="mb-3 max-w-prose text-sm text-muted-foreground">{$_('setup.create_intro')}</p>
			<NewAccountForm {wizard} oncreated={created} />
		</Tabs.Content>
	</Tabs.Root>

	{#if wizard.adminTags.run}
		<RunProgress
			title={$_('membertags.wizard_admin_progress')}
			done={wizard.adminTags.run.done}
			total={wizard.adminTags.run.total}
		/>
	{:else if behind.length}
		<FailedPeople
			message={$_('membertags.wizard_admin_failed', {
				values: { count: behind.length, n: n(behind.length) }
			})}
			people={behind}
			testid="admin-tags-failed"
		/>
	{/if}

	<ul class="flex flex-col gap-1" aria-live="polite">
		{#each done as u (u)}
			<li class="flex items-center gap-2 text-sm text-foreground">
				<CircleCheckIcon class="size-4 text-primary" aria-hidden="true" />
				<span dir="auto">{$_('setup.admin_done', { values: { user: u } })}</span>
			</li>
		{/each}
	</ul>
</div>
