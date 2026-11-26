<!--
  An inline form error: a translated message, dmart's own message as detail when there is one.
  Props: error ({key, detail} | null; nothing renders for null), children? (e.g. a recovery link).
  Shared by the login, register, reset and setup screens.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import AlertIcon from '@lucide/svelte/icons/circle-exclamation-point';
	import type { AuthErrorView } from '$lib/forum/auth';

	let { error, children }: { error: AuthErrorView | null; children?: Snippet } = $props();
</script>

{#if error}
	<div
		role="alert"
		class="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-start text-sm text-destructive"
	>
		<AlertIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
		<div class="flex min-w-0 flex-col gap-1">
			<p>{$_(error.key)}</p>
			{#if error.detail}
				<p class="text-xs break-words opacity-80" dir="auto">
					{$_('auth.error_detail', { values: { detail: error.detail } })}
				</p>
			{/if}
			{@render children?.()}
		</div>
	</div>
{/if}
