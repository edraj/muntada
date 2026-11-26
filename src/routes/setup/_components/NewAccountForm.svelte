<!--
  The forum-admin step's new account, for when the account that will run the forum does not
  exist yet: username, email and password, then the code dmart emails to that address (dmart
  sign-up always needs one, and dmart never takes a password from an administrator), then the
  account is created (wizard.createAccount) and handed to `oncreated`, which makes it the forum
  admin. The form empties once the account exists. Props: wizard, oncreated (the username).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import {
		authError,
		looksLikeEmail,
		requestRegisterCode,
		type AuthErrorView
	} from '$lib/forum/auth';
	import type { Wizard } from '$lib/setup/wizard.svelte';
	import CodeField from '../../(auth)/login/_components/CodeField.svelte';
	import FormError from '../../(auth)/login/_components/FormError.svelte';
	import PasswordField from '../../(auth)/login/_components/PasswordField.svelte';
	import ResendCode from '../../(auth)/login/_components/ResendCode.svelte';
	import UsernameField, {
		type UsernameStatus
	} from '../../(auth)/register/_components/UsernameField.svelte';

	let { wizard, oncreated }: { wizard: Wizard; oncreated: (username: string) => Promise<void> } =
		$props();

	let stage = $state<'details' | 'code'>('details');
	let username = $state('');
	let usernameStatus = $state<UsernameStatus>('invalid');
	let email = $state('');
	let password = $state('');
	let code = $state('');
	let attempted = $state(false);
	let touched = $state({ email: false, password: false });
	let busy = $state(false);
	let error = $state<AuthErrorView | null>(null);

	const problems = $derived({
		email: looksLikeEmail(email) ? null : 'auth.email_invalid',
		password: password === '' ? 'auth.password_empty' : null
	});
	const show = (f: keyof typeof touched) => (attempted || touched[f]) && problems[f] !== null;
	const detailsOk = $derived(
		(usernameStatus === 'available' || usernameStatus === 'unknown') &&
			Object.values(problems).every((p) => p === null)
	);

	async function sendCode(e: SubmitEvent) {
		e.preventDefault();
		attempted = true;
		if (busy || !detailsOk) return;
		busy = true;
		error = null;
		try {
			await requestRegisterCode(email);
			code = '';
			stage = 'code';
		} catch (err) {
			error = authError(err);
		} finally {
			busy = false;
		}
	}

	async function create(e: SubmitEvent) {
		e.preventDefault();
		if (busy || !code) return;
		busy = true;
		error = null;
		try {
			await wizard.createAccount({ username, email, password, code });
		} catch (err) {
			// the wizard's own refusals are i18n keys; anything else is dmart's
			const msg = (err as Error)?.message ?? '';
			error = /^setup\.[a-z_]+$/.test(msg) ? { key: msg, detail: null } : authError(err);
			busy = false;
			return;
		}
		const u = username.trim();
		username = '';
		email = '';
		password = '';
		code = '';
		attempted = false;
		touched = { email: false, password: false };
		stage = 'details';
		try {
			await oncreated(u);
		} finally {
			busy = false;
		}
	}

	function editDetails() {
		error = null;
		stage = 'details';
	}
</script>

{#if stage === 'details'}
	<form class="flex max-w-sm flex-col gap-3" onsubmit={sendCode} novalidate>
		<UsernameField
			id="setup-new-username"
			bind:value={username}
			bind:status={usernameStatus}
			showErrors={attempted}
		/>

		<div class="flex flex-col gap-2">
			<Label for="setup-new-email">{$_('auth.email')}</Label>
			<Input
				id="setup-new-email"
				type="email"
				bind:value={email}
				autocomplete="off"
				dir="ltr"
				required
				aria-invalid={show('email') || undefined}
				aria-describedby="setup-new-email-hint"
				onblur={() => (touched.email = true)}
			/>
			<p id="setup-new-email-hint" class="text-xs text-muted-foreground">
				{#if show('email')}
					<span class="text-sm text-destructive">{$_('auth.email_invalid')}</span>
				{:else}
					{$_('setup.create_email_hint')}
				{/if}
			</p>
		</div>

		<div class="flex flex-col gap-2" onfocusout={() => (touched.password = true)}>
			<Label for="setup-new-password">{$_('auth.password')}</Label>
			<PasswordField
				id="setup-new-password"
				bind:value={password}
				autocomplete="new-password"
				invalid={show('password')}
				describedby="setup-new-password-hint"
			/>
			<p id="setup-new-password-hint" class="text-xs text-muted-foreground">
				{#if show('password')}
					<span class="text-sm text-destructive">{$_('auth.password_empty')}</span>
				{:else}
					{$_('auth.password_hint')}
				{/if}
			</p>
		</div>

		<FormError {error} />
		<Button
			type="submit"
			class="self-start"
			disabled={busy || usernameStatus === 'checking'}
			aria-busy={busy}
		>
			{busy ? $_('auth.sending') : $_('auth.send_code')}
		</Button>
	</form>
{:else}
	<form class="flex max-w-sm flex-col gap-3" onsubmit={create} novalidate>
		<p class="text-sm text-muted-foreground" dir="auto">
			{$_('auth.register_code_intro', { values: { email: email.trim(), username } })}
		</p>
		<div class="flex flex-col gap-2">
			<Label for="setup-new-code">{$_('auth.code')}</Label>
			<CodeField id="setup-new-code" bind:value={code} invalid={error?.key === 'auth.error_code'} />
		</div>
		<ResendCode onresend={() => requestRegisterCode(email)} onerror={(e) => (error = e)} />
		<FormError {error} />
		<div class="flex flex-wrap items-center gap-2">
			<Button type="submit" disabled={busy || !code} aria-busy={busy}>
				{busy ? $_('auth.creating') : $_('setup.create_submit')}
			</Button>
			<Button variant="link" disabled={busy} onclick={editDetails}>
				{$_('auth.edit_details')}
			</Button>
		</div>
	</form>
{/if}
