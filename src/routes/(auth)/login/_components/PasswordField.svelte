<!--
  A password input with a show/hide toggle.
  Props: id, value (bindable), autocomplete, invalid?, describedby?, disabled?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import EyeIcon from '@lucide/svelte/icons/eye';
	import EyeOffIcon from '@lucide/svelte/icons/eye-off';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';

	let {
		id,
		value = $bindable(''),
		autocomplete,
		invalid = false,
		describedby,
		disabled = false
	}: {
		id: string;
		value?: string;
		autocomplete: 'current-password' | 'new-password';
		invalid?: boolean;
		describedby?: string;
		disabled?: boolean;
	} = $props();

	let shown = $state(false);
</script>

<div class="relative">
	<Input
		{id}
		type={shown ? 'text' : 'password'}
		bind:value
		{autocomplete}
		{disabled}
		required
		dir="ltr"
		aria-invalid={invalid || undefined}
		aria-describedby={describedby}
		class="pe-9"
	/>
	<Button
		variant="ghost"
		size="icon-sm"
		class="absolute end-0.5 top-1/2 -translate-y-1/2 text-muted-foreground"
		aria-label={shown ? $_('auth.hide_password') : $_('auth.show_password')}
		aria-pressed={shown}
		aria-controls={id}
		onclick={() => (shown = !shown)}
	>
		{#if shown}
			<EyeOffIcon aria-hidden="true" />
		{:else}
			<EyeIcon aria-hidden="true" />
		{/if}
	</Button>
</div>
