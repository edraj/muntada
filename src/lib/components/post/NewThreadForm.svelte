<!--
  New-thread form: category (only those you may post in), post type (a select, limited by the category),
  title (with the similar threads under it: SimilarThreads), body (Editor with image uploads), the
  post type's custom fields, tags, an optional poll (features.polls) and an optional event
  (features.events: EventEditor, times in the author's zone). On success it goes to the thread; failed uploads are named in a toast.
  What the member writes is kept as a draft in this browser, per category the form was opened
  for (src/lib/state/drafts.ts): saved as typing pauses, restored as the form mounts (its
  category and post type too, when still offered; a note offers to discard it), dropped once
  posted, on Cancel or on Discard. Queued images are not kept.
  Props: category? (initially selected category key, e.g. from /new?category=).
-->
<script lang="ts" module>
	type ChordEvent = Pick<
		KeyboardEvent,
		'key' | 'ctrlKey' | 'metaKey' | 'defaultPrevented' | 'isComposing'
	>;

	/**
	 * True when a keydown should post the thread: Ctrl+Enter or Cmd+Enter, not already handled
	 * (the editor consumes the chord itself; skipping it avoids a double submit) and not
	 * confirming an IME composition.
	 */
	export function submitChord(e: ChordEvent): boolean {
		return e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.defaultPrevented && !e.isComposing;
	}
</script>

<script lang="ts">
	import { goto } from '$app/navigation';
	import { onDestroy, untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import Editor from '$lib/components/editor/Editor.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { pickText } from '$lib/format';
	import { fileList } from '$lib/forum/media';
	import {
		cleanFields,
		cleanPoll,
		createThread,
		MAX_TITLE_LENGTH,
		type PollErrors
	} from '$lib/forum/posting';
	import { i18n } from '$lib/i18n';
	import { threadUrl } from '$lib/model/paths';
	import {
		eventErrors,
		storedEvent,
		type EventFieldError,
		type EventInput
	} from '$lib/model/event';
	import type { Category, Poll } from '$lib/model/types';
	import { href } from '$lib/nav';
	import {
		draftBox,
		draftTimer,
		dropDraft,
		loadThreadDraft,
		saveDraft,
		threadDraftEmpty,
		type ThreadDraft
	} from '$lib/state/drafts';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import CustomFieldsInput from './CustomFieldsInput.svelte';
	import DraftNote from './DraftNote.svelte';
	import EventEditor from './EventEditor.svelte';
	import PollEditor from './PollEditor.svelte';
	import SimilarThreads from './SimilarThreads.svelte';
	import TagInput from './TagInput.svelte';

	interface Props {
		category?: string;
	}

	let { category }: Props = $props();

	const uid = $props.id();

	const selectClass =
		'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30';

	const postable = $derived(forum.visibleCategories().filter((c) => session.access.canStart(c)));

	// The member's draft for the category the form was opened for (the page keys the form on it).
	const owner = untrack(() => session.user?.shortname ?? null);
	const box = draftBox.thread(untrack(() => category) ?? '');
	const saved = owner ? loadThreadDraft(owner, box) : null;

	let catKey = $state('');
	let typeKey = $state(saved?.type ?? '');
	let title = $state(saved?.title ?? '');
	let body = $state(saved?.body ?? '');
	let files = $state<File[]>([]);
	let photosReady = $state(Promise.resolve());
	let fields = $state<Record<string, unknown>>(saved?.fields ?? {});
	let tags = $state<string[]>(saved?.tags ?? []);
	let tagInput = $state<TagInput>();
	let poll = $state<Poll | null>(saved?.poll ?? null);
	let event = $state<EventInput | null>(saved?.event ?? null);
	let busy = $state(false);
	/** The restored draft's note shows. */
	let restored = $state(saved !== null);
	/** Posted or cancelled: nothing more is saved. */
	let done = false;

	let errors = $state<{ category?: boolean; title?: boolean; body?: boolean }>({});
	let fieldErrors = $state<Record<string, string>>({});
	let pollErrors = $state<PollErrors>({});
	let eventErrs = $state<Partial<Record<EventFieldError, string>>>({});

	// Preselect the draft's category, else the requested one (or the only one) once the
	// categories are known.
	$effect(() => {
		const list = postable;
		const wanted = [saved?.category, category];
		untrack(() => {
			if (catKey && list.some((c) => c.key === catKey)) return;
			catKey =
				wanted.map((k) => list.find((c) => c.key === k)?.key).find(Boolean) ??
				(list.length === 1 ? list[0].key : '');
		});
	});

	function snapshot(): ThreadDraft {
		return {
			category: catKey,
			type: typeKey,
			title,
			body,
			tags: [...tags],
			fields: $state.snapshot(fields),
			poll: $state.snapshot(poll),
			event: $state.snapshot(event)
		};
	}

	/** Writes the draft (none when the form holds nothing worth keeping). */
	function persist(): void {
		if (done || !owner || session.user?.shortname !== owner) return;
		const draft = snapshot();
		saveDraft(owner, box, threadDraftEmpty(draft) ? null : draft);
	}

	const timer = draftTimer(persist);
	onDestroy(timer.flush);
	let primed = false;
	$effect(() => {
		JSON.stringify(snapshot()); // what the draft holds: a change saves it once typing pauses
		if (primed) timer.schedule();
		primed = true;
	});

	/** Posted or cancelled: the draft goes, and nothing saves it again. */
	function finish(): void {
		done = true;
		timer.cancel();
		if (owner) dropDraft(owner, box);
	}

	/** Cancel leaves the form, and its draft goes (not on a click that opens a new tab). */
	function cancel(e: MouseEvent): void {
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		finish();
	}

	function discard(): void {
		timer.cancel();
		if (owner) dropDraft(owner, box);
		typeKey = '';
		title = '';
		body = '';
		files = [];
		fields = {};
		tags = [];
		tagInput?.clear();
		poll = null;
		event = null;
		errors = {};
		fieldErrors = {};
		pollErrors = {};
		eventErrs = {};
		restored = false;
	}

	const cat = $derived<Category | undefined>(postable.find((c) => c.key === catKey));
	const types = $derived(cat ? forum.postTypesFor(cat) : []);
	const postType = $derived(types.find((t) => t.key === typeKey) ?? types[0]);
	const pollsOn = $derived(forum.settings?.features.polls !== false);
	const eventsOn = $derived(forum.settings?.features.events === true);

	// Ctrl/Cmd+Enter posts from any field (submitChord decides).
	function onFormKey(e: KeyboardEvent): void {
		if (!submitChord(e)) return;
		e.preventDefault();
		void submit();
	}

	function label(c: Category): string {
		const name = pickText(c.name, i18n.locale) || c.key;
		return c.parent ? `— ${name}` : name;
	}

	async function submit(e?: SubmitEvent): Promise<void> {
		e?.preventDefault();
		if (busy) return;
		tagInput?.flush();

		const errs: typeof errors = {};
		if (!cat || !postType) errs.category = true;
		if (!title.trim()) errs.title = true;
		if (!body.trim()) errs.body = true;
		const cleaned = cleanFields(postType?.fields ?? [], fields);
		const cleanedPoll = pollsOn && poll ? cleanPoll(poll) : null;
		const withEvent = eventsOn && event ? $state.snapshot(event) : null;
		errors = errs;
		fieldErrors = cleaned.errors;
		pollErrors = cleanedPoll?.errors ?? {};
		eventErrs = withEvent ? eventErrors(withEvent) : {};
		if (
			Object.keys(errs).length ||
			Object.keys(cleaned.errors).length ||
			Object.keys(pollErrors).length ||
			Object.keys(eventErrs).length ||
			!cat ||
			!postType
		) {
			toast.error($_('post.fix_errors'));
			return;
		}

		busy = true;
		timer.flush(); // the latest text is kept should the post fail (or the session end)
		await photosReady; // photos picked a moment ago are still being shrunk
		try {
			const { post, failedUploads, waiting } = await createThread(
				{
					category: cat,
					postType,
					title,
					body,
					tags,
					fields: cleaned.values,
					poll: cleanedPoll?.poll ?? null,
					event: withEvent ? storedEvent(withEvent) : null
				},
				files
			);
			finish();
			if (failedUploads.length)
				toast.error(
					$_('post.uploads_failed', { values: { names: fileList(failedUploads, i18n.locale) } }),
					{ description: $_('post.uploads_failed_hint') }
				);
			else if (!waiting) toast.success($_('post.thread_created'));
			if (waiting) {
				// it waits for review: its category's page lists it for its author
				toast.success($_('queue.thread_waiting'));
				await goto(href(`/c/${encodeURIComponent(post.category)}`));
			} else await goto(href(threadUrl(post) as `/${string}`));
		} catch (err) {
			toast.error($_('post.create_failed'), {
				description: err instanceof Error ? err.message : undefined
			});
		} finally {
			busy = false;
		}
	}
</script>

<!-- the chord bubbles up from the fields inside; the form itself is not a control -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form class="flex flex-col gap-5" onsubmit={submit} onkeydown={onFormKey} novalidate>
	{#if restored}
		<DraftNote ondiscard={discard} disabled={busy} />
	{/if}
	<div class="grid gap-4 sm:grid-cols-2">
		<div class="flex flex-col gap-1.5">
			<Label for="{uid}-cat">{$_('post.category')}</Label>
			<select
				id="{uid}-cat"
				bind:value={catKey}
				disabled={busy}
				aria-invalid={errors.category ? true : undefined}
				class={selectClass}
			>
				<option value="">{$_('post.category_choose')}</option>
				{#each postable as c (c.key)}
					<option value={c.key}>{label(c)}</option>
				{/each}
			</select>
			{#if errors.category}
				<p class="text-xs text-destructive">{$_('post.category_required')}</p>
			{/if}
		</div>

		{#if types.length > 1}
			<div class="flex flex-col gap-1.5">
				<Label for="{uid}-type">{$_('post.post_type')}</Label>
				<select
					id="{uid}-type"
					value={postType?.key}
					onchange={(e) => (typeKey = e.currentTarget.value)}
					disabled={busy}
					class={selectClass}
				>
					{#each types as t (t.key)}
						<option value={t.key}>{pickText(t.label, i18n.locale) || t.key}</option>
					{/each}
				</select>
			</div>
		{:else if postType}
			<div class="flex flex-col gap-1.5">
				<span class="text-sm font-medium">{$_('post.post_type')}</span>
				<span class="flex h-8 items-center text-sm text-muted-foreground">
					{pickText(postType.label, i18n.locale) || postType.key}
				</span>
			</div>
		{/if}
	</div>

	<div class="flex flex-col gap-1.5">
		<Label for="{uid}-title">{$_('post.title')}</Label>
		<Input
			id="{uid}-title"
			bind:value={title}
			maxlength={MAX_TITLE_LENGTH}
			placeholder={$_('post.title_placeholder')}
			disabled={busy}
			aria-invalid={errors.title ? true : undefined}
			dir="auto"
		/>
		{#if errors.title}
			<p class="text-xs text-destructive">{$_('post.title_required')}</p>
		{/if}
		<SimilarThreads {title} category={cat} />
	</div>

	<div class="flex min-w-0 flex-col gap-5">
		<div class="flex flex-col gap-1.5">
			<span class="text-sm font-medium" aria-hidden="true">{$_('post.body')}</span>
			<Editor
				bind:value={body}
				bind:files
				bind:ready={photosReady}
				toolbar="full"
				label={$_('post.body')}
				placeholder={$_('post.body_placeholder')}
				disabled={busy}
				invalid={!!errors.body}
				rows={10}
				onsubmit={() => submit()}
			/>
			{#if errors.body}
				<p class="text-xs text-destructive">{$_('post.body_required')}</p>
			{/if}
		</div>

		{#if postType?.fields.length}
			<CustomFieldsInput
				fields={postType.fields}
				bind:values={fields}
				errors={fieldErrors}
				disabled={busy}
			/>
		{/if}

		<div class="flex flex-col gap-1.5">
			<Label for="{uid}-tags">{$_('post.tags')}</Label>
			<TagInput id="{uid}-tags" bind:this={tagInput} bind:tags disabled={busy} />
		</div>

		{#if pollsOn}
			<PollEditor bind:poll errors={pollErrors} disabled={busy} />
		{/if}

		{#if eventsOn}
			<EventEditor bind:event errors={eventErrs} disabled={busy} />
		{/if}
	</div>

	<div class="flex items-center justify-end gap-2 border-t border-border pt-4">
		<span class="me-auto hidden text-xs text-muted-foreground sm:inline">
			{$_('post.submit_shortcut')}
		</span>
		<Button
			variant="ghost"
			href={href(cat ? `/c/${encodeURIComponent(cat.key)}` : '/')}
			onclick={cancel}
			disabled={busy}
		>
			{$_('common.cancel')}
		</Button>
		<Button type="submit" disabled={busy}>
			{busy ? $_('post.posting') : $_('post.create_submit')}
		</Button>
	</div>
</form>
