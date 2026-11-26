<!--
  Classic's "Solved" bar under a Q&A's opening post (spec §6.5): "<name>'s answer, post #N, was
  accepted." and "Jump to the answer", a link to `#<target>` (the accepted reply, which stays in
  its place in time order, maybe on another page). A plain click calls `onjump` (the thread's
  jump: it shows the answer's page and lands on it); a modified one follows the link as usual.
  Props: user (who wrote the answer), n (its "#N"), target (its shortname), onjump.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CheckIcon from '@lucide/svelte/icons/check';
	import { formatNumber } from '$lib/format';
	import { isolate } from '$lib/forum/badges/display';
	import { cachedProfile } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';

	let { user, n, target, onjump }: { user: string; n: number; target: string; onjump: () => void } =
		$props();

	// Two steps: a derived that creates the cache entry doesn't track the entry's own state.
	const profile = $derived(cachedProfile(user));
	const name = $derived(profile.data?.displayname || user);

	function jump(e: MouseEvent) {
		if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
			return;
		e.preventDefault();
		onjump();
	}
</script>

<div
	class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-success/40 bg-success/10 px-4 py-2.5 text-sm"
	data-testid="solved-bar"
>
	<span
		class="inline-flex h-6.5 items-center gap-1 rounded-full bg-card px-2.5 text-[13px] font-bold text-foreground"
	>
		<CheckIcon class="size-3.5 text-success" strokeWidth={2.8} aria-hidden="true" />
		{$_('front.solved')}
	</span>
	<p class="min-w-0 flex-1 basis-56">
		{$_('classic.thread.solved_bar', {
			values: { name: isolate(name), n: formatNumber(n, i18n.locale) }
		})}
	</p>
	<a
		href="#{encodeURIComponent(target)}"
		class="inline-flex min-h-11 items-center font-bold text-foreground underline underline-offset-2 hover:no-underline md:min-h-0"
		onclick={jump}
	>
		{$_('classic.thread.jump_to_answer')}
	</a>
</div>
