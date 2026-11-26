<!--
  "Send a new code", available RESEND_AFTER_S seconds after the last code (counting starts on mount).
  Props: onresend (sends the code; throws on failure), onerror? (null clears a previous error).
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';
	import { RESEND_AFTER_S, authError, type AuthErrorView } from '$lib/forum/auth';

	let {
		onresend,
		onerror
	}: { onresend: () => Promise<void>; onerror?: (e: AuthErrorView | null) => void } = $props();

	let left = $state(RESEND_AFTER_S);
	let sending = $state(false);
	let sent = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;

	function start() {
		clearInterval(timer);
		left = RESEND_AFTER_S;
		timer = setInterval(() => {
			left = Math.max(0, left - 1);
			if (left === 0) clearInterval(timer);
		}, 1000);
	}

	onMount(() => {
		start();
		return () => clearInterval(timer);
	});

	async function resend() {
		sending = true;
		sent = false;
		try {
			await onresend();
			sent = true;
			onerror?.(null);
			start();
		} catch (e) {
			onerror?.(authError(e));
		} finally {
			sending = false;
		}
	}
</script>

<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
	{#if left > 0}
		<span>{$_('auth.resend_in', { values: { seconds: String(left) } })}</span>
	{:else}
		<Button variant="link" class="h-auto px-0" disabled={sending} onclick={resend}>
			{$_('auth.resend_code')}
		</Button>
	{/if}
	<span aria-live="polite">{sent ? $_('auth.code_resent') : ''}</span>
</div>
