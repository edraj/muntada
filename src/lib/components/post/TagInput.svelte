<!--
  The tags field of the post forms: the tags as chips (each removable), then an input. Enter or a
  comma adds what was typed (cleaned by the tag rule, src/lib/model/tags.ts), so does leaving the
  input; Backspace on an empty input removes the last chip. The input goes away at MAX_TAGS.
  Tags already in the list are kept as they are (an old tag the rule would clean stays until removed).
  The parent renders the <Label for={id}>.
  Props: id (the input's id), tags (bindable), disabled?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import XIcon from '@lucide/svelte/icons/x';
	import { normalizeTags } from '$lib/forum/posting';
	import { MAX_TAG_LENGTH, MAX_TAGS } from '$lib/model/tags';

	interface Props {
		id: string;
		tags: string[];
		disabled?: boolean;
	}

	let { id, tags = $bindable(), disabled = false }: Props = $props();

	let draft = $state('');

	function add(raw: string): void {
		const fresh = normalizeTags(raw.split(',')).filter((t) => !tags.includes(t));
		tags = [...tags, ...fresh].slice(0, MAX_TAGS);
		draft = '';
	}

	function onKey(e: KeyboardEvent): void {
		if (e.key === 'Enter' || e.key === ',') {
			e.preventDefault();
			if (draft.trim()) add(draft);
		} else if (e.key === 'Backspace' && !draft && tags.length) {
			tags = tags.slice(0, -1);
		}
	}

	/** What was typed and not yet added is added (the form calls this before it sends). */
	export function flush(): void {
		if (draft.trim()) add(draft);
	}

	/** What was typed and not added is dropped (the form was discarded). */
	export function clear(): void {
		draft = '';
	}
</script>

<div
	class="flex min-h-8 flex-wrap items-center gap-1.5 rounded-lg border border-input px-2 py-1 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30"
>
	{#each tags as t (t)}
		<span
			class="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5 text-xs text-secondary-foreground"
		>
			<bdi>{t}</bdi>
			<button
				type="button"
				class="rounded-sm hover:text-foreground"
				aria-label={$_('post.tag_remove', { values: { tag: t } })}
				onclick={() => (tags = tags.filter((x) => x !== t))}
				{disabled}
			>
				<XIcon class="size-3" aria-hidden="true" />
			</button>
		</span>
	{/each}
	{#if tags.length < MAX_TAGS}
		<input
			{id}
			bind:value={draft}
			onkeydown={onKey}
			onblur={flush}
			maxlength={MAX_TAG_LENGTH}
			placeholder={tags.length ? '' : $_('post.tags_placeholder')}
			{disabled}
			dir="auto"
			class="h-6 min-w-24 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
		/>
	{/if}
</div>
<p class="text-xs text-muted-foreground">
	{$_('post.tags_hint', { values: { max: MAX_TAGS } })}
</p>
