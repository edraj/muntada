<!--
  Password sign-in with a username or an email. Props: ondone (called after session.signIn).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { authError, loginWithPassword, type AuthErrorView } from '$lib/forum/auth';
	import { href } from '$lib/nav';
	import FormError from './FormError.svelte';
	import PasswordField from './PasswordField.svelte';

	let { ondone }: { ondone: () => void } = $props();

	let identifier = $state('');
	let password = $state('');
	let busy = $state(false);
	let error = $state<AuthErrorView | null>(null);

	const ready = $derived(identifier.trim() !== '' && password !== '');

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (busy || !ready) return;
		busy = true;
		error = null;
		try {
			await loginWithPassword(identifier, password);
			ondone();
		} catch (err) {
			error = authError(err);
		} finally {
			busy = false;
		}
	}
</script>

<form class="flex flex-col gap-4" onsubmit={submit} novalidate>
	<div class="flex flex-col gap-2">
		<Label for="login-identifier">{$_('auth.identifier')}</Label>
		<Input
			id="login-identifier"
			name="username"
			bind:value={identifier}
			autocomplete="username"
			autocapitalize="none"
			spellcheck={false}
			dir="auto"
			required
		/>
	</div>
	<div class="flex flex-col gap-2">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<Label for="login-password">{$_('auth.password')}</Label>
			<a href={href('/reset')} class="text-sm text-primary underline-offset-4 hover:underline">
				{$_('auth.forgot_password')}
			</a>
		</div>
		<PasswordField id="login-password" bind:value={password} autocomplete="current-password" />
	</div>
	<FormError {error} />
	<Button type="submit" disabled={busy || !ready} aria-busy={busy}>
		{busy ? $_('auth.signing_in') : $_('auth.sign_in')}
	</Button>
</form>
