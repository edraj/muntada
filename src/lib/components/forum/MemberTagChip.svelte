<!--
  One member tag as a small chip (member tags spec, "Chip style"): its name on a tint of its
  colour, text and background at least 4.5:1 apart (chipColors), so it reads the same on any
  page. MemberTags shows a person's chips with it; the admin pages show it as the tag's preview.
  Props: tag, mode? ('light' | 'dark'; the current scheme by default, a preview passes one to
  show the other), locale? (the name's language; the UI language by default), class?.
-->
<script lang="ts">
	import { tagName } from '$lib/forum/badges/display';
	import { chipColors } from '$lib/forum/badges/rules';
	import { i18n } from '$lib/i18n';
	import type { Locale, MemberTag } from '$lib/model/types';
	import { scheme } from '$lib/theme/css';
	import { cn } from '$lib/utils';

	interface Props {
		tag: MemberTag;
		mode?: 'light' | 'dark';
		locale?: Locale;
		class?: string;
	}

	let { tag, mode, locale, class: className }: Props = $props();

	const colors = $derived(chipColors(tag.color, mode ?? (scheme.dark ? 'dark' : 'light')));
</script>

<span
	class={cn(
		'inline-flex h-5 max-w-48 min-w-0 items-center rounded-md px-1.5 text-xs leading-none font-medium whitespace-nowrap',
		className
	)}
	style:background-color={colors.background}
	style:color={colors.foreground}
	data-tag={tag.key}
	lang={locale}
>
	<!-- a line as tall as the chip: Arabic dots below the line must not be cut off -->
	<bdi class="truncate leading-5">{tagName(tag, locale ?? i18n.locale)}</bdi>
</span>
