<!--
  The language switch (ع/EN) and the light/dark menu, as two icon-size buttons. Used by the rail
  and, for visitors on phones, by the list switcher. Props: stack? (false; true lays them out in a
  column, for the icon rail), side? ('top'; where the color-scheme menu opens).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CheckIcon from '@lucide/svelte/icons/check';
	import MonitorIcon from '@lucide/svelte/icons/monitor';
	import MoonIcon from '@lucide/svelte/icons/moon';
	import SunIcon from '@lucide/svelte/icons/sun';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { i18n, setLocale } from '$lib/i18n';
	import { scheme, setColorScheme, type ColorScheme } from '$lib/theme/css';
	import { cn } from '$lib/utils';

	interface Props {
		stack?: boolean;
		side?: 'top' | 'bottom' | 'left' | 'right';
	}

	let { stack = false, side = 'top' }: Props = $props();

	const other = $derived(i18n.locale === 'ar' ? 'en' : 'ar');
	const switchLabel = $derived(
		other === 'en' ? $_('common.switch_to_en') : $_('common.switch_to_ar')
	);
	const schemes: { value: ColorScheme; key: string; icon: typeof SunIcon }[] = [
		{ value: 'light', key: 'common.theme_light', icon: SunIcon },
		{ value: 'dark', key: 'common.theme_dark', icon: MoonIcon },
		{ value: 'system', key: 'common.theme_system', icon: MonitorIcon }
	];
	const button = 'rounded-lg text-muted-foreground hover:bg-card hover:text-foreground';
</script>

<div class={cn('flex items-center gap-1', stack && 'flex-col')}>
	<Button
		variant="ghost"
		size="icon-lg"
		class={cn(button, 'text-[15px] font-semibold')}
		lang={other}
		aria-label={switchLabel}
		title={switchLabel}
		onclick={() => setLocale(other)}
		data-testid="locale-toggle"
	>
		{#if other === 'en'}
			{$_('common.locale_short_en')}
		{:else}
			<!-- ع draws low: its bowl sits on the baseline and its tail hangs under it, so its ink
			     centre is about 0.2em below the line's centre. Lifted, it sits level with the bell and
			     the light/dark icon beside it, as "EN" does. -->
			<span class="-translate-y-[0.2em]">{$_('common.locale_short_ar')}</span>
		{/if}
	</Button>

	<DropdownMenu.Root dir={i18n.dir}>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button
					{...props}
					variant="ghost"
					size="icon-lg"
					class={button}
					aria-label={$_('common.theme_toggle')}
					title={$_('common.theme_toggle')}
				>
					{#if scheme.mode === 'system'}
						<MonitorIcon />
					{:else if scheme.dark}
						<MoonIcon />
					{:else}
						<SunIcon />
					{/if}
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="start" {side} class="w-40">
			{#each schemes as s (s.value)}
				<DropdownMenu.Item onSelect={() => setColorScheme(s.value)}>
					<s.icon />
					<span>{$_(s.key)}</span>
					{#if scheme.mode === s.value}
						<CheckIcon class="ms-auto" />
					{/if}
				</DropdownMenu.Item>
			{/each}
		</DropdownMenu.Content>
	</DropdownMenu.Root>
</div>
