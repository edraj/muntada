<!--
  The foot of every layout's thread view: the locked banner (saying so when auto-close closed it,
  model/autoClose.ts), then what the person can do there,
  in this order: nothing more on a locked thread they can't reply to (the banner says so),
  "deleted" on a deleted thread, the reply box for those who may reply (ReplyComposer, loaded
  once signed in: a quote made meanwhile waits in `quote`), a sign-in note for visitors, else a
  note that replies are staff's, that their role only reads, or that their account is suspended. Then, when the reply box, post
  actions or moderator menu failed to load, a notice with Retry (Reload once retried).
  Props: model, thread, frame? (snippet: draws the reply box, passed to it, inside its own frame),
  rounded? (the boxes' corners), banner? (the locked banner's background), size? and button?
  (the size and class of the sign-in, Retry and Reload buttons).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import LockIcon from '@lucide/svelte/icons/lock';
	import LogInIcon from '@lucide/svelte/icons/log-in';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import type { ThreadViewModel } from '$lib/layouts/threadModel';
	import { autoClosedAfter } from '$lib/model/autoClose';
	import type { Thread } from '$lib/model/types';
	import { session } from '$lib/state/session.svelte';

	interface Props {
		model: ThreadViewModel;
		thread: Thread;
		frame?: Snippet<[Snippet]>;
		rounded?: string;
		banner?: string;
		size?: 'sm' | 'default';
		button?: string;
	}

	let {
		model: m,
		thread: t,
		frame,
		rounded = 'rounded-[10px]',
		banner = 'bg-background',
		size = 'sm',
		button
	}: Props = $props();

	/** Closed by auto-close after this many days without new posts, else null. */
	const autoDays = $derived(autoClosedAfter(t.body));
</script>

{#if t.body.locked}
	<div
		class="mt-6 flex items-center gap-3 {rounded} border border-border {banner} px-4 py-3 text-sm text-muted-foreground"
		role="status"
		data-testid="lock-banner"
		data-reason={autoDays ? 'auto' : undefined}
	>
		<LockIcon class="size-4 shrink-0" aria-hidden="true" />
		{#if autoDays}
			{$_('autoclose.banner', {
				values: { count: autoDays, n: formatNumber(autoDays, i18n.locale) }
			})}
		{:else}
			{$_('front.locked_banner')}
		{/if}
	</div>
{/if}
<!-- a locked thread still takes replies from those who moderate its category (canWrite) -->
{#if t.body.locked && !m.canWrite}
	<!-- closed for replies: the banner says so -->
{:else if t.body.deleted}
	<p class="mt-6 text-center text-sm text-muted-foreground">{$_('front.deleted_thread')}</p>
{:else if m.canReply}
	<!-- loaded once signed in (memberParts); a quote made meanwhile waits in `quote` -->
	{#if m.ReplyComposer}
		{#if frame}
			{@render frame(box)}
		{:else}
			{@render box()}
		{/if}
	{/if}
{:else if !m.signedIn}
	<div
		class="mt-6 flex flex-wrap items-center justify-center gap-3 {rounded} border border-dashed border-border px-4 py-4 text-sm"
	>
		<span class="text-muted-foreground">{$_('front.sign_in_to_reply')}</span>
		<Button href={m.loginHref} {size} variant="outline" class={button}>
			<LogInIcon class="rtl:-scale-x-100" aria-hidden="true" />
			{$_('common.sign_in')}
		</Button>
	</div>
{:else if session.suspended}
	<!-- the suspension banner says until when; "staff only" would contradict it -->
	<p class="mt-6 text-center text-sm text-muted-foreground" data-testid="no-reply-note">
		{$_('suspensions.reply_note')}
	</p>
{:else}
	<!-- read through a role (the tier isn't the person's whole): "staff" would be wrong there -->
	<p class="mt-6 text-center text-sm text-muted-foreground" data-testid="no-reply-note">
		{$_(
			m.accessTiers.includes(t.tier) ? 'front.staff_only_replies' : 'front.role_read_only_replies'
		)}
	</p>
{/if}
{#if m.partsFailed}
	<!-- the reply box, post actions or moderator menu failed to load: say so, and retry -->
	<div
		role="alert"
		data-testid="parts-load-failed"
		class="mt-6 flex flex-wrap items-center justify-center gap-3 {rounded} border border-dashed border-border px-4 py-4 text-sm text-destructive"
	>
		{$_('post.editor_load_failed')}
		{#if m.partsRetried}
			<Button variant="outline" {size} class={button} onclick={() => location.reload()}>
				{$_('post.editor_reload')}
			</Button>
		{:else}
			<Button variant="outline" {size} class={button} onclick={m.retryParts}>
				{$_('common.retry')}
			</Button>
		{/if}
	</div>
{/if}

<!-- The reply box, keyed on the thread (a new thread gets a new box). -->
{#snippet box()}
	{#if m.ReplyComposer}
		{#key m.repliesPath}
			<m.ReplyComposer
				thread={t}
				bind:quote={() => m.quote.get(), (v) => m.quote.set(v)}
				bind:quoteOf={() => m.quoteOf.get(), (v) => m.quoteOf.set(v)}
			/>
		{/key}
	{/if}
{/snippet}
