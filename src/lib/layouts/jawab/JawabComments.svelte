<!--
  The comments under an answer on Jawab's thread page (spec §7.3): its side conversation, shown
  open, wired to the page's model as SideThread wires it (only the limit is new). It opens as the
  answer comes into view (inView), when it has comments and the page hasn't opened or hidden it
  this visit. It draws the first `max` comments, then "Show N more comments", then the
  conversation's box. A link to a comment past the first `max` (a notification, or one the member
  just posted) shows them all, so the conversation can land on it.
  Closed (before it opens, or after Hide replies), it leaves an "N comments" button that opens it
  (`aria-expanded`, `aria-controls` the region: Hide replies gives the focus back to it). An
  answer without comments offers "Add a comment" to those who may write: the conversation opens
  at its box (the page's replyTo).
  Read tracking: each comment drawn reports once passed; "Show N more comments", once passed,
  passes the comments it holds back; the closed "N comments" button, once passed, passes the
  conversation as a closed line does (SideLine: the page's passLine), again after a new comment.
  And the whole block, once scrolled past however fast (observeCrossed: from on or below the
  screen to above it), passes the conversation the same way: after a jump (End, a scrollbar drag)
  an answer near the end opens its conversation and draws its comments above the screen, where
  they never pass one by one, and the page leaves an open conversation to its comments.
  Props: model, thread, host (the answer), max? (5), class?.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import { observePass } from '$lib/components/thread/passed';
	import SideConversation from '$lib/components/thread/SideConversation.svelte';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import type { Reply, Thread } from '$lib/model/types';
	import { cn } from '$lib/utils';
	import type { ThreadViewModel } from '../threadModel';
	import { inView } from '../inView';
	import { observeCrossed } from './crossed';

	interface Props {
		model: ThreadViewModel;
		thread: Thread;
		host: Reply;
		max?: number;
		class?: string;
	}

	let { model: m, thread: t, host: r, max = 5, class: className }: Props = $props();

	const NO_NAMES: readonly string[] = [];
	const names = $derived(m.sideNames.get(r.shortname) ?? NO_NAMES);
	const side = $derived(m.openHosts[r.shortname]);
	const region = $derived(m.regionId(r.shortname));
	const num = (n: number) => formatNumber(n, i18n.locale);

	// Open once the answer is in view, if it has comments and the page has no entry for it (an
	// entry is the page's own opening, a link's, or the member's Hide: toggling would undo it).
	// It runs again whenever the entry goes (the page forgets this visit's conversations).
	let entered = $state(false);
	const onEnter = () => (entered = true);
	$effect(() => {
		if (!entered || !names.length || side) return;
		untrack(() => m.toggle(r.shortname));
	});

	// Every comment, once asked for or once the conversation opens at one past the first `max`.
	let all = $state(false);
	const beyond = $derived(!!side?.target && names.indexOf(side.target) >= max);
	$effect(() => {
		if (beyond) all = true;
	});
	const limit = $derived(all || beyond ? undefined : max);
	const held = $derived(limit === undefined ? NO_NAMES : names.slice(limit));

	async function showAll() {
		const next = names[max];
		all = true;
		await tick();
		if (next) document.getElementById(next)?.focus();
	}

	// "Show N more comments" passed: the comments it holds back are passed (members only).
	let moreEl = $state<HTMLElement | null>(null);
	$effect(() => {
		const node = moreEl;
		const names = held;
		if (!node || !m.member || !names.length) return;
		return observePass(node, () => m.pass(t, names), m.settling);
	});

	// "N comments" (closed) passed: its comments are passed, as a closed line's (members only).
	let closedEl = $state<HTMLElement | null>(null);
	$effect(() => {
		const node = closedEl;
		const count = names.length; // a new comment arms it again
		if (!node || !m.member || !count) return;
		return observePass(node, () => m.passLine(t, r.shortname), m.settling);
	});

	// The block scrolled past, open or not: its comments are passed (members only), again after
	// a new comment.
	let blockEl = $state<HTMLElement | null>(null);
	$effect(() => {
		const node = blockEl;
		const count = names.length;
		if (!node || !m.member || !count) return;
		return observeCrossed(node, () => m.passLine(t, r.shortname), m.settling);
	});

	const link =
		'inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8';
</script>

<div
	bind:this={blockEl}
	class={cn('min-w-0', className)}
	{@attach inView(onEnter)}
	data-testid="jawab-comments"
>
	{#if !side?.shown}
		{#if names.length}
			<button
				bind:this={closedEl}
				type="button"
				class={cn(link, '-ms-2')}
				data-testid="jawab-comments-toggle"
				aria-expanded="false"
				aria-controls={side ? region : undefined}
				onclick={() => m.toggle(r.shortname)}
			>
				<MessageSquareIcon class="size-4 shrink-0" aria-hidden="true" />
				{$_('jawab.thread.comments', { values: { count: names.length, n: num(names.length) } })}
			</button>
		{:else if m.canWrite && !r.body.deleted}
			<button type="button" class={cn(link, '-ms-2')} onclick={() => m.replyTo(r)}>
				<MessageSquareIcon class="size-4 shrink-0" aria-hidden="true" />
				{$_('jawab.thread.add_comment')}
			</button>
		{/if}
	{/if}
	{#if side}
		<!-- Hide replies hides the region; it stays mounted (a draft survives) -->
		<div hidden={!side.shown}>
			<SideConversation
				thread={t}
				host={r}
				{names}
				id={region}
				target={side.target}
				canWrite={m.canWrite}
				bind:prefill={() => m.prefill(r.shortname).get(), (v) => m.prefill(r.shortname).set(v)}
				quotedAuthor={m.authorOf}
				onquote={m.canWrite ? m.onquote : undefined}
				onreply={m.replyTo}
				onseen={m.member ? (name) => m.pass(t, [name]) : undefined}
				settling={m.settling}
				onarrived={m.arrived}
				onreplies={(rs) => m.noteSide(t, rs)}
				onhide={() => m.hide(r.shortname)}
				{limit}
				{more}
			/>
		</div>
	{/if}
</div>

<!-- After the first comments, before the box. -->
{#snippet more()}
	{#if held.length}
		<button
			bind:this={moreEl}
			type="button"
			class={cn(link, 'my-1')}
			data-testid="jawab-more-comments"
			onclick={showAll}
		>
			{$_('jawab.thread.more_comments', { values: { count: held.length, n: num(held.length) } })}
		</button>
	{/if}
{/snippet}
