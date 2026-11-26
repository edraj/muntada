<!--
  Step 2: forum name (en/ar), default language, theme preset (live swatches), optional logo.
  Props: wizard.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { _ } from 'svelte-i18n';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { THEME_PRESET_KEYS } from '$lib/model/defaults';
	import type { Locale, ThemeTokens } from '$lib/model/types';
	import type { Wizard } from '$lib/setup/wizard.svelte';
	import { i18n } from '$lib/i18n';
	import { FONTS, fontStack } from '$lib/theme/fonts';
	import { THEME_PRESETS } from '$lib/theme/presets';

	let { wizard }: { wizard: Wizard } = $props();

	const LOCALES: Locale[] = ['ar', 'en'];
	const MODES = ['light', 'dark'] as const;
	const SWATCH_TOKENS = [
		'background',
		'foreground',
		'primary',
		'accent',
		'muted',
		'border'
	] as const;

	/** The preset's own token values, scoped to the swatch (theme utilities read these vars). */
	function vars(t: ThemeTokens): string {
		return SWATCH_TOKENS.map((k) => `--${k}:${t[k]}`).join(';');
	}

	let fileInput = $state<HTMLInputElement | null>(null);
	let preview = $state<string | null>(null);

	$effect(() => {
		const f = wizard.basics.logo;
		if (!f) {
			preview = null;
			return;
		}
		const url = URL.createObjectURL(f);
		preview = url;
		return () => URL.revokeObjectURL(url);
	});

	function pick(e: Event & { currentTarget: HTMLInputElement }) {
		wizard.basics.logo = e.currentTarget.files?.[0] ?? null;
	}

	function clearLogo() {
		wizard.basics.logo = null;
		if (fileInput) fileInput.value = '';
	}

	onMount(() => {
		for (const k of THEME_PRESET_KEYS) {
			FONTS[THEME_PRESETS[k].font]?.load().catch(() => {
				// the swatch falls back to the page font
			});
		}
	});
</script>

<div class="flex flex-col gap-6">
	<div class="grid gap-4 sm:grid-cols-2">
		<div class="flex flex-col gap-2">
			<Label for="setup-name-en">{$_('setup.name_en')}</Label>
			<Input
				id="setup-name-en"
				bind:value={wizard.basics.name.en}
				lang="en"
				dir="ltr"
				maxlength={80}
				aria-describedby="setup-name-hint"
			/>
		</div>
		<div class="flex flex-col gap-2">
			<Label for="setup-name-ar">{$_('setup.name_ar')}</Label>
			<Input
				id="setup-name-ar"
				bind:value={wizard.basics.name.ar}
				lang="ar"
				dir="rtl"
				maxlength={80}
				aria-describedby="setup-name-hint"
			/>
		</div>
		<p id="setup-name-hint" class="text-xs text-muted-foreground sm:col-span-2">
			{$_('setup.name_hint')}
		</p>
	</div>

	<fieldset class="flex flex-col gap-2">
		<legend class="mb-2 text-sm font-medium">{$_('setup.default_locale')}</legend>
		<div class="flex flex-wrap gap-2">
			{#each LOCALES as l (l)}
				<label
					class="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-checked:text-accent-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
				>
					<input
						type="radio"
						name="setup-locale"
						value={l}
						bind:group={wizard.basics.locale}
						class="accent-primary"
					/>
					<span lang={l}>{$_(`common.locale_${l}`)}</span>
				</label>
			{/each}
		</div>
	</fieldset>

	<fieldset class="flex flex-col gap-2">
		<legend class="mb-2 text-sm font-medium">{$_('setup.preset')}</legend>
		<div class="grid gap-3 sm:grid-cols-2">
			{#each THEME_PRESET_KEYS as key (key)}
				{@const p = THEME_PRESETS[key]}
				<label
					class="flex cursor-pointer flex-col gap-2 rounded-xl border border-border p-3 has-checked:border-primary has-checked:ring-2 has-checked:ring-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
				>
					<span class="flex items-center gap-2 text-sm font-medium">
						<input
							type="radio"
							name="setup-preset"
							value={key}
							bind:group={wizard.basics.preset}
							class="accent-primary"
						/>
						{$_(`setup.preset_${key}`)}
					</span>
					<span class="flex overflow-hidden rounded-md border border-border" aria-hidden="true">
						{#each MODES as mode (mode)}
							<span
								class="flex flex-1 items-center gap-1.5 bg-background px-2 py-2 text-foreground"
								style="{vars(p[mode])};font-family:{fontStack(p.font, i18n.locale)}"
							>
								<span class="text-sm font-semibold">{$_('setup.preset_sample')}</span>
								<span class="h-3.5 w-6 bg-primary" style="border-radius:{p.radius / 2}rem"></span>
								<span class="size-3.5 rounded-full bg-accent"></span>
								<span class="size-3.5 rounded-full border border-border bg-muted"></span>
							</span>
						{/each}
					</span>
					<span class="flex justify-between text-xs text-muted-foreground">
						<span>{$_('setup.preset_light')}</span>
						<span>{$_('setup.preset_dark')}</span>
					</span>
				</label>
			{/each}
		</div>
	</fieldset>

	<div class="flex flex-col gap-2">
		<Label for="setup-logo">{$_('setup.logo')}</Label>
		<div class="flex flex-wrap items-center gap-3">
			{#if preview}
				<img
					src={preview}
					alt={$_('setup.logo_preview')}
					class="size-12 rounded-md border border-border object-contain"
				/>
			{/if}
			<input
				bind:this={fileInput}
				id="setup-logo"
				type="file"
				accept="image/png,image/jpeg,image/svg+xml,image/webp"
				onchange={pick}
				aria-describedby="setup-logo-hint"
				class="max-w-full text-sm text-muted-foreground file:me-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1.5 file:text-sm file:text-foreground"
			/>
			{#if wizard.basics.logo}
				<Button variant="ghost" size="sm" onclick={clearLogo}>
					<XIcon aria-hidden="true" />
					{$_('setup.logo_remove')}
				</Button>
			{/if}
		</div>
		<p id="setup-logo-hint" class="text-xs text-muted-foreground">{$_('setup.logo_hint')}</p>
	</div>
</div>
