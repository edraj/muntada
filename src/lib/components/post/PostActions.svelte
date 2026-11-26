<!--
  Actions under a post. Acts on `reply` when given, else on the thread's first post.
  - Reply: `onreply()` when given, else `onquote('')` (the page's ReplyComposer opens and focuses on an empty quote).
  - Quote: `onquote('> text')`.
  - Edit (inline editor) and delete (confirm dialog) of your own posts; delete is a soft delete.
    An edit in progress is kept as a draft in this browser while it differs from the post
    (src/lib/state/drafts.ts): Edit then restores it (the menu marks it; a note offers to discard
    it, back to the post as it is); saving or Cancel drops it.
  - Report (ReportDialog) on other people's posts.
  - Wiki posts (model/wiki.ts), on the opening post once "Update forum" brought them: its author
    and staff make it a wiki or stop it; on a wiki, a member who may reply in its category (as
    dmart's grant has it: mayEditWiki) and staff edit its text only ("Edit the wiki": the inline
    editor without title, fields or tags; editWiki records the edit under their name). Before the
    update, a forum admin sees the item disabled, saying the update is needed.
  Each dialog mounts when it first opens, and stays while it is open or may open again.
  - Accept / unaccept: the thread author, on replies of a Q&A thread.
  - Add to series (round 3, model/series.ts), on the opening post of a thread its author wrote that
    is in no series yet, once "Update forum" brought series (its marker): AddToSeriesDialog. Before
    the update, a forum admin sees the item disabled, saying the update is needed.
  - Bookmark (members): saves the post to the member's Saved list, or unsaves it. Every toggle on
    a page reads one set of the member's saved keys (cachedSavedKeys). On a forum not updated
    since saved posts came, dmart refuses the save: the toggle says so once, then hides.
  Props: thread, reply?, onquote?, onreply? (a side reply's Reply; else Reply is onquote('')).
-->
<script lang="ts" module>
	/** dmart refused a save (needsForumUpdate): the toggles hide until the page is reloaded. */
	let saveRefused = $state(false);
</script>

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import BookmarkIcon from '@lucide/svelte/icons/bookmark';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import CircleCheckBigIcon from '@lucide/svelte/icons/circle-check-big';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import FlagIcon from '@lucide/svelte/icons/flag';
	import LibraryBigIcon from '@lucide/svelte/icons/library-big';
	import NotebookPenIcon from '@lucide/svelte/icons/notebook-pen';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import QuoteIcon from '@lucide/svelte/icons/quote';
	import ReplyIcon from '@lucide/svelte/icons/reply';
	import TrashIcon from '@lucide/svelte/icons/trash-2';
	import Editor from '$lib/components/editor/Editor.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { fileList } from '$lib/forum/media';
	import {
		acceptAnswer,
		canAccept,
		canReplyTo,
		cleanFields,
		editPostWithUploads,
		MAX_TITLE_LENGTH,
		quoteMarkdown,
		softDeletePost
	} from '$lib/forum/posting';
	import { getConfig } from '$lib/config';
	import { AutomodBlockedError } from '$lib/forum/automod';
	import { queueSetting } from '$lib/forum/queue';
	import { cachedSavedKeys, setSaved } from '$lib/forum/saved';
	import { cachedSeriesState, cachedThreadSeries } from '$lib/forum/series';
	import { needsForumUpdate } from '$lib/forum/upgrade';
	import { cachedWikiState, editWiki, setWiki } from '$lib/forum/wiki';
	import { i18n } from '$lib/i18n';
	import { catOf } from '$lib/model/access';
	import { threadKey } from '$lib/model/paths';
	import type { Reply, Thread } from '$lib/model/types';
	import { mayEditWiki, wikiTier } from '$lib/model/wiki';
	import {
		draftBox,
		draftTimer,
		dropDraft,
		loadEditDraft,
		sameEdit,
		saveDraft,
		type EditDraft
	} from '$lib/state/drafts';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import CustomFieldsInput from './CustomFieldsInput.svelte';
	import DraftNote from './DraftNote.svelte';
	import TagInput from './TagInput.svelte';
	import { changedTags } from './tagEdit';
	import ReportDialog from './ReportDialog.svelte';
	import AddToSeriesDialog from './AddToSeriesDialog.svelte';

	interface Props {
		thread: Thread;
		reply?: Reply;
		onquote?: (md: string) => void;
		onreply?: () => void;
	}

	let { thread, reply, onquote, onreply }: Props = $props();

	const uid = $props.id();
	const post = $derived<Thread | Reply>(reply ?? thread);
	const me = $derived(session.user?.shortname ?? null);
	const mine = $derived(me !== null && post.owner === me);
	const deleted = $derived(post.body.deleted);
	const moderates = $derived(session.access.canModerate(catOf(thread)));
	const canWrite = $derived(
		session.isMember && session.access.canReply(catOf(thread)) && canReplyTo(thread, moderates)
	);
	// a suspended member writes nothing to posts (feature 7; dmart refuses it anyway)
	const writes = $derived(session.isMember && !session.suspended);
	const canEdit = $derived(mine && !deleted && writes && (!thread.body.locked || moderates));
	const canDelete = $derived(mine && !deleted && writes);
	const canReport = $derived(writes && !mine && !deleted);
	const postType = $derived(forum.settings?.post_types.find((pt) => pt.key === thread.postType));
	const acceptable = $derived(writes && !!reply && canAccept(thread, reply, me));

	// ── Wiki posts: the opening post only, once the forum has them (its marker, one cached read).
	const wikiState = $derived(!reply && session.isMember ? cachedWikiState() : null);
	const wikiReady = $derived(wikiState?.data === 'ready');
	const isWiki = $derived(!reply && thread.body.wiki === true);
	const canMarkWiki = $derived(
		wikiReady && !reply && !deleted && writes && wikiTier(thread.tier) && (mine || moderates)
	);
	// before "Update forum": a forum admin is told it brings them (nobody else sees anything)
	const wikiNeedsUpdate = $derived(
		!reply &&
			!deleted &&
			session.role === 'admin' &&
			wikiState?.data === 'needs_update' &&
			wikiTier(thread.tier)
	);
	const canWikiEdit = $derived(
		wikiReady &&
			isWiki &&
			!mine &&
			!deleted &&
			writes &&
			(!thread.body.locked || moderates) &&
			mayEditWiki(
				{
					role: session.role,
					roles: session.user?.roles ?? [],
					space: getConfig().space,
					suspended: session.suspended,
					queue: queueSetting(forum.settings).on
				},
				thread.tier
			)
	);
	const accepted = $derived(!!reply && thread.body.accepted_reply === reply.shortname);

	// ── Series: the author's own opening post, once the forum has them (its marker, one cached
	// read), when the thread is in none (the box's own cached query: no read of its own).
	const ownThread = $derived(!reply && mine && !deleted && writes && thread.uuid !== '');
	const seriesState = $derived(ownThread ? cachedSeriesState() : null);
	const threadSeries = $derived(
		ownThread && seriesState?.data === 'ready' ? cachedThreadSeries(thread) : null
	);
	const canAddToSeries = $derived(threadSeries?.data === null);
	// before "Update forum": a forum admin is told it brings them (nobody else sees anything)
	const seriesNeedsUpdate = $derived(
		ownThread && session.role === 'admin' && seriesState?.data === 'needs_update'
	);
	let addingToSeries = $state(false);
	let seriesUsed = $state(false);

	// ── Bookmark: whether the member saved this post, from the shared set of saved keys. While a
	// change is saving, it shows the state asked for. Unknown (null) while the set loads; a set
	// that failed to load reads as not saved (a save of a saved post is still a success).
	const saveKey = $derived(threadKey(post));
	const canSave = $derived(
		session.isMember && me !== null && !deleted && saveKey !== '' && !saveRefused
	);
	const savedKeys = $derived(canSave && me ? cachedSavedKeys(me) : null);
	let savingWant = $state<boolean | null>(null);
	const saved = $derived.by((): boolean | null => {
		if (savingWant !== null) return savingWant;
		const keys = savedKeys?.data;
		if (keys) return keys.has(saveKey);
		return savedKeys?.error ? false : null;
	});

	let busy = $state(false);
	let editing = $state(false);
	/** The edit open is a wiki edit of someone else's text (no title, fields or tags). */
	let wikiEditing = $state(false);
	let confirmDelete = $state(false);
	let reporting = $state(false);
	// The dialogs mount on their first open and then stay (a close animation, a running delete):
	// a page of posts would otherwise mount two portals per post that rarely open.
	let deleteUsed = $state(false);
	let reportUsed = $state(false);

	let draftTitle = $state('');
	let draftBody = $state('');
	let draftFiles = $state<File[]>([]);
	let photosReady = $state(Promise.resolve());
	let draftFields = $state<Record<string, unknown>>({});
	let draftTags = $state<string[]>([]);
	let tagInput = $state<TagInput>();
	let fieldErrors = $state<Record<string, string>>({});
	let editErrors = $state<{ title?: boolean; body?: boolean }>({});
	/** The edit came back from a saved draft: its note shows. */
	let editRestored = $state(false);

	const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);

	/** Daftar's quiet text buttons under a post. */
	const act =
		'h-8 gap-1.5 rounded-[7px] px-2.5 text-[13px] text-muted-foreground hover:text-foreground';

	// ── The edit's draft, kept while it differs from the post as it is now.
	const editBox = $derived(draftBox.edit(post));

	/** The post as it is, in the edit draft's terms. */
	function current(): EditDraft {
		return reply
			? { title: null, body: post.body.body, fields: null }
			: {
					title: thread.body.title,
					body: thread.body.body,
					fields: thread.body.fields,
					tags: [...thread.body.tags]
				};
	}

	/** The member's saved edit of this post, when it still changes something. */
	function savedEdit(): EditDraft | null {
		const d = me && editBox ? loadEditDraft(me, editBox) : null;
		return d && !sameEdit(d, current()) ? d : null;
	}

	function fill(from: EditDraft): void {
		draftTitle = from.title ?? '';
		draftBody = from.body;
		draftFiles = [];
		draftFields = { ...from.fields };
		draftTags = [...(from.tags ?? thread.body.tags)];
		tagInput?.clear();
		fieldErrors = {};
		editErrors = {};
	}

	/** Writes the edit's draft (none when it changes nothing). */
	function persistEdit(): void {
		if (!editing || !me || !editBox || me !== post.owner) return;
		const d: EditDraft = reply
			? { title: null, body: draftBody, fields: null }
			: {
					title: draftTitle,
					body: draftBody,
					fields: $state.snapshot(draftFields),
					tags: [...draftTags]
				};
		saveDraft(me, editBox, sameEdit(d, current()) ? null : d);
	}

	const editTimer = draftTimer(persistEdit);
	onDestroy(editTimer.flush);
	$effect(() => {
		if (!editing) return;
		// a change saves once typing pauses
		void [draftTitle, draftBody, JSON.stringify(draftFields), JSON.stringify(draftTags)];
		editTimer.schedule();
	});

	/** Saved, cancelled or discarded: the edit's draft goes. */
	function dropEdit(): void {
		editTimer.cancel();
		if (me && editBox) dropDraft(me, editBox);
		editRestored = false;
	}

	function startEdit(): void {
		const d = savedEdit();
		fill(d ?? current());
		editRestored = d !== null;
		wikiEditing = false;
		editing = true;
	}

	/** Opens the editor on the wiki's text as it is (no draft is kept of someone else's post). */
	function startWikiEdit(): void {
		fill(current());
		editRestored = false;
		wikiEditing = true;
		editing = true;
	}

	function cancelEdit(): void {
		dropEdit();
		editing = false;
		wikiEditing = false;
	}

	function discardEdit(): void {
		dropEdit();
		fill(current());
	}

	/** Saves a wiki edit: the text only (editWiki), recorded under the editor's name. */
	async function saveWikiEdit(): Promise<void> {
		editErrors = draftBody.trim() ? {} : { body: true };
		if (editErrors.body) return;
		busy = true;
		await photosReady; // photos picked a moment ago are still being shrunk
		try {
			const failed = await editWiki(thread, draftBody, draftFiles);
			editing = false;
			wikiEditing = false;
			toast.success($_('wiki.edit_saved'));
			if (failed.length)
				toast.error(
					$_('post.uploads_failed', { values: { names: fileList(failed, i18n.locale) } }),
					{ description: $_('post.uploads_failed_hint') }
				);
		} catch (e) {
			if (e instanceof AutomodBlockedError) toast.error($_('automod.edit_blocked'));
			else toast.error($_('wiki.edit_failed'), { description: errorText(e) });
		} finally {
			busy = false;
		}
	}

	async function toggleWiki(): Promise<void> {
		const on = !isWiki;
		busy = true;
		try {
			await setWiki(thread, on);
			toast.success($_(on ? 'wiki.made' : 'wiki.unmade'));
		} catch (e) {
			toast.error($_('wiki.toggle_failed'), { description: errorText(e) });
		} finally {
			busy = false;
		}
	}

	async function saveEdit(): Promise<void> {
		if (busy) return;
		if (wikiEditing) return saveWikiEdit();
		tagInput?.flush(); // a tag typed and not yet added counts
		const errs: { title?: boolean; body?: boolean } = {};
		if (!reply && !draftTitle.trim()) errs.title = true;
		if (!draftBody.trim()) errs.body = true;
		let fields: Record<string, unknown> | undefined;
		if (!reply && postType?.fields.length) {
			const clean = cleanFields(postType.fields, draftFields);
			fieldErrors = clean.errors;
			fields = clean.values;
		}
		editErrors = errs;
		if (errs.title || errs.body || Object.keys(fieldErrors).length) return;

		busy = true;
		editTimer.flush(); // the latest text is kept should the save fail (or the session end)
		await photosReady; // photos picked a moment ago are still being shrunk
		try {
			// tags only when they changed: a body-only edit never rewrites an old stored tag
			const tags = reply ? undefined : changedTags(thread.body.tags, draftTags);
			const changes = reply
				? { body: draftBody }
				: {
						title: draftTitle,
						body: draftBody,
						...(fields ? { fields } : {}),
						...(tags ? { tags } : {})
					};
			const failed = await editPostWithUploads(post, changes, draftFiles);
			dropEdit();
			editing = false;
			toast.success($_('post.edit_saved'));
			if (failed.length)
				toast.error(
					$_('post.uploads_failed', { values: { names: fileList(failed, i18n.locale) } }),
					{
						description: $_('post.uploads_failed_hint')
					}
				);
		} catch (e) {
			// a blocked word: the post keeps its text, the editor its draft
			if (e instanceof AutomodBlockedError) toast.error($_('automod.edit_blocked'));
			else toast.error($_('post.edit_failed'), { description: errorText(e) });
		} finally {
			busy = false;
		}
	}

	async function doDelete(): Promise<void> {
		busy = true;
		try {
			await softDeletePost(post);
			confirmDelete = false;
			toast.success($_('post.deleted_done'));
		} catch (e) {
			toast.error($_('post.delete_failed'), { description: errorText(e) });
		} finally {
			busy = false;
		}
	}

	async function toggleSaved(): Promise<void> {
		const now = saved;
		if (!me || now === null || savingWant !== null) return;
		const want = !now;
		savingWant = want;
		try {
			await setSaved(me, post, want);
			// refresh() may hand back a fetch that started before the write: then fetch once more.
			await savedKeys?.refresh();
			if (savedKeys?.data && savedKeys.data.has(saveKey) !== want) await savedKeys.refresh();
			toast.success($_(want ? 'post.bookmark_added' : 'post.bookmark_removed'));
		} catch (e) {
			if (needsForumUpdate(e)) {
				// the forum predates saved posts: say so once, quietly, and hide the toggles
				saveRefused = true;
				toast($_('upgrade.needed'), { description: $_('upgrade.needed_hint') });
			} else toast.error($_('post.bookmark_failed'), { description: errorText(e) });
		} finally {
			savingWant = null;
		}
	}

	async function toggleAccept(): Promise<void> {
		if (!reply) return;
		busy = true;
		try {
			await acceptAnswer(thread, accepted ? null : reply);
			toast.success($_(accepted ? 'post.unaccepted_done' : 'post.accepted_done'));
		} catch (e) {
			toast.error($_('post.accept_failed'), { description: errorText(e) });
		} finally {
			busy = false;
		}
	}
</script>

{#if session.user}
	<div class="flex flex-wrap items-center gap-1">
		{#if acceptable}
			<Button
				variant="ghost"
				size="sm"
				class={accepted
					? `${act} bg-success/10 text-success hover:bg-success/15 hover:text-success`
					: act}
				onclick={toggleAccept}
				disabled={busy}
				aria-pressed={accepted}
				title={$_(accepted ? 'post.unaccept' : 'post.accept')}
			>
				{#if accepted}
					<CircleCheckBigIcon />
				{:else}
					<CircleCheckIcon />
				{/if}
				<span class="hidden sm:inline">{$_(accepted ? 'post.accepted' : 'post.accept')}</span>
			</Button>
		{/if}

		{#if canWrite && !deleted && onquote}
			<Button
				variant="ghost"
				size="sm"
				class={act}
				onclick={() => onquote?.(quoteMarkdown(post.body.body))}
				title={$_('post.quote')}
				aria-label={$_('post.quote')}
			>
				<QuoteIcon />
				<span class="hidden sm:inline">{$_('post.quote')}</span>
			</Button>
		{/if}
		{#if canWrite && !deleted && (onquote || onreply)}
			<Button
				variant="ghost"
				size="sm"
				class={act}
				onclick={() => (onreply ? onreply() : onquote?.(''))}
				title={$_('post.reply')}
				aria-label={$_('post.reply')}
			>
				<ReplyIcon class="rtl:-scale-x-100" />
				<span class="hidden sm:inline">{$_('post.reply')}</span>
			</Button>
		{/if}

		{#if canSave}
			<Button
				variant="ghost"
				size="icon-sm"
				class={cn(
					'size-8 rounded-[7px] text-muted-foreground hover:text-foreground',
					saved && 'text-primary hover:text-primary'
				)}
				onclick={toggleSaved}
				disabled={saved === null}
				aria-pressed={saved ?? false}
				aria-disabled={savingWant !== null || undefined}
				aria-label={$_('post.bookmark')}
				title={$_(saved ? 'post.bookmark_remove_hint' : 'post.bookmark_add_hint')}
				data-testid="bookmark"
			>
				<BookmarkIcon class={saved ? 'fill-current' : undefined} />
			</Button>
		{/if}

		{#if canEdit || canDelete || canReport || canWikiEdit || canMarkWiki || wikiNeedsUpdate || canAddToSeries || seriesNeedsUpdate}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger>
					{#snippet child({ props })}
						<Button
							{...props}
							variant="ghost"
							size="icon-sm"
							class="size-8 rounded-[7px] text-muted-foreground hover:text-foreground"
							aria-label={$_('post.more_actions')}
							title={$_('post.more_actions')}
						>
							<EllipsisIcon />
						</Button>
					{/snippet}
				</DropdownMenu.Trigger>
				<DropdownMenu.Content align="end" class="w-48">
					{#if canEdit}
						<DropdownMenu.Item onSelect={startEdit}>
							<PencilIcon />
							{$_('common.edit')}
							{#if !editing && savedEdit()}
								<span class="ms-auto text-xs text-muted-foreground">{$_('post.draft_badge')}</span>
							{/if}
						</DropdownMenu.Item>
					{/if}
					{#if canWikiEdit}
						<DropdownMenu.Item onSelect={startWikiEdit}>
							<PencilIcon />
							{$_('wiki.edit')}
						</DropdownMenu.Item>
					{/if}
					{#if canMarkWiki}
						<DropdownMenu.Item onSelect={toggleWiki} disabled={busy}>
							<NotebookPenIcon />
							{$_(isWiki ? 'wiki.unmake' : 'wiki.make')}
						</DropdownMenu.Item>
					{:else if wikiNeedsUpdate}
						<DropdownMenu.Item disabled class="items-start">
							<NotebookPenIcon class="mt-0.5" />
							<span class="flex min-w-0 flex-col gap-0.5">
								{$_('wiki.make')}
								<span class="text-xs text-muted-foreground">{$_('wiki.needs_update')}</span>
							</span>
						</DropdownMenu.Item>
					{/if}
					{#if canAddToSeries}
						<DropdownMenu.Item
							onSelect={() => {
								seriesUsed = true;
								addingToSeries = true;
							}}
						>
							<LibraryBigIcon />
							{$_('series.add')}
						</DropdownMenu.Item>
					{:else if seriesNeedsUpdate}
						<DropdownMenu.Item disabled class="items-start">
							<LibraryBigIcon class="mt-0.5" />
							<span class="flex min-w-0 flex-col gap-0.5">
								{$_('series.add')}
								<span class="text-xs text-muted-foreground">{$_('series.needs_update')}</span>
							</span>
						</DropdownMenu.Item>
					{/if}
					{#if canDelete}
						<DropdownMenu.Item
							variant="destructive"
							onSelect={() => {
								deleteUsed = true;
								confirmDelete = true;
							}}
						>
							<TrashIcon />
							{$_('common.delete')}
						</DropdownMenu.Item>
					{/if}
					{#if canReport}
						<DropdownMenu.Item
							onSelect={() => {
								reportUsed = true;
								reporting = true;
							}}
						>
							<FlagIcon />
							{$_('post.report')}
						</DropdownMenu.Item>
					{/if}
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/if}
	</div>

	{#if editing}
		<form
			class="mt-3 flex w-full flex-col gap-3"
			onsubmit={(e) => {
				e.preventDefault();
				void saveEdit();
			}}
		>
			{#if wikiEditing}
				<p class="text-sm text-muted-foreground">{$_('wiki.edit_hint')}</p>
			{/if}
			{#if !reply && !wikiEditing}
				<div class="flex flex-col gap-1.5">
					<Label for="{uid}-title">{$_('post.title')}</Label>
					<Input
						id="{uid}-title"
						bind:value={draftTitle}
						maxlength={MAX_TITLE_LENGTH}
						aria-invalid={editErrors.title ? true : undefined}
						disabled={busy}
						dir="auto"
					/>
					{#if editErrors.title}
						<p class="text-xs text-destructive">{$_('post.title_required')}</p>
					{/if}
				</div>
			{/if}
			<Editor
				bind:value={draftBody}
				bind:files={draftFiles}
				bind:ready={photosReady}
				toolbar={reply ? 'basic' : 'full'}
				label={$_('post.body')}
				disabled={busy}
				invalid={!!editErrors.body}
				onsubmit={saveEdit}
				post={post.ref}
			/>
			{#if editErrors.body}
				<p class="text-xs text-destructive">{$_('post.body_required')}</p>
			{/if}
			{#if !reply && !wikiEditing && postType?.fields.length}
				<CustomFieldsInput
					fields={postType.fields}
					bind:values={draftFields}
					errors={fieldErrors}
					disabled={busy}
				/>
			{/if}
			{#if !reply && !wikiEditing}
				<div class="flex flex-col gap-1.5">
					<Label for="{uid}-tags">{$_('post.tags')}</Label>
					<TagInput id="{uid}-tags" bind:this={tagInput} bind:tags={draftTags} disabled={busy} />
				</div>
			{/if}
			<div class="flex flex-wrap items-center justify-end gap-2">
				{#if editRestored}
					<DraftNote class="me-auto" ondiscard={discardEdit} disabled={busy} />
				{/if}
				<Button variant="ghost" onclick={cancelEdit} disabled={busy}>
					{$_('common.cancel')}
				</Button>
				<Button type="submit" disabled={busy}>{$_('common.save')}</Button>
			</div>
		</form>
	{/if}

	{#if deleteUsed && (canDelete || confirmDelete)}
		<Dialog.Root bind:open={confirmDelete}>
			<Dialog.Content class="sm:max-w-sm">
				<Dialog.Header>
					<Dialog.Title
						>{$_(reply ? 'post.delete_reply_title' : 'post.delete_thread_title')}</Dialog.Title
					>
					<Dialog.Description>{$_('post.delete_confirm')}</Dialog.Description>
				</Dialog.Header>
				<Dialog.Footer>
					<Button variant="outline" onclick={() => (confirmDelete = false)} disabled={busy}>
						{$_('common.cancel')}
					</Button>
					<Button variant="destructive" onclick={doDelete} disabled={busy}>
						{$_('common.delete')}
					</Button>
				</Dialog.Footer>
			</Dialog.Content>
		</Dialog.Root>
	{/if}

	{#if reportUsed && (canReport || reporting)}
		<ReportDialog {post} bind:open={reporting} />
	{/if}

	{#if seriesUsed && (canAddToSeries || addingToSeries)}
		<AddToSeriesDialog {thread} bind:open={addingToSeries} />
	{/if}
{/if}
