<script lang="ts">
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import {
		authError,
		looksLikeEmail,
		requestResetCode,
		resetPassword,
		safeNext,
		type AuthErrorView
	} from '$lib/forum/auth';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import AuthCard from '../login/_components/AuthCard.svelte';
	import CodeField from '../login/_components/CodeField.svelte';
	import FormError from '../login/_components/FormError.svelte';
	import PasswordField from '../login/_components/PasswordField.svelte';
	import ResendCode from '../login/_components/ResendCode.svelte';

	const next = $derived(safeNext(page.url.searchParams.get('next')));
	const loginHref = $derived(
		next === '/' ? href('/login') : href(`/login?next=${encodeURIComponent(next)}`)
	);
	const available = $derived(forum.settings?.auth.password ?? true);

	let stage = $state<'email' | 'code' | 'done'>('email');
	let email = $state('');
	let code = $state('');
	let password = $state('');
	let confirm = $state('');
	let attempted = $state(false);
	let busy = $state(false);
	let error = $state<AuthErrorView | null>(null);

	const mismatch = $derived(confirm !== password);

	async function send(e: SubmitEvent) {
		e.preventDefault();
		if (busy || !looksLikeEmail(email)) return;
		busy = true;
		error = null;
		try {
			await requestResetCode(email);
			code = '';
			password = '';
			confirm = '';
			attempted = false;
			stage = 'code';
		} catch (err) {
			error = authError(err);
		} finally {
			busy = false;
		}
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		attempted = true;
		if (busy || !code || !password || mismatch) return;
		busy = true;
		error = null;
		try {
			await resetPassword({ email, code, password });
			stage = 'done';
		} catch (err) {
			error = authError(err);
		} finally {
			busy = false;
		}
	}

	function otherEmail() {
		error = null;
		stage = 'email';
	}
</script>

{#snippet backToLogin()}
	<a href={loginHref} class="font-medium text-primary underline-offset-4 hover:underline">
		{$_('auth.back_to_sign_in')}
	</a>
{/snippet}

{#if !available}
	<AuthCard title={$_('auth.reset_title')} intro={$_('auth.reset_unavailable')}>
		<Button href={loginHref} variant="outline">{$_('auth.back_to_sign_in')}</Button>
	</AuthCard>
{:else if stage === 'email'}
	<AuthCard title={$_('auth.reset_title')} intro={$_('auth.reset_intro')} footer={backToLogin}>
		<form class="flex flex-col gap-4" onsubmit={send} novalidate>
			<div class="flex flex-col gap-2">
				<Label for="reset-email">{$_('auth.email')}</Label>
				<Input
					id="reset-email"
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
	</AuthCard>
{:else if stage === 'code'}
	<AuthCard title={$_('auth.reset_title')} intro={$_('auth.reset_code_intro')} footer={backToLogin}>
		<form class="flex flex-col gap-4" onsubmit={save} novalidate>
			<p class="text-sm text-muted-foreground">
				{$_('auth.code_sent', { values: { email: email.trim() } })}
			</p>
			<div class="flex flex-col gap-2">
				<Label for="reset-code">{$_('auth.code')}</Label>
				<CodeField id="reset-code" bind:value={code} invalid={error?.key === 'auth.error_code'} />
			</div>
			<ResendCode onresend={() => requestResetCode(email)} onerror={(e) => (error = e)} />
			<div class="flex flex-col gap-2">
				<Label for="reset-password">{$_('auth.new_password')}</Label>
				<PasswordField
					id="reset-password"
					bind:value={password}
					autocomplete="new-password"
					invalid={attempted && !password}
					describedby="reset-password-hint"
				/>
				<p id="reset-password-hint" class="text-xs text-muted-foreground">
					{$_('auth.password_hint')}
				</p>
			</div>
			<div class="flex flex-col gap-2">
				<Label for="reset-confirm">{$_('auth.password_confirm')}</Label>
				<PasswordField
					id="reset-confirm"
					bind:value={confirm}
					autocomplete="new-password"
					invalid={attempted && mismatch}
					describedby="reset-confirm-error"
				/>
				<p id="reset-confirm-error" class="text-sm text-destructive">
					{attempted && mismatch ? $_('auth.password_mismatch') : ''}
				</p>
			</div>
			<FormError {error} />
			<Button type="submit" disabled={busy || !code} aria-busy={busy}>
				{busy ? $_('auth.saving') : $_('auth.reset_submit')}
			</Button>
			<Button variant="link" class="self-center" disabled={busy} onclick={otherEmail}>
				{$_('auth.use_other_email')}
			</Button>
		</form>
	</AuthCard>
{:else}
	<AuthCard title={$_('auth.reset_done_title')} intro={$_('auth.reset_done')}>
		<Button href={loginHref}>{$_('auth.sign_in')}</Button>
	</AuthCard>
{/if}
