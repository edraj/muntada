<!--
  One of the member's scheduled threads on its Scheduled page (feature 13): title, category, when
  it publishes (or why the forum could not publish it), a short excerpt, and what the author may
  do: change the time (5 minutes to 90 days ahead), edit its title, text (with pictures) and
  tags, publish it now, or delete it (asked first).
  Props: item (forum/scheduled.ts ScheduledThread), onchange (after a write: the list refetches).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CalendarClockIcon from '@lucide/svelte/icons/calendar-clock';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import SendIcon from '@lucide/svelte/icons/send';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import Editor from '$lib/components/editor/Editor.svelte';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { formatDateTime, formatRelative } from '$lib/format';
	import { fileList } from '$lib/forum/media';
	import { MAX_TITLE_LENGTH } from '$lib/forum/posting';
	import {
		SCHEDULE_MAX_MS,
		SCHEDULE_MIN_MS,
		deleteScheduled,
		editScheduled,
		fromLocalInput,
		localInputValue,
		publishNow,
		reschedule,
		scheduleError,
		type ScheduleError,
		type ScheduledThread
	} from '$lib/forum/scheduled';
	import { i18n } from '$lib/i18n';
	import { excerpt } from '$lib/markdown';
	import { forum } from '$lib/state/forum.svelte';
	import TagInput from './TagInput.svelte';

	let { item, onchange }: { item: ScheduledThread; onchange?: () => void } = $props();

	const uid = $props.id();

	type Mode = 'view' | 'time' | 'edit';
	let mode = $state<Mode>('view');
	let busy = $state(false);
	let confirmDelete = $state(false);

	// change the time
	let when = $state('');
	let whenErr = $state<ScheduleError | null>(null);
	// edit
	let title = $state('');
	let body = $state('');
	let tags = $state<string[]>([]);
	let files = $state<File[]>([]);
	let photosReady = $state(Promise.resolve());
	let tagInput = $state<TagInput>();
	let editErr = $state<{ title?: boolean; body?: boolean }>({});

	function openTime(): void {
		const soonest = Date.now() + SCHEDULE_MIN_MS;
		when = localInputValue(new Date(Math.max(item.publishAt.getTime(), soonest)));
		whenErr = null;
		mode = 'time';
	}

	function openEdit(): void {
		title = item.title;
		body = item.body;
		tags = [...item.tags];
		files = [];
		editErr = {};
		mode = 'edit';
	}

	async function act(what: () => Promise<void>, ok: string, fail: string): Promise<boolean> {
		if (busy) return false;
		busy = true;
		try {
			await what();
			toast.success($_(ok));
			onchange?.();
			return true;
		} catch (e) {
			toast.error($_(fail), { description: e instanceof Error ? e.message : undefined });
			return false;
		} finally {
			busy = false;
		}
	}

	async function saveTime(e?: SubmitEvent): Promise<void> {
		e?.preventDefault();
		const at = fromLocalInput(when);
		whenErr = scheduleError(at);
		if (whenErr || !at) return;
		if (await act(() => reschedule(item, at), 'scheduled.time_saved', 'scheduled.save_failed'))
			mode = 'view';
	}

	async function saveEdit(e?: SubmitEvent): Promise<void> {
		e?.preventDefault();
		tagInput?.flush();
		editErr = { title: !title.trim() || undefined, body: !body.trim() || undefined };
		if (editErr.title || editErr.body) return;
		await photosReady;
		let failed: string[] = [];
		const done = await act(
			async () => {
				failed = await editScheduled(item, { title, body, tags }, files);
			},
			'scheduled.edit_saved',
			'scheduled.save_failed'
		);
		if (!done) return;
		if (failed.length)
			toast.error($_('post.uploads_failed', { values: { names: fileList(failed, i18n.locale) } }), {
				description: $_('post.uploads_failed_hint')
			});
		mode = 'view';
	}

	const publish = () =>
		act(() => publishNow(item), 'scheduled.publishing', 'scheduled.save_failed');

	async function remove(): Promise<void> {
		if (await act(() => deleteScheduled(item), 'scheduled.deleted', 'scheduled.delete_failed'))
			confirmDelete = false;
	}

	const minAt = $derived(
		mode === 'time' ? localInputValue(new Date(Date.now() + SCHEDULE_MIN_MS)) : ''
	);
	const maxAt = $derived(
		mode === 'time' ? localInputValue(new Date(Date.now() + SCHEDULE_MAX_MS)) : ''
	);
</script>

<li class="flex flex-col gap-2 border-b border-border px-1 py-3" data-testid="scheduled-row">
	<div class="flex min-w-0 flex-col gap-1">
		<p class="font-medium text-foreground" dir="auto">
			<bdi>{item.title || $_('front.untitled_thread')}</bdi>
		</p>
		<div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
			<CategoryChip category={forum.category(item.category) ?? item.category} size="sm" />
			{#if item.failed}
				<span
					class="inline-flex items-center gap-1 text-destructive"
					data-testid="scheduled-failed"
				>
					<TriangleAlertIcon class="size-3.5" aria-hidden="true" />
					{$_('scheduled.failed_label')}: {$_(`scheduled.refusal_${item.failed}`)}
				</span>
			{:else}
				<span class="inline-flex items-center gap-1">
					<CalendarClockIcon class="size-3.5" aria-hidden="true" />
					<time
						class="tabular-nums"
						datetime={item.publishAt.toISOString()}
						title={formatRelative(item.publishAt, i18n.locale)}
						data-testid="scheduled-when"
					>
						{$_('scheduled.publishes_at', {
							values: { when: formatDateTime(item.publishAt, i18n.locale) }
						})}
					</time>
				</span>
			{/if}
		</div>
		{#if mode !== 'edit' && item.body}
			<p class="line-clamp-2 text-sm break-words text-muted-foreground" dir="auto">
				{excerpt(item.body, 160)}
			</p>
		{/if}
	</div>

	{#if mode === 'time'}
		<form class="flex flex-wrap items-end gap-2" onsubmit={saveTime} novalidate>
			<div class="flex flex-col gap-1.5">
				<Label for="{uid}-when">{$_('scheduled.later_time')}</Label>
				<Input
					id="{uid}-when"
					type="datetime-local"
					class="w-auto"
					bind:value={when}
					min={minAt}
					max={maxAt}
					disabled={busy}
					aria-invalid={whenErr ? true : undefined}
				/>
			</div>
			<Button type="submit" size="sm" disabled={busy}>{$_('common.save')}</Button>
			<Button variant="ghost" size="sm" disabled={busy} onclick={() => (mode = 'view')}>
				{$_('common.cancel')}
			</Button>
			{#if whenErr}
				<p class="basis-full text-xs text-destructive" role="alert">
					{$_(`scheduled.err_${whenErr}`)}
				</p>
			{/if}
		</form>
	{:else if mode === 'edit'}
		<form class="flex flex-col gap-3" onsubmit={saveEdit} novalidate>
			<div class="flex flex-col gap-1.5">
				<Label for="{uid}-title">{$_('post.title')}</Label>
				<Input
					id="{uid}-title"
					bind:value={title}
					maxlength={MAX_TITLE_LENGTH}
					disabled={busy}
					aria-invalid={editErr.title ? true : undefined}
					dir="auto"
				/>
			</div>
			<Editor
				bind:value={body}
				bind:files
				bind:ready={photosReady}
				toolbar="full"
				label={$_('post.body')}
				disabled={busy}
				invalid={!!editErr.body}
				rows={8}
				post={item.ref}
				onsubmit={() => saveEdit()}
			/>
			<div class="flex flex-col gap-1.5">
				<Label for="{uid}-tags">{$_('post.tags')}</Label>
				<TagInput id="{uid}-tags" bind:this={tagInput} bind:tags disabled={busy} />
			</div>
			<div class="flex justify-end gap-2">
				<Button variant="ghost" size="sm" disabled={busy} onclick={() => (mode = 'view')}>
					{$_('common.cancel')}
				</Button>
				<Button type="submit" size="sm" disabled={busy}>{$_('common.save')}</Button>
			</div>
		</form>
	{:else}
		<div class="flex flex-wrap gap-1">
			<Button variant="outline" size="sm" disabled={busy} onclick={openTime}>
				<CalendarClockIcon />
				{$_('scheduled.change_time')}
			</Button>
			<Button variant="outline" size="sm" disabled={busy} onclick={openEdit}>
				<PencilIcon />
				{$_('scheduled.edit')}
			</Button>
			<Button variant="outline" size="sm" disabled={busy} onclick={publish}>
				<SendIcon class="rtl:-scale-x-100" />
				{$_('scheduled.publish_now')}
			</Button>
			<Button
				variant="ghost"
				size="sm"
				class="text-destructive"
				disabled={busy}
				onclick={() => (confirmDelete = true)}
			>
				<Trash2Icon />
				{$_('scheduled.delete')}
			</Button>
		</div>
	{/if}
</li>

<Dialog.Root bind:open={confirmDelete}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>{$_('scheduled.delete_title')}</Dialog.Title>
			<Dialog.Description>{$_('scheduled.delete_desc')}</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="outline" disabled={busy} onclick={() => (confirmDelete = false)}>
				{$_('common.cancel')}
			</Button>
			<Button variant="destructive" disabled={busy} onclick={remove}>
				{$_('scheduled.delete')}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
