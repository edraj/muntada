<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import TicketIcon from '@lucide/svelte/icons/ticket';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { pickText } from '$lib/format';
	import {
		authError,
		looksLikeEmail,
		register,
		requestRegisterCode,
		safeNext,
		type AuthErrorView
	} from '$lib/forum/auth';
	import { checkInvite, type InviteCheck } from '$lib/forum/invites';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import AuthCard from '../login/_components/AuthCard.svelte';
	import CodeField from '../login/_components/CodeField.svelte';
	import FormError from '../login/_components/FormError.svelte';
	import PasswordField from '../login/_components/PasswordField.svelte';
	import ResendCode from '../login/_components/ResendCode.svelte';
	import UsernameField, { type UsernameStatus } from './_components/UsernameField.svelte';

	const next = $derived(safeNext(page.url.searchParams.get('next')));
	const loginHref = $derived(
		next === '/' ? href('/login') : href(`/login?next=${encodeURIComponent(next)}`)
	);
	const settings = $derived(forum.settings);
	/**
	 * Invite links (round 2): in `invite` mode, the code of `?invite=` is checked before the form
	 * shows (so nobody honest meets the server's lock), and sent with the sign-up. `open` ignores
	 * it; `closed` refuses everyone.
	 */
	const inviteMode = $derived(settings?.access.signup === 'invite');
	const inviteCode = $derived((page.url.searchParams.get('invite') ?? '').trim());
	const invite = $derived(inviteMode && inviteCode ? inviteCode : null);
	let inviteCheck = $state<InviteCheck | 'checking' | 'failed'>('checking');
	let recheck = $state(0);
	$effect(() => {
		void recheck;
		if (!invite) return;
		const code = invite;
		let gone = false;
		inviteCheck = 'checking';
		checkInvite(code).then(
			(r) => {
				if (!gone) inviteCheck = r;
			},
			(e) => {
				console.warn('montada: could not check the invite link', e);
				if (!gone) inviteCheck = 'failed';
			}
		);
		return () => {
			gone = true;
		};
	});
	const closedKey = $derived.by((): string | null => {
		if (!settings) return null;
		if (inviteMode && !invite) return 'auth.signup_invite';
		if (settings.access.signup === 'closed') return 'auth.signup_closed';
		if (!settings.auth.password) return 'auth.signup_unavailable';
		if (invite && inviteCheck === 'failed') return 'invites.check_failed';
		if (invite && inviteCheck !== 'valid') return `invites.${inviteCheck}`;
		return null;
	});
	const name = $derived(settings ? pickText(settings.name, i18n.locale) : '');
	/** The forum has rules (Admin › Settings › Pages): signing up asks for agreement to them. */
	const rules = $derived(settings?.pages.rules === true);

	let stage = $state<'details' | 'code'>('details');
	let username = $state('');
	let usernameStatus = $state<UsernameStatus>('invalid');
	let displayname = $state('');
	let email = $state('');
	let password = $state('');
	let confirm = $state('');
	let code = $state('');
	let agreed = $state(false);
	let attempted = $state(false);
	let touched = $state({ displayname: false, email: false, password: false, confirm: false });
	let busy = $state(false);
	let error = $state<AuthErrorView | null>(null);

	const problems = $derived({
		displayname: displayname.trim() === '' ? 'auth.displayname_empty' : null,
		email: looksLikeEmail(email) ? null : 'auth.email_invalid',
		password: password === '' ? 'auth.password_empty' : null,
		confirm: confirm !== password ? 'auth.password_mismatch' : null
	});
	const show = (f: keyof typeof touched) => (attempted || touched[f]) && problems[f] !== null;
	const disagrees = $derived(rules && !agreed);
	const detailsOk = $derived(
		(usernameStatus === 'available' || usernameStatus === 'unknown') &&
			Object.values(problems).every((p) => p === null) &&
			!disagrees
	);

	function done() {
		void goto(href(next), { replaceState: true });
	}

	onMount(() => {
		if (session.user) done();
	});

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
			if (invite) {
				// used up or revoked while the form was filled in: say so rather than meet the lock
				const now = await checkInvite(invite).catch(() => 'valid' as const);
				if (now !== 'valid') {
					inviteCheck = now;
					return;
				}
			}
			await register({
				username,
				email,
				displayname,
				password,
				code,
				locale: i18n.locale,
				invite
			});
			done();
		} catch (err) {
			error = authError(err);
		} finally {
			busy = false;
		}
	}

	function editDetails() {
		error = null;
		stage = 'details';
	}
</script>

{#if closedKey === 'invites.checking'}
	<AuthCard title={$_('auth.register_title')}>
		<p
			class="flex items-center gap-2 text-sm text-muted-foreground"
			role="status"
			data-testid="invite-checking"
		>
			<LoaderIcon class="size-4 shrink-0 animate-spin" aria-hidden="true" />
			{$_('invites.checking')}
		</p>
	</AuthCard>
{:else if closedKey}
	<AuthCard title={$_('auth.register_title')} intro={$_(closedKey)}>
		{#if closedKey === 'invites.check_failed'}
			<Button onclick={() => recheck++}>{$_('common.retry')}</Button>
		{/if}
		<Button href={loginHref} variant="outline">{$_('auth.back_to_sign_in')}</Button>
	</AuthCard>
{:else if stage === 'details'}
	{#snippet haveAccount()}
		<span>{$_('auth.have_account')}</span>
		<a href={loginHref} class="font-medium text-primary underline-offset-4 hover:underline">
			{$_('auth.sign_in')}
		</a>
	{/snippet}
	<AuthCard
		title={$_('auth.register_title')}
		intro={name ? $_('auth.register_intro', { values: { name } }) : undefined}
		footer={haveAccount}
	>
		<form class="flex flex-col gap-4" onsubmit={sendCode} novalidate>
			{#if invite}
				<p
					class="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm text-foreground"
					data-testid="invite-note"
				>
					<TicketIcon class="size-4 shrink-0 text-primary" aria-hidden="true" />
					{$_('invites.with_invite')}
				</p>
			{/if}
			<UsernameField bind:value={username} bind:status={usernameStatus} showErrors={attempted} />

			<div class="flex flex-col gap-2">
				<Label for="register-displayname">{$_('auth.displayname')}</Label>
				<Input
					id="register-displayname"
					name="name"
					bind:value={displayname}
					autocomplete="name"
					dir="auto"
					maxlength={80}
					required
					aria-invalid={show('displayname') || undefined}
					aria-describedby="register-displayname-hint"
					onblur={() => (touched.displayname = true)}
				/>
				<p id="register-displayname-hint" class="text-xs text-muted-foreground">
					{#if show('displayname')}
						<span class="text-sm text-destructive">{$_('auth.displayname_empty')}</span>
					{:else}
						{$_('auth.displayname_hint')}
					{/if}
				</p>
			</div>

			<div class="flex flex-col gap-2">
				<Label for="register-email">{$_('auth.email')}</Label>
				<Input
					id="register-email"
					type="email"
					name="email"
					bind:value={email}
					autocomplete="email"
					dir="ltr"
					required
					aria-invalid={show('email') || undefined}
					aria-describedby="register-email-error"
					onblur={() => (touched.email = true)}
				/>
				<p id="register-email-error" class="text-sm text-destructive">
					{show('email') ? $_('auth.email_invalid') : ''}
				</p>
			</div>

			<div class="flex flex-col gap-2">
				<Label for="register-password">{$_('auth.password')}</Label>
				<PasswordField
					id="register-password"
					bind:value={password}
					autocomplete="new-password"
					invalid={show('password')}
					describedby="register-password-hint"
				/>
				<p id="register-password-hint" class="text-xs text-muted-foreground">
					{#if show('password')}
						<span class="text-sm text-destructive">{$_('auth.password_empty')}</span>
					{:else}
						{$_('auth.password_hint')}
					{/if}
				</p>
			</div>

			<div class="flex flex-col gap-2" onfocusout={() => (touched.confirm = true)}>
				<Label for="register-confirm">{$_('auth.password_confirm')}</Label>
				<PasswordField
					id="register-confirm"
					bind:value={confirm}
					autocomplete="new-password"
					invalid={show('confirm')}
					describedby="register-confirm-error"
				/>
				<p id="register-confirm-error" class="text-sm text-destructive">
					{show('confirm') ? $_('auth.password_mismatch') : ''}
				</p>
			</div>

			{#if rules}
				<div class="flex flex-col gap-1">
					<div class="flex items-start gap-2.5">
						<Checkbox
							id="register-agree"
							bind:checked={agreed}
							class="mt-0.5"
							aria-invalid={(attempted && disagrees) || undefined}
							aria-describedby="register-agree-error"
						/>
						<div class="flex flex-col gap-1">
							<Label for="register-agree" class="leading-5">{$_('sitepages.agree')}</Label>
							<a
								href={href('/rules')}
								target="_blank"
								rel="noopener"
								class="inline-flex items-center gap-1 self-start text-sm font-medium text-primary underline-offset-4 hover:underline"
							>
								{$_('sitepages.read_rules')}
								<ExternalLinkIcon class="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
								<span class="sr-only">{$_('sitepages.new_tab')}</span>
							</a>
						</div>
					</div>
					<p id="register-agree-error" class="text-sm text-destructive">
						{attempted && disagrees ? $_('sitepages.agree_required') : ''}
					</p>
				</div>
			{/if}

			<FormError {error} />
			<Button type="submit" disabled={busy || usernameStatus === 'checking'} aria-busy={busy}>
				{busy ? $_('auth.sending') : $_('auth.continue')}
			</Button>
		</form>
	</AuthCard>
{:else}
	<AuthCard
		title={$_('auth.register_code_title')}
		intro={$_('auth.register_code_intro', { values: { email: email.trim(), username } })}
	>
		<form class="flex flex-col gap-4" onsubmit={create} novalidate>
			<div class="flex flex-col gap-2">
				<Label for="register-code">{$_('auth.code')}</Label>
				<CodeField
					id="register-code"
					bind:value={code}
					invalid={error?.key === 'auth.error_code'}
				/>
			</div>
			<ResendCode onresend={() => requestRegisterCode(email)} onerror={(e) => (error = e)} />
			<FormError {error}>
				{#if error?.key === 'auth.error_created_sign_in'}
					<a href={loginHref} class="font-medium underline underline-offset-4">
						{$_('auth.sign_in')}
					</a>
				{/if}
			</FormError>
			<Button type="submit" disabled={busy || !code} aria-busy={busy}>
				{busy ? $_('auth.creating') : $_('auth.register_submit')}
			</Button>
			<Button variant="link" class="self-center" disabled={busy} onclick={editDetails}>
				{$_('auth.edit_details')}
			</Button>
		</form>
	</AuthCard>
{/if}
