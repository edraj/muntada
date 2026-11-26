<!--
  The conversation list beside a thread (from 64rem): the shared ListPage for `list`, embedded (the
  thread owns the keys and the scroll; the list keeps its own address for the list memory, so Back,
  Esc and the previous and next thread still follow it). Top contributors stays the home page's:
  drawing it here too would take it out of the home page's code into a chunk of its own on every
  forum. Its heading is not the page's (markBeside). A navigation landmark: the page's main content
  is the thread. Props: list (ConversationList).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ListPage from '$lib/components/lists/ListPage.svelte';
	import type { ConversationList } from './arrangement';
	import { listId } from './arrangement';
	import { markBeside } from './context';

	let { list }: { list: ConversationList } = $props();

	markBeside();
</script>

<nav aria-label={$_('halqa.shell.conversations')} class="px-2 pb-4">
	{#key listId(list)}
		<ListPage
			list={'category' in list ? { category: list.category } : list.list}
			at={list.url}
			embedded
		/>
	{/key}
</nav>
