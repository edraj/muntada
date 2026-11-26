<!--
  One color input per theme token (the shadcn tokens of one mode, light or dark).
  The swatch writes hex; the text box accepts any plain CSS color and ignores anything else,
  so a token can never carry more than a color into the theme CSS.
  Props: tokens ($bindable ThemeTokens), id (unique prefix).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Input } from '$lib/components/ui/input';
	import { isCssColor } from '$lib/forum/admin/settingsAdmin';
	import type { ThemeTokenName, ThemeTokens } from '$lib/model/types';
	import { TOKEN_NAMES } from '$lib/theme/css';

	interface Props {
		tokens: ThemeTokens;
		id: string;
	}

	let { tokens = $bindable(), id }: Props = $props();

	/** `<input type=color>` only takes #rrggbb. */
	function swatch(v: string | undefined): string {
		const s = (v ?? '').trim();
		if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
		const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
		if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
		return '#000000';
	}

	function set(name: ThemeTokenName, v: string): void {
		if (isCssColor(v)) tokens = { ...tokens, [name]: v.trim() };
	}

	const NEW_TOKENS: readonly ThemeTokenName[] = ['highlight', 'highlight-foreground', 'success'];
	const labelKey = (name: ThemeTokenName) =>
		`${NEW_TOKENS.includes(name) ? 'theme2' : 'customize'}.token_${name.replace(/-/g, '_')}`;
</script>

<div class="grid gap-x-4 gap-y-2 sm:grid-cols-2">
	{#each TOKEN_NAMES as name (name)}
		{@const label = $_(labelKey(name))}
		<div class="flex items-center gap-2">
			<input
				id="{id}-{name}"
				type="color"
				class="size-8 shrink-0 cursor-pointer rounded-md border border-input bg-background p-0.5"
				value={swatch(tokens[name])}
				oninput={(e) => set(name, e.currentTarget.value)}
			/>
			<label for="{id}-{name}" class="min-w-0 flex-1 truncate text-sm">{label}</label>
			<Input
				dir="ltr"
				class="h-7 w-28 shrink-0 font-mono text-xs"
				spellcheck={false}
				autocomplete="off"
				maxlength={64}
				aria-label={$_('customize.color_value', { values: { name: label } })}
				value={tokens[name]}
				aria-invalid={!isCssColor(tokens[name]) || undefined}
				onchange={(e) => {
					set(name, e.currentTarget.value);
					e.currentTarget.value = tokens[name];
				}}
			/>
		</div>
	{/each}
</div>
