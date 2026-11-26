<!--
  One admin-defined text in both languages ({en, ar}); the front office falls back to the other
  language when one is empty.
  Props: value ($bindable I18nText), label (translated), id (unique prefix), multiline?,
  invalid?, maxlength?
  Usage: <I18nTextInput id="cat-name" label={$_('customize.field_name')} bind:value={draft.name} />
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Input } from '$lib/components/ui/input';
	import { Textarea } from '$lib/components/ui/textarea';
	import type { I18nText, Locale } from '$lib/model/types';

	interface Props {
		value: I18nText;
		label: string;
		id: string;
		multiline?: boolean;
		invalid?: boolean;
		maxlength?: number;
	}

	let {
		value = $bindable(),
		label,
		id,
		multiline = false,
		invalid = false,
		maxlength = multiline ? 500 : 120
	}: Props = $props();

	const LANGS: { key: Locale; dir: 'ltr' | 'rtl'; label: string }[] = [
		{ key: 'ar', dir: 'rtl', label: 'customize.lang_ar' },
		{ key: 'en', dir: 'ltr', label: 'customize.lang_en' }
	];

	function set(lang: Locale, text: string): void {
		value = { ...value, [lang]: text };
	}
</script>

<fieldset class="flex min-w-0 flex-col gap-2">
	<legend class="mb-2 text-sm font-medium">{label}</legend>
	<div class="grid gap-2 sm:grid-cols-2">
		{#each LANGS as lang (lang.key)}
			<div class="flex min-w-0 flex-col gap-1">
				<label for="{id}-{lang.key}" class="text-xs text-muted-foreground">{$_(lang.label)}</label>
				{#if multiline}
					<Textarea
						id="{id}-{lang.key}"
						lang={lang.key}
						dir={lang.dir}
						rows={2}
						{maxlength}
						aria-invalid={invalid || undefined}
						value={value?.[lang.key] ?? ''}
						oninput={(e) => set(lang.key, e.currentTarget.value)}
					/>
				{:else}
					<Input
						id="{id}-{lang.key}"
						lang={lang.key}
						dir={lang.dir}
						{maxlength}
						aria-invalid={invalid || undefined}
						value={value?.[lang.key] ?? ''}
						oninput={(e) => set(lang.key, e.currentTarget.value)}
					/>
				{/if}
			</div>
		{/each}
	</div>
</fieldset>
