<!--
  A member's moderation panel, for staff only (built-in moderators and admins): the notes staff
  keep about the member (add one; delete your own) and the member's moderation history, one
  timeline of warnings, suspensions, bans, role changes, reviews and notes, newest first. Members
  never see it, and dmart refuses them the data in any case. Until "Update forum" has added the log
  and notes, it shows the update hint instead. Drawn on the member's profile page and in the
  admin users page's "History and notes" dialog.
  Above them (feature 7): whether the member is suspended, until when and why, and the actions
  on them: Warn (staff), Suspend or Lift suspension (admins only: moderators are told so). Those
  wait for their own "Update forum" marker.
  Props: user (shortname), name? (their display name, for the dialogs), framed? (true: its own
  card; false inside a dialog), onchange?(action) (after a warning, suspension or lift).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CirclePauseIcon from '@lucide/svelte/icons/circle-pause';
	import CirclePlayIcon from '@lucide/svelte/icons/circle-play';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import StickyNoteIcon from '@lucide/svelte/icons/sticky-note';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Label } from '$lib/components/ui/label';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { Textarea } from '$lib/components/ui/textarea';
	import { formatDateTime, formatRelative } from '$lib/format';
	import {
		HISTORY_MAX,
		NOTES_MAX,
		NOTE_MAX,
		addNote,
		cachedModLogState,
		deleteNote,
		listNotes,
		memberLog,
		type ModLogEntry,
		type ModNote
	} from '$lib/forum/modlog';
	import { i18n } from '$lib/i18n';
	import { SUB, modNotesPath } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { cached } from '$lib/state/cache.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { cachedSuspension, cachedSuspensionsState } from '$lib/forum/suspensions';
	import ModActionDialogs from './ModActionDialogs.svelte';
	import ModLogItem from './ModLogItem.svelte';

	let {
		user,
		name,
		framed = true,
		onchange
	}: {
		user: string;
		name?: string;
		framed?: boolean;
		onchange?: (action: 'warn' | 'suspend' | 'lift') => void;
	} = $props();

	const susState = $derived(cachedSuspensionsState());
	const susReady = $derived(susState.data === 'ready');
	const suspension = $derived(susReady ? cachedSuspension(user) : null);
	let dialogs = $state<ReturnType<typeof ModActionDialogs> | null>(null);
	const who = $derived({ shortname: user, displayname: name || user });

	const modState = $derived(cachedModLogState());
	const ready = $derived(modState.data === 'ready');
	const me = $derived(session.user?.shortname ?? null);

	type Item =
		{ kind: 'log'; at: Date; entry: ModLogEntry } | { kind: 'note'; at: Date; note: ModNote };
	const timeline = $derived.by(() => {
		const u = user;
		if (!ready || !u) return null;
		return cached(`modhistory:${u}`, [SUB.modlog, modNotesPath(u)], async () => {
			const [log, notes] = await Promise.all([memberLog(u), listNotes(u)]);
			const items: Item[] = [
				...log.map((entry) => ({ kind: 'log' as const, at: entry.at, entry })),
				...notes.map((note) => ({ kind: 'note' as const, at: note.at, note }))
			];
			items.sort((a, b) => b.at.getTime() - a.at.getTime());
			// either list read to its cap: older ones exist that this panel does not show
			return { items, capped: log.length >= HISTORY_MAX || notes.length >= NOTES_MAX };
		});
	});

	let draft = $state('');
	let saving = $state(false);
	let removing = $state<string | null>(null);

	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (saving) return;
		if (!draft.trim()) {
			toast.error($_('modlog.note_empty'));
			return;
		}
		saving = true;
		try {
			await addNote(user, draft);
			draft = '';
			toast.success($_('modlog.note_added'));
		} catch (err) {
			toast.error($_('modlog.note_failed'), {
				description: err instanceof Error ? err.message : undefined
			});
		} finally {
			saving = false;
		}
	}

	async function remove(n: ModNote): Promise<void> {
		if (removing) return;
		removing = n.shortname;
		try {
			await deleteNote(user, n.shortname);
			toast.success($_('modlog.note_deleted'));
		} catch (err) {
			toast.error($_('modlog.note_delete_failed'), {
				description: err instanceof Error ? err.message : undefined
			});
		} finally {
			removing = null;
		}
	}
</script>

<section
	class={cn('flex flex-col gap-4', framed && 'rounded-[10px] border border-border bg-card p-4')}
	aria-labelledby="member-mod-title"
	data-testid="member-mod-panel"
>
	<div class="flex flex-col gap-0.5">
		<h2 id="member-mod-title" class="flex items-center gap-2 text-base font-semibold">
			<ShieldIcon class="size-4" aria-hidden="true" />
			{$_('modlog.panel_title')}
		</h2>
		<p class="text-xs text-muted-foreground">{$_('modlog.panel_staff_only')}</p>
	</div>

	{#if susReady}
		{#if suspension?.data}
			{@const s = suspension.data}
			<p
				class="flex items-start gap-2 rounded-lg bg-destructive/10 p-2 text-sm break-words text-destructive"
				dir="auto"
				data-testid="suspension-status"
			>
				<CirclePauseIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
				<span>
					{s.until <= Date.now()
						? $_('suspensions.status_ended', {
								values: { date: formatDateTime(new Date(s.until), i18n.locale) }
							})
						: s.reason
							? $_('suspensions.status_line', {
									values: { date: formatDateTime(new Date(s.until), i18n.locale), reason: s.reason }
								})
							: $_('suspensions.status_line_no_reason', {
									values: { date: formatDateTime(new Date(s.until), i18n.locale) }
								})}
				</span>
			</p>
		{/if}
		<div class="flex flex-wrap items-center gap-2" data-testid="member-mod-actions">
			<Button size="sm" variant="outline" onclick={() => dialogs?.warn(who)}>
				<TriangleAlertIcon aria-hidden="true" />
				{$_('suspensions.warn')}
			</Button>
			{#if session.isAdmin}
				{#if suspension?.data}
					<Button size="sm" variant="outline" onclick={() => dialogs?.lift(who)}>
						<CirclePlayIcon aria-hidden="true" />
						{$_('suspensions.lift')}
					</Button>
				{:else}
					<Button size="sm" variant="outline" onclick={() => dialogs?.suspend(who)}>
						<CirclePauseIcon aria-hidden="true" />
						{$_('suspensions.suspend')}
					</Button>
				{/if}
			{:else}
				<span class="text-xs text-muted-foreground">{$_('suspensions.suspend_admins_only')}</span>
			{/if}
		</div>
		<ModActionDialogs bind:this={dialogs} ondone={(a) => onchange?.(a)} />
	{/if}

	{#if modState.data === 'needs_update'}
		<p
			class="flex items-start gap-2 text-sm text-muted-foreground"
			data-testid="modlog-needs-update"
		>
			<WrenchIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
			<span>
				{$_('modlog.needs_update')}
				{#if session.isAdmin}
					<a href={href('/setup')} class="text-primary underline-offset-4 hover:underline">
						{$_('modlog.needs_update_link')}
					</a>
				{/if}
			</span>
		</p>
	{:else if ready}
		<form class="flex flex-col gap-2" onsubmit={submit}>
			<Label for="mod-note-{user}">{$_('modlog.note_label')}</Label>
			<Textarea
				id="mod-note-{user}"
				bind:value={draft}
				rows={2}
				maxlength={NOTE_MAX}
				dir="auto"
				placeholder={$_('modlog.note_placeholder')}
				data-testid="mod-note-input"
			/>
			<div>
				<Button type="submit" size="sm" disabled={saving} aria-busy={saving || undefined}>
					<StickyNoteIcon aria-hidden="true" />
					{$_('modlog.note_add')}
				</Button>
			</div>
		</form>

		<div class="flex flex-col gap-2">
			<h3 class="text-sm font-semibold">{$_('modlog.history_title')}</h3>
			{#if timeline?.error && !timeline.data}
				<p class="text-sm text-destructive" role="alert">{$_('modlog.history_failed')}</p>
			{:else if !timeline?.data}
				<div class="flex flex-col gap-2" aria-busy="true">
					<Skeleton class="h-10 w-full" />
					<Skeleton class="h-10 w-2/3" />
				</div>
			{:else if timeline.data.items.length === 0}
				<p class="text-sm text-muted-foreground">{$_('modlog.history_empty')}</p>
			{:else}
				<ul class="m-0 flex list-none flex-col gap-3 p-0" data-testid="member-mod-history">
					{#each timeline.data.items as item (item.kind === 'log' ? `l${item.entry.shortname}` : `n${item.note.shortname}`)}
						<li class="border-b border-border pb-3 last:border-b-0 last:pb-0">
							{#if item.kind === 'log'}
								<ModLogItem entry={item.entry} member={false} />
							{:else}
								{@const n = item.note}
								<div class="flex flex-col gap-1 text-sm" data-testid="mod-note">
									<div class="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
										<StickyNoteIcon class="size-3.5" aria-hidden="true" />
										<span class="font-medium text-foreground">{$_('modlog.note')}</span>
										<span>{$_('modlog.by')}</span>
										<UserLink user={n.author} class="text-xs" />
										<span>·</span>
										<time datetime={n.at.toISOString()} title={formatDateTime(n.at, i18n.locale)}>
											{formatRelative(n.at, i18n.locale)}
										</time>
										{#if me && n.author === me}
											<Button
												variant="ghost"
												size="icon-sm"
												class="ms-auto"
												aria-label={$_('modlog.note_delete')}
												disabled={removing !== null}
												onclick={() => remove(n)}
												data-testid="mod-note-delete"
											>
												<Trash2Icon />
											</Button>
										{/if}
									</div>
									<p class="break-words whitespace-pre-wrap" dir="auto">{n.body}</p>
								</div>
							{/if}
						</li>
					{/each}
				</ul>
				{#if timeline.data.capped}
					<p class="text-xs text-muted-foreground" data-testid="member-mod-capped">
						{$_('modlog.history_capped', { values: { n: HISTORY_MAX } })}
					</p>
				{/if}
			{/if}
		</div>
	{/if}
</section>
