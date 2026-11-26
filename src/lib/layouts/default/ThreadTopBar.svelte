<!--
  The thread page's top bar (spec §6.4), a ruled strip across the main column, its controls as
  wide as the document column: Back to the list
  the thread was opened from (Esc), the Follow / Following toggle (`f`, members only), and the
  previous and next thread of that list (`k` and `j` while no post is focused). The keys are not
  drawn on screen (the `?` overlay lists them); `aria-keyshortcuts` names them.
  Props: back ({ href, label }: the list's address and name), follow? ({ following, busy,
  ontoggle }: following is null while unknown; omitted for visitors), prev, next (thread
  addresses or null; both null hides them).
  Default's own (layout themes spec §6.3): its negative margins undo the content padding of the
  shell it is drawn in (`--shell-px`, which every shell sets on its content box: Default's 16px,
  32px from 768px up; Classic's 16px), so it spans the column in either shell (a Default category's
  thread in a Classic forum) without sticking out of it.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import FollowButton from '$lib/components/thread/FollowButton.svelte';
	import ThreadStep from '$lib/components/thread/ThreadStep.svelte';
	import { href } from '$lib/nav';

	interface Props {
		back: { href: string; label: string };
		follow?: { following: boolean | null; busy: boolean; ontoggle: () => void };
		prev: string | null;
		next: string | null;
	}

	let { back, follow, prev, next }: Props = $props();
</script>

<div class="-mx-(--shell-px) -mt-6 mb-7 border-b border-border px-(--shell-px) py-2.5 md:py-3.5">
	<!-- The same width as the document column below, so its buttons end where the posts do. -->
	<div class="flex max-w-7xl flex-wrap items-center gap-2 md:gap-3">
		<a
			href={href(back.href as `/${string}`)}
			class="-ms-2.5 inline-flex h-9 min-w-0 items-center gap-2 rounded-lg px-2.5 text-sm font-medium text-foreground hover:bg-background focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
			aria-label={$_('thread.back_to', { values: { list: back.label } })}
			aria-keyshortcuts="Escape"
		>
			<ChevronLeftIcon class="size-4.5 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
			<bdi class="truncate">{back.label}</bdi>
		</a>

		<span class="flex-1"></span>

		{#if follow}
			<FollowButton {follow} class="h-9 gap-2 rounded-lg px-3" />
		{/if}

		{#if prev || next}
			<div class="flex items-center gap-2">
				<ThreadStep url={prev} dir="prev" class="h-9 gap-1.5 rounded-lg px-2.5" labelled />
				<ThreadStep url={next} dir="next" class="h-9 gap-1.5 rounded-lg px-2.5" labelled />
			</div>
		{/if}
	</div>
</div>
