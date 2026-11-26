<!--
  Step 1: sign in as a dmart global admin (password, plus a code when dmart asks for one).
  The token stays in the wizard's memory. Props: wizard, onsignedin (advance to step 2).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import type { Wizard } from '$lib/setup/wizard.svelte';
	import CodeField from '../../(auth)/login/_components/CodeField.svelte';
	import FormError from '../../(auth)/login/_components/FormError.svelte';
	import PasswordField from '../../(auth)/login/_components/PasswordField.svelte';

	let { wizard, onsignedin }: { wizard: Wizard; onsignedin: () => void } = $props();

	let shortname = $state('');
	let password = $state('');
	let code = $state('');

	const ready = $derived(
		shortname.trim() !== '' && password !== '' && (!wizard.needsCode || code !== '')
	);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!ready || wizard.busy) return;
		await wizard.signIn(shortname, password, wizard.needsCode ? code : undefined);
		if (wizard.admin) {
			password = '';
			code = '';
			onsignedin();
		}
	}
</script>

<p class="text-sm text-muted-foreground">
	{$_(wizard.mode === 'admin' ? 'setup.signin_intro_admin' : 'setup.signin_intro')}
</p>

{#if wizard.admin}
	<p class="flex items-center gap-2 text-sm font-medium text-foreground">
		<ShieldCheckIcon class="size-4 text-primary" aria-hidden="true" />
		{$_('setup.signed_in_as', { values: { user: wizard.admin } })}
	</p>
{:else}
	<form class="flex max-w-sm flex-col gap-4" onsubmit={submit} novalidate>
		<div class="flex flex-col gap-2">
			<Label for="setup-admin">{$_('setup.admin_username')}</Label>
			<Input
				id="setup-admin"
				name="username"
				bind:value={shortname}
				placeholder="dmart"
				autocomplete="username"
				autocapitalize="none"
				spellcheck={false}
				dir="auto"
				disabled={wizard.needsCode}
				required
			/>
		</div>
		<div class="flex flex-col gap-2">
			<Label for="setup-password">{$_('setup.admin_password')}</Label>
			<PasswordField
				id="setup-password"
				bind:value={password}
				autocomplete="current-password"
				disabled={wizard.needsCode}
			/>
		</div>
		{#if wizard.needsCode}
			<div class="flex flex-col gap-2">
				<Label for="setup-code">{$_('setup.admin_code')}</Label>
				<CodeField id="setup-code" bind:value={code} />
				<p class="text-xs text-muted-foreground">{$_('setup.admin_code_hint')}</p>
			</div>
		{/if}
		<FormError error={wizard.error} />
		<Button
			type="submit"
			class="self-start"
			disabled={!ready || wizard.busy}
			aria-busy={wizard.busy}
		>
			{wizard.busy ? $_('auth.signing_in') : $_('setup.signin_submit')}
		</Button>
	</form>
{/if}
