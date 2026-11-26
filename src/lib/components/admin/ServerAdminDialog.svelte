<!--
  The server-admin prompt: a change only a csdmart global administrator may make (what a role
  allows, require-login off) runs through `run(ops)` with that administrator's session, opened
  here and signed out whenever the prompt closes. A session that already is a global admin's
  runs `run(selfOps)` with no prompt, unless `confirm` asks for one anyway (a delete): then the
  prompt shows without the sign-in fields. A failure shows here with Try again on the same
  session; a closed session (also as a RoleStepError's cause) goes back to the sign-in fields.
  Props: title, body, summary? (one line under the body), confirmLabel, run(ops),
  errorText?(e) (a failure's text, or text and detail; else the generic one), ondone?(),
  confirm?, selfBody? (the body when a global admin's own session runs it, as `body` speaks of
  signing in),
  destructive? (the confirm button in red: a delete), children? (snippet under the summary: a
  run's progress).
  Usage: <ServerAdminDialog bind:this={p} … run={(ops) => applyRole(key, ops)} /> then p.start().
-->
<script lang="ts">
	import { onDestroy, type Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { adminErrorText } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import {
		isGlobalAdmin,
		openElevatedSession,
		selfOps,
		type DmartOps,
		type ElevatedSession
	} from '$lib/dmart/client';
	import { RoleStepError } from '$lib/forum/admin/customRoles';
	import { createElevatedHolder } from '$lib/forum/admin/elevatedHolder';
	import { promptAfterError } from '$lib/forum/admin/settingsAdmin';
	import { cn } from '$lib/utils';

	type Props = {
		title: string;
		body: string;
		summary?: string;
		confirmLabel: string;
		run: (ops: DmartOps) => Promise<void>;
		errorText?: (e: unknown) => string | { text: string; detail?: string } | null | undefined;
		ondone?: () => void;
		confirm?: boolean;
		selfBody?: string;
		destructive?: boolean;
		children?: Snippet;
	};
	let {
		title,
		body,
		summary,
		confirmLabel,
		run,
		errorText,
		ondone,
		confirm = false,
		selfBody,
		destructive = false,
		children
	}: Props = $props();

	let open = $state(false);
	let busy = $state(false);
	/** `confirm`: a global admin's own session, asked to confirm with no sign-in fields. */
	let step = $state<'signin' | 'code' | 'retry' | 'confirm'>('signin');
	/** The change runs as the client's own session (a global admin's): nobody signs in here. */
	let self = $state(false);
	let message = $state<{ text: string; detail?: string; error: boolean } | null>(null);
	// The administrator's sign-in lives in these fields only while the prompt is open, and is
	// cleared as soon as the session exists. Nothing here is stored or logged.
	let adminUser = $state('');
	let adminPass = $state('');
	let adminOtp = $state('');

	const holder = createElevatedHolder();

	function clearFields(): void {
		adminUser = '';
		adminPass = '';
		adminOtp = '';
	}

	/** Closing the prompt always closes the session. */
	function closePrompt(): void {
		holder.drop();
		open = false;
		busy = false;
		self = false;
		step = 'signin';
		message = null;
		clearFields();
	}

	function failureText(e: unknown, key: string | null): { text: string; detail?: string } {
		if (key) return { text: $_(key) };
		const t = errorText?.(e);
		if (typeof t === 'string' && t) return { text: t };
		if (t && typeof t === 'object') return t;
		const { title: text, detail } = adminErrorText(e);
		return { text, detail };
	}

	/** Runs the change with `ops`; a failure decides what the prompt shows next. */
	async function runWith(use: DmartOps): Promise<void> {
		const mine = holder.epoch;
		busy = true;
		message = null;
		try {
			await run(use);
		} catch (e) {
			if (!holder.isCurrent(mine)) return;
			// a step of a role change failed: the error it wraps tells a closed session
			const next = promptAfterError(e instanceof RoleStepError ? e.cause : e, 'run');
			step = next.step;
			if (next.step === 'signin') {
				// the session expired: it is already signed out, so start over
				holder.release();
				clearFields();
			}
			message = { ...failureText(e, next.key), error: true };
			busy = false;
			return;
		}
		if (!holder.isCurrent(mine)) return;
		closePrompt();
		ondone?.();
	}

	async function apply(ev: SubmitEvent): Promise<void> {
		ev.preventDefault();
		if (busy) return;
		if (step === 'confirm') {
			holder.useOps(selfOps);
			await runWith(selfOps);
			return;
		}
		const mine = holder.epoch;
		busy = true;
		message = null;
		let opened: ElevatedSession;
		try {
			opened = await openElevatedSession({
				shortname: adminUser.trim(),
				password: adminPass,
				...(step === 'code' ? { otp: adminOtp } : {})
			});
		} catch (e) {
			if (!holder.isCurrent(mine)) return;
			const next = promptAfterError(e, 'signin');
			step = next.step;
			adminOtp = '';
			// a refused account or expired session starts over; a network failure keeps the password
			if (next.step === 'signin' && next.key) adminPass = '';
			message = {
				...failureText(e, next.key),
				// the emailed-code request is information, not a failure
				error: next.key !== 'customize.err_otp_needed'
			};
			busy = false;
			return;
		}
		// a prompt that closed meanwhile signs this session out instead of adopting it
		if (!holder.adopt(mine, opened)) return;
		clearFields();
		await runWith(opened.ops);
	}

	function tryAgain(): void {
		const ops = holder.ops;
		if (ops && !busy) void runWith(ops);
	}

	/** A global administrator's own session needs no prompt (unless `confirm` asks for one). */
	export async function start(): Promise<void> {
		holder.drop();
		clearFields();
		message = null;
		self = false;
		const mine = holder.epoch;
		if (await isGlobalAdmin()) {
			if (!holder.isCurrent(mine)) return;
			self = true;
			if (confirm) {
				step = 'confirm';
				busy = false;
				open = true;
				return;
			}
			holder.useOps(selfOps);
			try {
				await run(selfOps);
			} catch (e) {
				// show the failure in the prompt, with Try again on the same ops
				if (!holder.isCurrent(mine)) return;
				step = 'retry';
				message = { ...failureText(e, null), error: true };
				open = true;
				return;
			}
			if (holder.isCurrent(mine)) {
				holder.release();
				ondone?.();
			}
			return;
		}
		step = 'signin';
		busy = false;
		open = true;
	}

	onDestroy(closePrompt);
</script>

<!-- leaving the page while holding a session signs it out (the logout is sent with keepalive) -->
<svelte:window onpagehide={closePrompt} />

<Dialog.Root
	bind:open
	onOpenChange={(o) => {
		if (!o) closePrompt();
	}}
>
	<Dialog.Content showCloseButton={false} class="sm:max-w-md">
		<form class="flex flex-col gap-4" onsubmit={apply}>
			<Dialog.Header>
				<Dialog.Title>{title}</Dialog.Title>
				<Dialog.Description>
					{self && selfBody ? selfBody : body}
				</Dialog.Description>
			</Dialog.Header>
			{#if summary}
				<p class="text-xs text-muted-foreground" data-testid="server-admin-summary">{summary}</p>
			{/if}
			{@render children?.()}
			{#if message}
				<div
					role={message.error ? 'alert' : 'status'}
					class={cn(
						'rounded-lg border p-3 text-sm',
						message.error
							? 'border-destructive/40 bg-destructive/10 text-destructive'
							: 'border-primary/40 bg-primary/5'
					)}
				>
					<p>{message.text}</p>
					{#if message.detail}
						<p class="mt-1 text-xs text-muted-foreground">{message.detail}</p>
					{/if}
				</div>
			{/if}
			{#if step === 'signin' || step === 'code'}
				<div class="flex flex-col gap-1.5">
					<label for="server-admin-user" class="text-sm font-medium"
						>{$_('roles.prompt_username')}</label
					>
					<Input
						id="server-admin-user"
						name="montada-elevated-user"
						dir="ltr"
						autocomplete="off"
						spellcheck={false}
						required
						readonly={step === 'code'}
						bind:value={adminUser}
					/>
				</div>
				<div class="flex flex-col gap-1.5">
					<label for="server-admin-pass" class="text-sm font-medium"
						>{$_('roles.prompt_password')}</label
					>
					<!-- new-password: browsers must not offer to save the global admin's password here -->
					<Input
						id="server-admin-pass"
						name="montada-elevated-pass"
						type="password"
						dir="ltr"
						autocomplete="new-password"
						required
						readonly={step === 'code'}
						bind:value={adminPass}
					/>
				</div>
				{#if step === 'code'}
					<div class="flex flex-col gap-1.5">
						<label for="server-admin-otp" class="text-sm font-medium"
							>{$_('roles.prompt_code')}</label
						>
						<Input
							id="server-admin-otp"
							name="montada-elevated-otp"
							dir="ltr"
							inputmode="numeric"
							autocomplete="one-time-code"
							spellcheck={false}
							maxlength={12}
							required
							bind:value={adminOtp}
						/>
					</div>
				{/if}
			{/if}
			<Dialog.Footer>
				<Button type="button" variant="ghost" onclick={closePrompt}>{$_('roles.cancel')}</Button>
				{#if step === 'retry'}
					<Button type="button" disabled={busy} onclick={tryAgain}>{$_('roles.try_again')}</Button>
				{:else if step === 'confirm'}
					<Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={busy}>
						{confirmLabel}
					</Button>
				{:else}
					<Button
						type="submit"
						variant={destructive ? 'destructive' : 'default'}
						disabled={busy ||
							!adminUser.trim() ||
							!adminPass ||
							(step === 'code' && !adminOtp.trim())}
					>
						{confirmLabel}
					</Button>
				{/if}
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
