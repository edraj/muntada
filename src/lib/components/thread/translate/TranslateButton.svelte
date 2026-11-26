<!--
  Translate, in a post's footer (PostFoot, so every layout's post has it, for visitors too): shown
  when the browser has its own translator (`Translator`), the post is written in the other of
  Montada's languages than the reader's UI (postLanguage: no network) and the browser can
  translate that pair (not "unavailable"). A press translates the post where it is (PostBody shows
  the translation, the model download's progress first when the browser must fetch one); pressed
  again (`aria-pressed`), the post shows as written. Nothing is sent anywhere by Montada. The
  note's Show original gives it the focus (`data-translate-button`: focusTranslateButton).
  Props: post (the opening post or a reply).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import LanguagesIcon from '@lucide/svelte/icons/languages';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import { Button } from '$lib/components/ui/button';
	import { i18n } from '$lib/i18n';
	import { renderMarkdown } from '$lib/markdown';
	import type { Reply, Thread } from '$lib/model/types';
	import { cn } from '$lib/utils';
	import { postLanguage } from './postLanguage';
	import { findTranslation, translationOf } from './translation.svelte';
	import { translatorPair } from './translator.svelte';

	let { post }: { post: Thread | Reply } = $props();

	const to = $derived(i18n.locale);
	const md = $derived(post.body.body);
	const from = $derived(postLanguage(md));
	const pair = $derived(from && from !== to ? translatorPair(from, to) : null);
	$effect(() => {
		pair?.check();
	});
	const offered = $derived(
		!!pair && pair.availability !== null && pair.availability !== 'unavailable'
	);
	const current = $derived(offered ? findTranslation(post.ref, md, to) : undefined);
	const shown = $derived(current?.shown ?? false);
	const working = $derived(current?.phase === 'working');

	function toggle(): void {
		if (!from || working) return;
		if (current?.shown) {
			current.showOriginal();
			return;
		}
		// straight from the click: the browser may need the gesture to fetch its model
		void translationOf(post.ref, md, from, to)?.show(renderMarkdown(md, post.ref));
	}
</script>

{#if offered}
	<Button
		variant="ghost"
		size="icon-sm"
		class={cn(
			'size-8 rounded-[7px] text-muted-foreground hover:text-foreground',
			shown && 'text-primary hover:text-primary'
		)}
		onclick={toggle}
		aria-pressed={shown}
		aria-disabled={working || undefined}
		aria-label={$_('translate.action')}
		title={$_(shown ? 'translate.show_original' : 'translate.action_hint')}
		data-testid="translate-post"
		data-translate-button
	>
		{#if working}
			<LoaderIcon class="motion-safe:animate-spin" />
		{:else}
			<LanguagesIcon />
		{/if}
	</Button>
{/if}
