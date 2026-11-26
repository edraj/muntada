<!--
  The line under a post's text while it is translated or being translated (PostBody draws it):
  "Translated from Arabic by your browser · Show original"; before that the model download's
  progress ("Downloading the language model… 40%") while the browser fetches one, then
  "Translating…"; or that the browser couldn't translate the post. PostBody draws it inside the
  post's live region (there, empty, before any of it), so the progress and the outcome are read
  out where the reader pressed Translate. Show original hands the focus to the post's Translate
  button first (the note goes away with the button that held it), else to the post itself.
  Props: translation (the post's PostTranslation).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import LanguagesIcon from '@lucide/svelte/icons/languages';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { focusTranslateButton, type PostTranslation } from './translation.svelte';

	let { translation: tr }: { translation: PostTranslation } = $props();

	function showOriginal(e: MouseEvent & { currentTarget: HTMLButtonElement }): void {
		focusTranslateButton(e.currentTarget);
		tr.showOriginal();
	}

	const percent = $derived(
		tr.pair.progress === null ? null : formatNumber(Math.round(tr.pair.progress * 100), i18n.locale)
	);
</script>

<p
	class="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] text-muted-foreground"
	data-testid="translation-note"
>
	{#if tr.phase === 'working'}
		{#if tr.pair.downloading}
			{percent === null
				? $_('translate.downloading')
				: $_('translate.downloading_percent', { values: { percent } })}
		{:else}
			{$_('translate.translating')}
		{/if}
	{:else if tr.phase === 'failed'}
		{$_('translate.failed')}
	{:else if tr.shown}
		<LanguagesIcon class="size-3.5 shrink-0" aria-hidden="true" />
		<span>{$_(tr.from === 'ar' ? 'translate.from_ar' : 'translate.from_en')}</span>
		<span aria-hidden="true">·</span>
		<button
			type="button"
			class="rounded-sm font-medium underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
			onclick={showOriginal}
		>
			{$_('translate.show_original')}
		</button>
	{/if}
</p>
