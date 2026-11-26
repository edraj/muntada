<!--
  The reply box at the bottom of the thread (Daftar spec §6.4), a ruled panel after the last
  reply. Collapsed to a "Write a reply" bar until opened; the draft survives collapsing.
  `quote` is $bindable: the thread page sets it from PostActions' onquote; the composer opens,
  appends it (an empty string only opens and focuses it), then clears it back to undefined.
  `quoteOf` is $bindable too: the shortname of the post last quoted, saved as the reply's
  `quote_of` (so the reply links back to it) when the reply still holds a quote; cleared after
  posting.
  The text is kept as a draft in this browser (src/lib/state/drafts.ts, per member, thread and
  side conversation): saved as typing pauses, restored as the box mounts (still collapsed: its
  bar then reads "Continue your reply…"; open, a note offers to discard it), dropped once sent or
  discarded. Cancel folds the box and keeps it. Leaving the thread with text written this visit
  and not sent asks first (a translated confirm, saying whether the draft is kept; the browser's
  own prompt when the page unloads); links within the thread (`#<post>`) don't ask, nor does a
  restored draft left as it was.
  With `parent` (the host's shortname) it is the box under a side conversation: no heading row
  (no "Reply to" title, and its Cancel folds it as the minimize button does), a tighter top
  margin, its own placeholder, label and submit text, and the reply is stored with that `parent`.
  Renders nothing for visitors who cannot reply (signed out, staff-only tier, locked/deleted).
  After posting it goes to the new reply's anchor, so the reply shows even when it lands on a
  page of the thread that is not loaded yet.
  Staff (anyone who moderates somewhere) get a Saved replies button at the end of the toolbar
  (round 3): the picked reply goes in at the caret, {author} filled with the display name of the
  author written to (the host post's in a side conversation, `parentAuthor`; else the thread's)
  and {thread} with the thread's title.
-->
<script lang="ts" module>
	import { goto } from '$app/navigation';
	import { threadUrl } from '$lib/model/paths';
	import type { Thread } from '$lib/model/types';
	import { href } from '$lib/nav';

	/**
	 * Goes to `#<reply>` on the thread page, in place. The page's jump then places the reply with
	 * its reply index (refreshed once for a reply it doesn't know yet), loads its page (or opens
	 * its side conversation at it), scrolls to it and highlights it: in a thread with 20 or more
	 * replies the new reply lies beyond the loaded window (B-I4).
	 */
	export function showPostedReply(thread: Thread, reply: string): Promise<void> {
		const path = `${threadUrl(thread)}#${encodeURIComponent(reply)}` as `/${string}`;
		return goto(href(path), { replaceState: true, noScroll: true, keepFocus: true });
	}

	/**
	 * True when leaving should ask first: the box holds text, not sent, that this visit wrote (a
	 * restored draft left as it was is still stored; `restored` is its text, null without one).
	 */
	export function unsentChanges(body: string, restored: string | null): boolean {
		return body.trim() !== '' && body !== restored;
	}
</script>

<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import Editor from '$lib/components/editor/Editor.svelte';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import { Button } from '$lib/components/ui/button';
	import { fileList } from '$lib/forum/media';
	import { AutomodBlockedError } from '$lib/forum/automod';
	import { canReplyTo, createReply } from '$lib/forum/posting';
	import {
		cachedSlowGuard,
		slowScope,
		slowWaitUntil,
		startSlowWait
	} from '$lib/forum/slowMode.svelte';
	import { i18n } from '$lib/i18n';
	import { catOf } from '$lib/model/access';
	import { SlowModeError, slowModeOf } from '$lib/model/slowMode';
	import { forum } from '$lib/state/forum.svelte';
	import { draftBox, draftTimer, dropDraft, loadReplyDraft, saveDraft } from '$lib/state/drafts';
	import { session } from '$lib/state/session.svelte';
	import DraftNote from './DraftNote.svelte';
	import SavedRepliesButton from '$lib/components/moderation/SavedRepliesButton.svelte';
	import { getProfile } from '$lib/forum/profiles';
	import type { PlaceholderValues } from '$lib/model/staffReplies';
	import SlowModeChip from './SlowModeChip.svelte';
	import SlowModeWait from './SlowModeWait.svelte';
	import LinkPreviewsField from './LinkPreviewsField.svelte';
	import type { PreviewDraft } from '$lib/forum/previews';

	interface Props {
		thread: Thread;
		quote?: string;
		quoteOf?: string | null;
		/** The host whose side conversation this box writes into; null for the bottom box. */
		parent?: string | null;
		/** The host's author (a side conversation's box), for a saved reply's {author}. */
		parentAuthor?: string | null;
	}

	let {
		thread,
		quote = $bindable(),
		quoteOf = $bindable(null),
		parent = null,
		parentAuthor = null
	}: Props = $props();

	// The member's draft for this box, read as it mounts (the box is keyed on its thread and host).
	const owner = untrack(() => session.user?.shortname ?? null);
	const box = untrack(() =>
		parent === null ? draftBox.reply(thread) : draftBox.side(thread, parent)
	);
	const saved = owner && box ? loadReplyDraft(owner, box) : null;

	let open = $state(false);
	let body = $state(saved?.body ?? '');
	/** The restored draft's text while its note shows; null once sent or discarded. */
	let restored = $state<string | null>(saved?.body ?? null);
	/** The post the restored draft quotes, until the reply quotes another (quoteOf). */
	let draftQuoteOf = $state<string | null>(saved?.quoteOf ?? null);
	let files = $state<File[]>([]);
	/** The link previews kept for the text (LinkPreviewsField). */
	let previews = $state<PreviewDraft[]>([]);
	let photosReady = $state(Promise.resolve());
	let busy = $state(false);
	let invalid = $state(false);
	let editor = $state<ReturnType<typeof Editor> | null>(null);

	// slow mode (model/slowMode.ts): the thread's own interval, else its category's
	const category = $derived(forum.category(thread.category) ?? null);
	const slowScopeKey = $derived(slowScope(category, thread));
	/** Where a countdown here counts (a refusal without a known setting: this thread). */
	const waitScope = $derived(slowScopeKey ?? `t:${thread.ref.subpath}/${thread.shortname}`);
	// whether the forum's guard enforces it (two deriveds: see SlowModeChip)
	const slowGuard = $derived(slowScopeKey && session.user ? cachedSlowGuard() : null);
	const slowGuardOn = $derived(slowGuard?.data === true);
	/** A countdown runs here: the send waits for it (SlowModeWait). */
	let slowWaiting = $state(false);

	const allowed = $derived(
		session.isMember &&
			session.access.canReply(catOf(thread)) &&
			canReplyTo(thread, session.access.canModerate(catOf(thread)))
	);

	$effect(() => {
		const q = quote;
		if (q === undefined) return;
		untrack(() => {
			quote = undefined;
			if (!allowed) return;
			open = true;
			void tick().then(() => (q ? editor?.append(q) : editor?.focus()));
		});
	});

	/** Writes the draft now (none when the box is empty); true when the browser keeps it. */
	function persist(): boolean {
		if (!owner || !box || session.user?.shortname !== owner) return false; // signed out meanwhile
		const draft = body.trim() ? { body, quoteOf: quoteOf ?? draftQuoteOf } : null;
		return saveDraft(owner, box, draft);
	}

	/** Drops the draft (sent or discarded). */
	function drop(): void {
		timer.cancel();
		if (owner && box) dropDraft(owner, box);
	}

	const timer = draftTimer(persist);
	onDestroy(timer.flush);
	let primed = false;
	$effect(() => {
		void [body, quoteOf]; // what the draft holds: a change saves it once typing pauses
		if (primed) timer.schedule();
		primed = true;
	});

	/** A saved reply's placeholders, here: the author written to, by display name, and the title. */
	async function placeholders(): Promise<PlaceholderValues> {
		const who = (parent !== null && parentAuthor) || thread.owner;
		const profile = who ? await getProfile(who).catch(() => null) : null;
		return { author: profile?.displayname || who || null, thread: thread.body.title };
	}

	function discard(): void {
		drop();
		body = '';
		files = [];
		previews = [];
		draftQuoteOf = null;
		restored = null;
		invalid = false;
		void editor?.focus();
	}

	beforeNavigate((nav) => {
		if (busy || !unsentChanges(body, restored)) return;
		timer.cancel();
		// the session ended meanwhile (expired): what was saved before still is
		const kept = persist() || (!!owner && !!box && loadReplyDraft(owner, box) !== null);
		if (nav.type === 'leave') return nav.cancel(); // the browser asks
		if (nav.to && nav.to.url.pathname === nav.from?.url.pathname) return;
		if (!confirm($_(kept ? 'thread.discard_reply' : 'thread.discard_reply_lost'))) nav.cancel();
	});

	async function expand(): Promise<void> {
		open = true;
		await tick();
		await editor?.focus();
	}

	async function submit(): Promise<void> {
		if (busy || slowWaiting) return;
		if (!body.trim()) {
			invalid = true;
			await editor?.focus();
			return;
		}
		invalid = false;
		busy = true;
		timer.flush(); // the latest text is kept should the send fail (or the session end)
		await photosReady; // photos picked a moment ago are still being shrunk
		try {
			// A quote is a `>` line; without one the reply no longer quotes anything.
			const of = /^>/m.test(body) ? (quoteOf ?? draftQuoteOf) : null;
			const { post, failedUploads, waiting, held } = await createReply(
				thread,
				{ body, quoteOf: of, parent, previews },
				files
			);
			drop();
			body = '';
			files = [];
			previews = [];
			quoteOf = null;
			draftQuoteOf = null;
			restored = null;
			open = false;
			// slow mode: the next post here waits (staff aren't limited)
			const slow = slowModeOf(category, thread.body);
			if (slow && !waiting && !session.access.canModerate(catOf(thread)) && slowGuardOn)
				startSlowWait(slowScopeKey, slow.seconds);
			// a reply waiting for review shows under the thread for its author (WaitingPosts)
			if (waiting) toast.success($_(held ? 'automod.held' : 'queue.reply_waiting'));
			else {
				toast.success($_('post.reply_posted'));
				void showPostedReply(thread, post.shortname);
			}
			if (failedUploads.length)
				toast.error(
					$_('post.uploads_failed', { values: { names: fileList(failedUploads, i18n.locale) } }),
					{
						description: $_('post.uploads_failed_hint')
					}
				);
		} catch (e) {
			// a blocked word: nothing was posted, and the draft stays in the box
			if (e instanceof AutomodBlockedError) toast.error($_('automod.blocked'));
			else if (e instanceof SlowModeError) {
				// too soon under slow mode: the box keeps the text, and counts down
				startSlowWait(waitScope, e.seconds);
				toast.error($_('slowmode.refused'));
			} else
				toast.error($_('post.reply_failed'), {
					description: e instanceof Error ? e.message : undefined
				});
		} finally {
			busy = false;
		}
	}
</script>

{#if allowed}
	<section
		class={['rounded-[10px] border border-border bg-card', parent === null ? 'mt-6' : 'mt-3']}
		aria-label={parent === null ? $_('post.reply_composer') : $_('post.side_reply_label')}
	>
		{#if (slowScopeKey && slowGuardOn) || slowWaitUntil(waitScope)}
			<div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3">
				<SlowModeChip {category} {thread} />
				<SlowModeWait scope={waitScope} bind:waiting={slowWaiting} />
			</div>
		{/if}
		{#if !open}
			<button
				type="button"
				class="flex w-full items-center gap-3 rounded-[10px] px-4 py-3.5 text-start text-sm text-muted-foreground outline-none hover:bg-background focus-visible:ring-3 focus-visible:ring-ring/50"
				onclick={expand}
			>
				{#if session.user}
					<span aria-hidden="true">
						<Avatar user={session.user.shortname} profile={session.profile} size="sm" />
					</span>
				{/if}
				<span class="truncate"
					>{body.trim()
						? $_('post.reply_continue')
						: $_(parent === null ? 'post.reply_placeholder' : 'post.side_reply_placeholder')}</span
				>
			</button>
		{:else}
			<div class="flex flex-col gap-2 p-3">
				{#if parent === null}
					<div class="flex items-center gap-2">
						<h2 class="min-w-0 truncate ps-1 text-sm font-semibold" dir="auto">
							{$_('post.reply_to', { values: { title: thread.body.title } })}
						</h2>
						<Button
							variant="ghost"
							size="icon-sm"
							class="ms-auto"
							onclick={() => (open = false)}
							aria-label={$_('post.reply_minimize')}
							title={$_('post.reply_minimize')}
						>
							<ChevronDownIcon />
						</Button>
					</div>
				{/if}
				<div class="max-h-[60vh] overflow-y-auto">
					<Editor
						bind:this={editor}
						bind:value={body}
						bind:files
						bind:ready={photosReady}
						label={$_(parent === null ? 'post.reply_label' : 'post.side_reply_label')}
						placeholder={$_(
							parent === null ? 'post.reply_placeholder' : 'post.side_reply_placeholder'
						)}
						disabled={busy}
						{invalid}
						rows={5}
						onsubmit={submit}
					>
						{#snippet tools()}
							<SavedRepliesButton
								compact
								values={placeholders}
								oninsert={(text) => void editor?.insert(text)}
								disabled={busy}
							/>
						{/snippet}
					</Editor>
				</div>
				{#if invalid}
					<p class="text-xs text-destructive">{$_('post.body_required')}</p>
				{/if}
				<LinkPreviewsField {body} bind:previews disabled={busy} />
			</div>
			<div class="flex flex-wrap items-center justify-end gap-2 border-t border-border px-3 py-2.5">
				{#if restored !== null}
					<DraftNote class="me-auto ps-1" ondiscard={discard} disabled={busy} />
				{/if}
				<Button variant="ghost" class="h-10" onclick={() => (open = false)} disabled={busy}>
					{$_('common.cancel')}
				</Button>
				<Button
					class="h-10 px-3.5"
					onclick={submit}
					disabled={busy || slowWaiting}
					aria-keyshortcuts="Control+Enter"
					title={$_('post.submit_shortcut')}
				>
					{busy
						? $_('post.posting')
						: $_(parent === null ? 'post.reply_submit' : 'post.side_reply_submit')}
				</Button>
			</div>
		{/if}
	</section>
{/if}
