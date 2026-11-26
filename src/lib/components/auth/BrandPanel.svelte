<!--
  The brand panel of the sign-in pages (/login, /register, /reset): the forum's logo, or its
  default mark (the first letter of its name), on a pane-colored plate; the title as a large
  display line; and the description in the reading font. Ink surface (the theme's primary) in
  light mode, a pane in dark mode. An optional background image covers the panel under a flat
  tint of that surface, as opaque as the text needs to keep 4.5:1 whatever the photo (decorative:
  nothing depends on it loading). The title is plain text, not a heading: the form's title is the
  page's h1. The panel fills its container; it is not a landmark (its user wraps it in one).
  Props: brand (from authBrand()), name (the forum name: the mark's letter and the logo's alt
  text), background? (image URL, e.g. forum.authBackground), compact? (false; the phone header:
  mark and title in a row, the description clamped to three lines), titleId? (the title's id,
  for the landmark's aria-labelledby).
  Usage: <BrandPanel brand={authBrand(settings, i18n.locale, forum.logo)} {name} />
-->
<script lang="ts">
	import type { AuthBrand } from '$lib/forum/authBrand';
	import { forum } from '$lib/state/forum.svelte';
	import { scheme } from '$lib/theme/css';
	import { cssColorRgb, cssUrl, scrimOpacity, type Rgb } from '$lib/theme/scrim';
	import { cn } from '$lib/utils';

	interface Props {
		brand: AuthBrand;
		name: string;
		background?: string | null;
		compact?: boolean;
		titleId?: string;
	}

	let { brand, name, background = null, compact = false, titleId }: Props = $props();

	// The tint's opacity, from the theme's colors for the panel's surface and text (the
	// description is muted in dark mode); opaque when a color cannot be read.
	const tint = $derived.by(() => {
		const theme = forum.settings?.theme;
		if (!background || !theme) return 1;
		const t = scheme.dark ? theme.dark : theme.light;
		const surface = cssColorRgb(scheme.dark ? t.card : t.primary);
		const texts = (
			scheme.dark ? [t['card-foreground'], t['muted-foreground']] : [t['primary-foreground']]
		).map(cssColorRgb);
		const known = texts.filter((c): c is Rgb => c !== null);
		return surface && known.length === texts.length ? scrimOpacity(surface, known) : 1;
	});

	const initial = $derived(Array.from(name.trim())[0] ?? '');
	// The logo names the forum, unless the title right next to it already does.
	const logoAlt = $derived(brand.title === name.trim() ? '' : name);
</script>

{#snippet mark(size: string)}
	{#if brand.logo}
		<span
			class={cn(
				'inline-flex shrink-0 items-center rounded-[10px] bg-card dark:bg-background',
				compact ? 'p-1.5' : 'p-3'
			)}
		>
			<img src={brand.logo} alt={logoAlt} class={cn('w-auto object-contain', size)} />
		</span>
	{:else}
		<span
			class={cn(
				'grid shrink-0 place-items-center rounded-[10px] bg-card font-semibold text-foreground dark:bg-background',
				size
			)}
			aria-hidden="true">{initial}</span
		>
	{/if}
{/snippet}

<div
	class={cn(
		'@container relative isolate flex h-full flex-col bg-primary text-primary-foreground dark:bg-card dark:text-card-foreground',
		background && 'bg-cover bg-center'
	)}
	style:background-image={background ? cssUrl(background) : undefined}
>
	{#if background}
		<div class="absolute inset-0 -z-10 bg-primary dark:bg-card" style:opacity={tint}></div>
	{/if}
	{#if compact}
		<div class="flex flex-col gap-3 px-4 py-5">
			<div class="flex min-w-0 items-center gap-3">
				{@render mark(brand.logo ? 'max-h-8 max-w-28' : 'size-11 text-xl')}
				<p
					id={titleId}
					dir="auto"
					class="line-clamp-2 min-w-0 text-xl leading-snug font-semibold text-pretty"
				>
					{brand.title}
				</p>
			</div>
			{#if brand.description}
				<p
					dir="auto"
					class="line-clamp-3 font-read text-[15.5px] leading-[1.7] whitespace-pre-line dark:text-muted-foreground"
				>
					{brand.description}
				</p>
			{/if}
		</div>
	{:else}
		<div class="flex h-full flex-col gap-12 p-8 @md:p-12 @xl:p-16">
			<div class="flex">
				{@render mark(brand.logo ? 'max-h-12 max-w-48' : 'size-14 text-[26px]')}
			</div>
			<div class="mt-auto border-t border-primary-foreground/20 dark:border-border">
				<span class="-mt-px block h-1 w-12 bg-highlight dark:bg-primary" aria-hidden="true"></span>
				<p
					id={titleId}
					dir="auto"
					class="mt-7 text-[32px] leading-[1.2] font-semibold text-balance @md:mt-9 @md:text-[40px] @xl:text-[48px]"
				>
					{brand.title}
				</p>
				{#if brand.description}
					<p
						dir="auto"
						class="mt-5 max-w-[34rem] font-read text-[17.5px] leading-[1.8] whitespace-pre-line dark:text-muted-foreground"
					>
						{brand.description}
					</p>
				{/if}
			</div>
		</div>
	{/if}
</div>
