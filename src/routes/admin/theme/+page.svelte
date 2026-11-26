<script lang="ts">
	import { tick } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CheckIcon from '@lucide/svelte/icons/check';
	import MoonIcon from '@lucide/svelte/icons/moon';
	import SunIcon from '@lucide/svelte/icons/sun';
	import LayoutPicker from '$lib/components/admin/LayoutPicker.svelte';
	import ThemePreview from '$lib/components/admin/ThemePreview.svelte';
	import TokenEditor from '$lib/components/admin/TokenEditor.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import * as Tabs from '$lib/components/ui/tabs';
	import { pickText } from '$lib/format';
	import { updateSettings, validateSettings } from '$lib/forum/admin/settingsAdmin';
	import { categoriesHomeWith, themeSaveChange } from '$lib/forum/admin/themeSave';
	import type { LayoutKey } from '$lib/layouts/keys';
	import { i18n } from '$lib/i18n';
	import { THEME_PRESET_KEYS } from '$lib/model/defaults';
	import type { FontKey, ForumTheme, ReadingFontKey } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { TOKEN_NAMES } from '$lib/theme/css';
	import { FONT_KEYS, FONTS, READING_FONT_KEYS, READING_FONTS } from '$lib/theme/fonts';
	import { THEME_PRESETS, themeFromPreset, type ThemePresetKey } from '$lib/theme/presets';
	import { cn } from '$lib/utils';

	let theme = $state<ForumTheme | null>(null);
	let stored = $state('');
	let mode = $state<'light' | 'dark'>('light');
	let busy = $state(false);
	let errors = $state<string[]>([]);
	let layout = $state<LayoutKey>('default');
	let tipTaken = $state(false);
	/** The tip's button and its Undo: taking or undoing it moves the focus to the other. */
	let tipButton = $state<HTMLElement | null>(null);
	let undoButton = $state<HTMLElement | null>(null);

	async function takeTip(taken: boolean): Promise<void> {
		tipTaken = taken;
		await tick();
		(taken ? undoButton : tipButton)?.focus();
	}

	$effect(() => {
		if (!theme && forum.settings) reset(forum.settings.theme, forum.settings.layout);
	});

	function reset(t: ForumTheme, l: LayoutKey): void {
		layout = l;
		tipTaken = false;
		theme = structuredClone($state.snapshot(t)) as ForumTheme;
		stored = JSON.stringify(theme);
		errors = [];
	}

	/** Categories as home goes with Classic only: switching back to Default drops it. */
	const categoriesHome = $derived(categoriesHomeWith(tipTaken, layout));
	const dirty = $derived(
		theme !== null &&
			(JSON.stringify(theme) !== stored || layout !== forum.settings?.layout || categoriesHome)
	);
	const showTip = $derived(
		layout === 'classic' && !tipTaken && forum.settings?.home.default_view !== 'categories'
	);
	const name = $derived(forum.settings ? pickText(forum.settings.name, i18n.locale) : '');

	/** The preset the edited theme still matches exactly, if any. */
	const matching = $derived.by((): ThemePresetKey | null => {
		if (!theme) return null;
		const t = theme;
		const same = (k: ThemePresetKey) => {
			const p = THEME_PRESETS[k];
			return (
				TOKEN_NAMES.every((n) => p.light[n] === t.light[n] && p.dark[n] === t.dark[n]) &&
				p.radius === t.radius &&
				p.font === t.font
			);
		};
		return THEME_PRESET_KEYS.find(same) ?? null;
	});

	function choose(k: ThemePresetKey): void {
		theme = themeFromPreset(k);
	}

	async function save(): Promise<void> {
		if (!theme) return;
		const next = $state.snapshot(theme) as ForumTheme;
		next.preset = matching ?? 'custom';
		busy = true;
		errors = [];
		try {
			const saved = await updateSettings((s) => {
				const out = themeSaveChange(s, next, layout, tipTaken);
				const errs = validateSettings(out);
				if (errs.length) {
					errors = errs;
					throw new Error(errs[0]);
				}
				return out;
			});
			reset(saved.theme, saved.layout);
			// the root layout re-applies the theme on reload; other sessions reload on the websocket event
			await forum.load();
			toast.success($_('customize.theme_saved'));
		} catch (e) {
			notifyError(e);
		} finally {
			busy = false;
		}
	}

	const RADIUS_MAX = 1.5;
</script>

<div class="flex flex-col gap-6">
	<header class="flex flex-wrap items-start gap-3">
		<div class="flex min-w-0 flex-1 flex-col gap-1">
			<h1 class="text-xl font-semibold">{$_('customize.theme_title')}</h1>
			<p class="text-sm text-muted-foreground">{$_('customize.theme_intro')}</p>
		</div>
		<div class="flex items-center gap-2">
			<Button
				variant="ghost"
				disabled={!dirty || busy}
				onclick={() => forum.settings && reset(forum.settings.theme, forum.settings.layout)}
			>
				{$_('customize.discard')}
			</Button>
			<Button disabled={!dirty || busy} onclick={save}>
				{busy ? $_('customize.saving') : $_('customize.save')}
			</Button>
		</div>
	</header>

	{#if !theme}
		<div class="grid gap-6 xl:grid-cols-2" aria-busy="true">
			<Skeleton class="h-96 w-full rounded-xl" />
			<Skeleton class="h-96 w-full rounded-xl" />
		</div>
	{:else}
		{#if errors.length}
			<div
				role="alert"
				class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
			>
				<ul class="list-inside list-disc space-y-1">
					{#each errors as err (err)}<li>{$_(err)}</li>{/each}
				</ul>
			</div>
		{/if}

		<div class="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
			<div class="flex min-w-0 flex-col gap-6">
				<section class="flex flex-col gap-3" aria-labelledby="theme-layout">
					<div class="flex flex-col gap-1">
						<h2 id="theme-layout" class="text-sm font-semibold">{$_('customize.layout_title')}</h2>
						<p class="text-xs text-muted-foreground">{$_('customize.layout_hint')}</p>
					</div>
					<LayoutPicker
						value={layout}
						saved={forum.settings?.layout ?? 'default'}
						onchange={(k) => (layout = k)}
					/>
					{#if showTip}
						<div
							class="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted p-3 text-sm"
						>
							<span class="min-w-0 flex-1">{$_('customize.layout_classic_tip')}</span>
							<Button
								variant="outline"
								size="sm"
								bind:ref={tipButton}
								onclick={() => void takeTip(true)}
							>
								{$_('customize.layout_classic_tip_action')}
							</Button>
						</div>
					{:else if categoriesHome}
						<div
							class="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted p-3 text-sm"
							data-testid="classic-tip-taken"
						>
							<span id="classic-tip-taken" class="min-w-0 flex-1" role="status"
								>{$_('customize.layout_classic_tip_taken')}</span
							>
							<Button
								variant="outline"
								size="sm"
								bind:ref={undoButton}
								aria-describedby="classic-tip-taken"
								onclick={() => void takeTip(false)}
							>
								{$_('customize.layout_classic_tip_undo')}
							</Button>
						</div>
					{/if}
				</section>

				<section class="flex flex-col gap-3" aria-labelledby="theme-presets">
					<div class="flex items-center gap-2">
						<h2 id="theme-presets" class="text-sm font-semibold">{$_('customize.presets')}</h2>
						{#if !matching}
							<span class="rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">
								{$_('customize.preset_custom')}
							</span>
						{/if}
					</div>
					<div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
						{#each THEME_PRESET_KEYS as key (key)}
							{@const p = THEME_PRESETS[key]}
							{@const t = p[mode]}
							<button
								type="button"
								aria-pressed={matching === key}
								class={cn(
									'group flex flex-col gap-2 rounded-xl border p-2 text-start transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
									matching === key
										? 'border-primary ring-1 ring-primary'
										: 'border-border hover:bg-muted'
								)}
								onclick={() => choose(key)}
							>
								<span
									class="flex h-16 flex-col justify-between overflow-hidden rounded-lg border p-2"
									style:background={t.background}
									style:border-color={t.border}
									style:border-radius="{p.radius}rem"
									aria-hidden="true"
								>
									<span class="flex items-center gap-1">
										<span class="size-3 rounded-full" style:background={t.primary}></span>
										<span class="h-1.5 w-10 rounded-full" style:background={t.foreground}></span>
									</span>
									<span class="flex gap-1">
										<span class="h-3 flex-1 rounded" style:background={t.muted}></span>
										<span class="h-3 w-6 rounded" style:background={t.accent}></span>
									</span>
								</span>
								<span class="flex items-center justify-between gap-1 px-0.5">
									<span class="min-w-0 truncate text-sm font-medium"
										>{$_(`customize.preset_${key}`)}</span
									>
									{#if matching === key}
										<CheckIcon class="size-4 text-primary" aria-hidden="true" />
									{/if}
								</span>
								<span class="px-0.5 text-xs text-muted-foreground">{FONTS[p.font].label}</span>
							</button>
						{/each}
					</div>
				</section>

				<section class="flex flex-col gap-3" aria-labelledby="theme-colors">
					<h2 id="theme-colors" class="text-sm font-semibold">{$_('customize.colors')}</h2>
					<Tabs.Root bind:value={mode}>
						<Tabs.List class="w-fit">
							<Tabs.Trigger value="light" class="gap-1.5 px-3">
								<SunIcon aria-hidden="true" />
								{$_('customize.mode_light')}
							</Tabs.Trigger>
							<Tabs.Trigger value="dark" class="gap-1.5 px-3">
								<MoonIcon aria-hidden="true" />
								{$_('customize.mode_dark')}
							</Tabs.Trigger>
						</Tabs.List>
						<Tabs.Content value="light" class="pt-2">
							<TokenEditor id="tok-light" bind:tokens={theme.light} />
						</Tabs.Content>
						<Tabs.Content value="dark" class="pt-2">
							<TokenEditor id="tok-dark" bind:tokens={theme.dark} />
						</Tabs.Content>
					</Tabs.Root>
				</section>

				<section class="grid gap-5 sm:grid-cols-2">
					<div class="flex flex-col gap-2">
						<div class="flex items-center justify-between gap-2">
							<label for="theme-radius" class="text-sm font-semibold"
								>{$_('customize.radius')}</label
							>
							<span class="font-mono text-xs text-muted-foreground" dir="ltr">
								{$_('customize.radius_value', { values: { value: theme.radius } })}
							</span>
						</div>
						<input
							id="theme-radius"
							type="range"
							min="0"
							max={RADIUS_MAX}
							step="0.125"
							class="w-full accent-primary"
							bind:value={theme.radius}
						/>
					</div>
					<div class="flex flex-col gap-2">
						<label for="theme-font" class="text-sm font-semibold">{$_('customize.font')}</label>
						<select
							id="theme-font"
							class="h-8 rounded-lg border border-input bg-background px-2 text-sm"
							value={theme.font}
							onchange={(e) => theme && (theme.font = e.currentTarget.value as FontKey)}
						>
							{#each FONT_KEYS as key (key)}
								<option value={key}>{FONTS[key].label}</option>
							{/each}
						</select>
					</div>
					<div class="flex flex-col gap-2">
						<label for="theme-reading-font" class="text-sm font-semibold"
							>{$_('theme2.reading_font')}</label
						>
						<select
							id="theme-reading-font"
							class="h-8 rounded-lg border border-input bg-background px-2 text-sm"
							value={theme.readingFont}
							onchange={(e) =>
								theme && (theme.readingFont = e.currentTarget.value as ReadingFontKey)}
						>
							{#each READING_FONT_KEYS as key (key)}
								<option value={key}>{READING_FONTS[key].label}</option>
							{/each}
						</select>
					</div>
				</section>
			</div>

			<section
				class="flex min-w-0 flex-col gap-2 xl:sticky xl:top-4"
				aria-labelledby="theme-preview-title"
			>
				<div class="flex items-baseline justify-between gap-2">
					<h2 id="theme-preview-title" class="text-sm font-semibold">{$_('customize.preview')}</h2>
					<span class="text-xs text-muted-foreground">{$_('customize.preview_hint')}</span>
				</div>
				<ThemePreview {theme} {mode} {layout} {name} logo={forum.logo} />
			</section>
		</div>
	{/if}
</div>
