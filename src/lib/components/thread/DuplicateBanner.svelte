<!--
  The banner at the top of a thread staff marked a duplicate (model/duplicates.ts): what it is and
  a link to the original, by the title the mark keeps (no read: every reader of the duplicate may
  read the original, mayPointTo). Jawab says "This question has an answer here" (`answer`), every
  other layout "This thread is a duplicate of". Drawn from the thread's own mark, once the forum
  has duplicate questions (its marker: before it a member could have written a mark); nothing on
  a deleted thread.
  Props: thread, answer? (false), class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import ArrowRightIcon from '@lucide/svelte/icons/arrow-right';
	import { duplicatesStateFor } from '$lib/forum/duplicates';
	import { threadUrl } from '$lib/model/paths';
	import type { Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { cn } from '$lib/utils';

	let {
		thread,
		answer = false,
		class: className = ''
	}: { thread: Thread; answer?: boolean; class?: string } = $props();

	const dupState = $derived(thread.body.deleted ? null : duplicatesStateFor([thread]));
	const of = $derived(dupState?.data === 'ready' ? (thread.body.duplicate_of ?? null) : null);
</script>

{#if of}
	<aside
		class={cn(
			'flex items-start gap-3 rounded-lg border border-border bg-muted/60 px-4 py-3 text-sm',
			className
		)}
		aria-label={$_(answer ? 'duplicates.banner_answer' : 'duplicates.banner_thread')}
		data-testid="duplicate-banner"
	>
		<CopyIcon class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
		<div class="flex min-w-0 flex-col gap-1">
			<p class="m-0 font-medium text-foreground">
				{$_(answer ? 'duplicates.banner_answer' : 'duplicates.banner_thread')}
			</p>
			<a
				href={href(threadUrl(of) as `/${string}`)}
				class="inline-flex min-w-0 items-center gap-1.5 font-semibold break-words text-primary hover:underline"
				data-testid="duplicate-original"
			>
				<bdi dir="auto" class="min-w-0">{of.title || of.shortname}</bdi>
				<ArrowRightIcon class="size-3.5 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
			</a>
			{#if thread.body.locked}
				<p class="m-0 text-xs text-muted-foreground">{$_('duplicates.banner_hint')}</p>
			{/if}
		</div>
	</aside>
{/if}
