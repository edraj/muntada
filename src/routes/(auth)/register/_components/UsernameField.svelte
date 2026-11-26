<!--
  The permanent username: validated against dmart's shortname rule as you type, then checked
  for availability (debounced). Props: value (bindable), status (bindable, read by the form:
  'invalid' | 'checking' | 'available' | 'taken' | 'unknown'), showErrors (show rule errors),
  id? (the input's id, `register-username` by default; also the setup wizard's new account).
-->
<script lang="ts" module>
	export type UsernameStatus = 'invalid' | 'checking' | 'available' | 'taken' | 'unknown';
</script>

<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { usernameAvailable, validateUsername } from '$lib/forum/auth';

	let {
		value = $bindable(''),
		status = $bindable<UsernameStatus>('invalid'),
		showErrors = false,
		id = 'register-username'
	}: { value?: string; status?: UsernameStatus; showErrors?: boolean; id?: string } = $props();

	const check = $derived(validateUsername(value));
	let seq = 0;

	$effect(() => {
		const u = value;
		const mine = ++seq;
		if (check !== 'ok') {
			status = 'invalid';
			return;
		}
		status = 'checking';
		const t = setTimeout(() => {
			usernameAvailable(u).then(
				(free) => {
					if (mine === seq) status = free ? 'available' : 'taken';
				},
				() => {
					if (mine === seq) status = 'unknown';
				}
			);
		}, 350);
		return () => clearTimeout(t);
	});

	const message = $derived.by((): { key: string; bad: boolean } | null => {
		if (check !== 'ok') {
			if (check === 'empty' && !showErrors) return null;
			return { key: `auth.username_${check}`, bad: true };
		}
		switch (status) {
			case 'checking':
				return { key: 'auth.username_checking', bad: false };
			case 'available':
				return { key: 'auth.username_available', bad: false };
			case 'taken':
				return { key: 'auth.username_taken', bad: true };
			case 'unknown':
				return { key: 'auth.username_check_failed', bad: false };
			default:
				return null;
		}
	});
</script>

<div class="flex flex-col gap-2">
	<Label for={id}>{$_('auth.username')}</Label>
	<Input
		{id}
		name="username"
		bind:value
		autocomplete="username"
		autocapitalize="none"
		spellcheck={false}
		maxlength={80}
		dir="auto"
		required
		aria-invalid={(message?.bad && (showErrors || check !== 'empty')) || undefined}
		aria-describedby="{id}-hint {id}-status"
	/>
	<p id="{id}-status" class="min-h-5 text-sm" aria-live="polite">
		{#if message}
			<span class={message.bad ? 'text-destructive' : 'text-muted-foreground'}>
				{$_(message.key)}
			</span>
		{/if}
	</p>
	<p id="{id}-hint" class="text-xs text-muted-foreground">
		{$_('auth.username_hint')}
	</p>
</div>
