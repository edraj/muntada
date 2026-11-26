<!--
  Email-code sign-in: email → code (dmart's login OTP). Props: ondone (called after session.signIn).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import {
		authError,
		loginWithCode,
		looksLikeEmail,
		requestLoginCode,
		type AuthErrorView
	} from '$lib/forum/auth';
	import CodeField from './CodeField.svelte';
	import FormError from './FormError.svelte';
	import ResendCode from './ResendCode.svelte';

	let { ondone }: { ondone: () => void } = $props();

	let stage = $state<'email' | 'code'>('email');
	let email = $state('');
	let code = $state('');
	let busy = $state(false);
	let error = $state<AuthErrorView | null>(null);

	async function send(e: SubmitEvent) {
		e.preventDefault();
		if (busy || !looksLikeEmail(email)) return;
		busy = true;
		error = null;
		try {
			await requestLoginCode(email);
			code = '';
			stage = 'code';
		} catch (err) {
			error = authError(err);
		} finally {
			busy = false;
		}
	}

	async function verify(e: SubmitEvent) {
		e.preventDefault();
		if (busy || !code) return;
		busy = true;
		error = null;
		try {
			await loginWithCode(email, code);
			ondone();
		} catch (err) {
			error = authError(err);
		} finally {
			busy = false;
		}
	}

	function otherEmail() {
		error = null;
		code = '';
		stage = 'email';
	}
</script>

{#if stage === 'email'}
	<form class="flex flex-col gap-4" onsubmit={send} novalidate>
		<div class="flex flex-col gap-2">
			<Label for="login-email">{$_('auth.email')}</Label>
			<Input
				id="login-email"
				type="email"
				name="email"
				bind:value={email}
				autocomplete="email"
				dir="ltr"
				required
			/>
		</div>
		<FormError {error} />
		<Button type="submit" disabled={busy || !looksLikeEmail(email)} aria-busy={busy}>
			{busy ? $_('auth.sending') : $_('auth.send_code')}
		</Button>
	</form>
{:else}
	<form class="flex flex-col gap-4" onsubmit={verify} novalidate>
		<p class="text-sm text-muted-foreground">
			{$_('auth.code_sent', { values: { email: email.trim() } })}
		</p>
		<div class="flex flex-col gap-2">
			<Label for="login-code">{$_('auth.code')}</Label>
			<CodeField id="login-code" bind:value={code} invalid={error?.key === 'auth.error_code'} />
		</div>
		<ResendCode onresend={() => requestLoginCode(email)} onerror={(e) => (error = e)} />
		<FormError {error} />
		<Button type="submit" disabled={busy || !code} aria-busy={busy}>
			{busy ? $_('auth.signing_in') : $_('auth.sign_in')}
		</Button>
		<Button variant="link" class="self-center" onclick={otherEmail}>
			{$_('auth.use_other_email')}
		</Button>
	</form>
{/if}
