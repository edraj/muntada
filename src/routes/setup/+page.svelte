<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import UserCogIcon from '@lucide/svelte/icons/user-cog';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { getConfig } from '$lib/config';
	import { i18n, setLocale } from '$lib/i18n';
	import { addAdminMessages } from '$lib/i18n/admin';
	import { href } from '$lib/nav';
	import { createWizard } from '$lib/setup/wizard.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import AdminStep from './_components/AdminStep.svelte';
	import BasicsStep from './_components/BasicsStep.svelte';
	import CategoriesStep from './_components/CategoriesStep.svelte';
	import ChecklistStep from './_components/ChecklistStep.svelte';
	import InstallStep from './_components/InstallStep.svelte';
	import SignInStep from './_components/SignInStep.svelte';
	import Stepper from './_components/Stepper.svelte';

	// the wizard's own message areas, kept out of the front office's bundle
	addAdminMessages();

	// Decided once: the wizard installs the forum, then reloads it (installed becomes true) and
	// leaves; it must not turn into the "already installed" notice halfway through.
	// On an installed forum, /setup offers to update it and make a forum admin (reviews C1, C-I4):
	// the same wizard in `admin` mode, global admin sign-in → update → forum admin step → sign out.
	const alreadyInstalled = forum.installed === true;
	const wizard = createWizard({
		locale: i18n.locale,
		mode: alreadyInstalled ? 'admin' : 'install',
		origin: page.url.origin
	});
	const config = getConfig();
	let makingAdmin = $state(false);

	const STEP_KEYS = [
		'setup.step_signin',
		'setup.step_basics',
		'setup.step_categories',
		'setup.step_install',
		'setup.step_checklist',
		'setup.step_admin'
	];
	const TITLE_KEYS = [
		'setup.signin_title',
		'setup.basics_title',
		'setup.categories_title',
		'setup.install_title',
		'setup.checklist_title',
		'setup.admin_title'
	];
	// On an installed forum step 4 updates it (review C1)
	const stepKey = (n: number) =>
		wizard.mode === 'admin' && n === 4 ? 'setup.step_update' : STEP_KEYS[n - 1];
	const titleKey = (n: number) =>
		wizard.mode === 'admin' && n === 4 ? 'setup.update_title' : TITLE_KEYS[n - 1];
	const labels = $derived(wizard.steps.map((n) => $_(stepKey(n))));
	/** The current step's place in this mode's steps (1-based). */
	const position = $derived(wizard.steps.indexOf(wizard.step) + 1);
	const other = $derived(i18n.locale === 'ar' ? 'en' : 'ar');

	let heading = $state<HTMLHeadingElement | null>(null);
	let finishing = $state(false);
	let lastStep = 1;

	// Move focus to the new step's heading so keyboard and screen-reader users follow along.
	$effect(() => {
		const s = wizard.step;
		if (s === lastStep) return;
		lastStep = s;
		void tick().then(() => heading?.focus());
	});

	async function finish() {
		finishing = true;
		try {
			await wizard.finish();
		} finally {
			await goto(href('/'), { replaceState: true });
		}
	}

	// Navigating away mid-wizard must not leave the global admin signed in.
	onDestroy(() => wizard.dispose());
</script>

<main id="main" class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:py-12">
	<div class="flex items-start justify-between gap-4">
		<div class="flex flex-col gap-1">
			<h1 class="text-2xl font-semibold text-foreground">{$_('setup.title')}</h1>
			<p class="text-sm text-muted-foreground">{$_('setup.intro')}</p>
		</div>
		<Button
			variant="ghost"
			size="sm"
			class="min-w-9 font-semibold"
			lang={other}
			aria-label={other === 'en' ? $_('common.switch_to_en') : $_('common.switch_to_ar')}
			onclick={() => setLocale(other)}
		>
			{$_(`common.locale_short_${other}`)}
		</Button>
	</div>

	{#if alreadyInstalled && !makingAdmin}
		<EmptyState
			title={$_('setup.already_installed')}
			description={$_('setup.already_installed_hint')}
			icon={CircleCheckIcon}
		>
			<div class="flex flex-wrap justify-center gap-2">
				<Button href={href('/')}>{$_('setup.go_home')}</Button>
				<Button variant="outline" onclick={() => (makingAdmin = true)}>
					<UserCogIcon aria-hidden="true" />
					{$_('setup.make_admin')}
				</Button>
			</div>
		</EmptyState>
	{:else}
		{#if alreadyInstalled}
			<div class="flex flex-col gap-1">
				<h2 class="text-lg font-semibold">{$_('setup.make_admin_title')}</h2>
				<p class="text-sm text-muted-foreground">{$_('setup.make_admin_intro')}</p>
			</div>
		{/if}
		<Stepper step={position} {labels} />

		<Card.Root>
			<Card.Header>
				<p class="text-xs text-muted-foreground">
					{$_('setup.step_of', {
						values: { n: String(position), total: String(wizard.steps.length) }
					})}
				</p>
				<h2 bind:this={heading} tabindex="-1" class="text-lg font-semibold outline-none">
					{$_(titleKey(wizard.step))}
				</h2>
			</Card.Header>
			<Card.Content class="flex flex-col gap-4">
				{#if wizard.step === 1}
					<SignInStep {wizard} onsignedin={() => wizard.next()} />
				{:else if wizard.step === 2}
					<BasicsStep {wizard} />
				{:else if wizard.step === 3}
					<CategoriesStep {wizard} />
				{:else if wizard.step === 4}
					<InstallStep {wizard} />
				{:else if wizard.step === 5}
					<ChecklistStep
						{wizard}
						space={config.space}
						origin={page.url.origin}
						dmartUrl={config.dmartUrl}
					/>
				{:else}
					<AdminStep {wizard} />
				{/if}
			</Card.Content>
		</Card.Root>

		<div class="flex flex-wrap items-center justify-between gap-3">
			<div>
				{#if wizard.canBack}
					<Button variant="outline" onclick={() => wizard.back()}>{$_('setup.back')}</Button>
				{/if}
			</div>
			<div class="flex flex-wrap items-center justify-end gap-3">
				{#if wizard.step === 6}
					<p class="text-xs text-muted-foreground">
						{$_(alreadyInstalled ? 'setup.make_admin_finish_note' : 'setup.finish_note')}
					</p>
					<Button onclick={finish} disabled={finishing} aria-busy={finishing}>
						{finishing ? $_('setup.finishing') : $_('setup.finish')}
					</Button>
				{:else if wizard.step > 1 || wizard.admin}
					<Button onclick={() => wizard.next()} disabled={!wizard.canNext}>
						{$_('setup.next')}
					</Button>
				{/if}
			</div>
		</div>
	{/if}
</main>
