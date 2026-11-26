<!--
  What every layout's thread view shows before the thread can be drawn: the skeleton while the
  forum's settings or the thread load, the load error with Retry, and "Thread not found" (with the
  way home) when there is no such thread or the person can't read its category. Else `view`, with
  the category and the thread.
  Props: model, view (snippet: (category, thread)).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import FileXIcon from '@lucide/svelte/icons/file-x';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import type { ThreadViewModel } from '$lib/layouts/threadModel';
	import type { Category, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import LoadFailed from './LoadFailed.svelte';
	import ThreadSkeleton from './ThreadSkeleton.svelte';

	let { model: m, view }: { model: ThreadViewModel; view: Snippet<[Category, Thread]> } = $props();
</script>

{#if !m.settingsReady || (m.threadQ?.loading && !m.threadQ.data)}
	<ThreadSkeleton />
{:else if m.threadQ?.error && !m.threadQ.data}
	<LoadFailed error={m.threadQ.error} onretry={() => m.threadQ?.refresh()} />
{:else if !m.cat || !m.thread}
	<EmptyState
		title={$_('front.thread_not_found')}
		description={$_('front.thread_not_found_hint')}
		icon={FileXIcon}
	>
		<Button href={href('/')} variant="outline">{$_('front.back_home')}</Button>
	</EmptyState>
{:else}
	{@render view(m.cat, m.thread)}
{/if}
