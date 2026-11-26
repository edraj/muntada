<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import * as Tabs from '$lib/components/ui/tabs';
	import { pickText } from '$lib/format';
	import { safeNext } from '$lib/forum/auth';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import AuthCard from './_components/AuthCard.svelte';
	import CodeForm from './_components/CodeForm.svelte';
	import PasswordForm from './_components/PasswordForm.svelte';

	const next = $derived(safeNext(page.url.searchParams.get('next')));
	const methods = $derived(forum.settings?.auth ?? { password: true, otp: false });
	const canRegister = $derived(forum.settings?.access.signup === 'open' && methods.password);
	const name = $derived(forum.settings ? pickText(forum.settings.name, i18n.locale) : '');
	const registerHref = $derived(
		next === '/' ? href('/register') : href(`/register?next=${encodeURIComponent(next)}`)
	);

	let tab = $state('password');

	function done() {
		void goto(href(next), { replaceState: true });
	}

	onMount(() => {
		if (session.user) done();
	});
</script>

{#snippet registerLink()}
	<span>{$_('auth.no_account')}</span>
	<a href={registerHref} class="font-medium text-primary underline-offset-4 hover:underline">
		{$_('auth.create_account')}
	</a>
{/snippet}

<AuthCard
	title={$_('auth.login_title')}
	intro={name ? $_('auth.login_intro', { values: { name } }) : undefined}
	footer={canRegister ? registerLink : undefined}
>
	{#if methods.password && methods.otp}
		<Tabs.Root bind:value={tab}>
			<Tabs.List class="w-full">
				<Tabs.Trigger value="password">{$_('auth.tab_password')}</Tabs.Trigger>
				<Tabs.Trigger value="code">{$_('auth.tab_code')}</Tabs.Trigger>
			</Tabs.List>
			<Tabs.Content value="password" class="pt-2">
				<PasswordForm ondone={done} />
			</Tabs.Content>
			<Tabs.Content value="code" class="pt-2">
				<CodeForm ondone={done} />
			</Tabs.Content>
		</Tabs.Root>
	{:else if methods.password}
		<PasswordForm ondone={done} />
	{:else if methods.otp}
		<CodeForm ondone={done} />
	{:else}
		<p class="text-sm text-muted-foreground">{$_('auth.sign_in_disabled')}</p>
	{/if}
</AuthCard>
