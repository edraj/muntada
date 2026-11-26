<!--
  Listen, in a post's footer next to Translate (PostFoot, so every layout's post has it, for
  visitors too): shown when the browser has its own speech synthesis and a voice for the post's
  language (postLanguage: Arabic or English), or for the language of the post's translation
  while one shows (translate/); a network voice of the browser's only for a post visitors can
  read anyway (its thread's tier: speech.svelte.ts networkVoiceAllowed), so a members-only or
  staff post with no voice of the browser's own has no Listen. Voices arrive late: the button
  shows once the browser says it has them (`voiceschanged`). A press reads the post's text as
  the page shows it (speechText: no code blocks, formulas, diagrams, covered spoilers or picture
  files; alt text, quotes and link text read), in sentence-sized chunks; pressed again
  (`aria-pressed`, a Stop icon and title), it stops. One post at a time (another post's Listen stops this one). The reading
  stops when the post leaves the page, when what it shows changes (an edit, a translation shown
  or put away), and when the reader goes to another page (a jump within the thread doesn't).
  Montada sends nothing anywhere. Props: thread (the post's thread: its tier), post (the opening
  post or a reply).
-->
<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { _ } from 'svelte-i18n';
	import SquareIcon from '@lucide/svelte/icons/square';
	import Volume2Icon from '@lucide/svelte/icons/volume-2';
	import { Button } from '$lib/components/ui/button';
	import { i18n } from '$lib/i18n';
	import type { Reply, Thread } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import { postLanguage } from '../translate/postLanguage';
	import { findTranslation } from '../translate/translation.svelte';
	import { networkVoiceAllowed, postKey, reader, voices } from './speech.svelte';
	import { postBodyOf, speechChunks, spokenBlocks } from './speechText';

	let { thread, post }: { thread: Thread; post: Thread | Reply } = $props();

	const key = $derived(postKey(post.ref));
	const md = $derived(post.body.body);
	// the translation PostBody shows in the post's place, when one shows
	const translation = $derived(findTranslation(post.ref, md, i18n.locale));
	const translated = $derived(translation?.shown ?? false);
	const lang = $derived(translated && translation ? translation.to : postLanguage(md));
	$effect(() => {
		voices.watch();
	});
	// a network voice only for a post visitors read anyway (unknown settings: none)
	const network = $derived(
		networkVoiceAllowed(thread.tier, forum.settings?.access.require_login_to_read ?? true)
	);
	const voice = $derived(lang ? voices.voiceFor(lang, network) : null);
	const reading = $derived(reader.reading === key);
	// a reading in progress keeps its Stop, whatever happens to the voices
	const offered = $derived(!!voice || reading);

	/** What the post shows (its text, its translation or not): its reading stops when it changes. */
	const shows = $derived(`${translated ? `${lang}:` : ''}${md}`);
	let readShows: string | null = null;
	$effect(() => {
		if (reader.reading === key && readShows !== null && shows !== readShows) reader.stop();
	});
	// the post leaves the page (or the button is another post's now): its reading stops
	$effect(() => {
		const k = key;
		return () => {
			if (reader.reading === k) reader.stop();
		};
	});
	// another page (not a jump within this one) stops it
	afterNavigate(() => reader.leftPage(location.pathname));

	function toggle(e: MouseEvent & { currentTarget: EventTarget & Element }): void {
		if (reading) {
			reader.stop();
			return;
		}
		if (!voice) return;
		const body = postBodyOf(e.currentTarget);
		if (!body) return;
		readShows = shows;
		// straight from the click: the browser speaks only after a user gesture
		reader.read(key, speechChunks(spokenBlocks(body)), voice);
	}
</script>

{#if offered}
	<Button
		variant="ghost"
		size="icon-sm"
		class={cn(
			'size-8 rounded-[7px] text-muted-foreground hover:text-foreground',
			reading && 'text-primary hover:text-primary'
		)}
		onclick={toggle}
		aria-pressed={reading}
		aria-label={$_('listen.action')}
		title={$_(reading ? 'listen.stop' : 'listen.action_hint')}
		data-testid="listen-post"
		data-listening={reading || undefined}
	>
		{#if reading}
			<SquareIcon class="size-3.5 fill-current" />
		{:else}
			<Volume2Icon />
		{/if}
	</Button>
{/if}
