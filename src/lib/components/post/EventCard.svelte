<!--
  A thread's event (model/event.ts), above its opening post's text in every layout (PostBody):
  the date and time in the reader's own time with its zone, the organiser's time when their zone
  differs, where it is now (in 3 days, happening now, ended), the location and the online link;
  RSVP Going / Maybe / Can't go with the counts and who is going (one answer per member, changed
  or removed; closed once the thread is locked or the event ended; members who may interact in the
  category answer, everyone else sees the counts); Add to calendar (.ics) and Google Calendar.
  The author (or a moderator of the category) edits or removes the event here. Nothing when
  events are switched off.
  Props: thread.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CalendarIcon from '@lucide/svelte/icons/calendar';
	import CalendarPlusIcon from '@lucide/svelte/icons/calendar-plus';
	import CheckIcon from '@lucide/svelte/icons/check';
	import DownloadIcon from '@lucide/svelte/icons/download';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import LinkIcon from '@lucide/svelte/icons/link';
	import LockIcon from '@lucide/svelte/icons/lock';
	import MapPinIcon from '@lucide/svelte/icons/map-pin';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber, formatRelative } from '$lib/format';
	import {
		answers,
		clearRsvp,
		listRsvps,
		RSVP_ANSWERS,
		rsvpClosed,
		rsvpCounts,
		setRsvp,
		type RsvpAnswer
	} from '$lib/forum/events';
	import { setEvent } from '$lib/forum/posting';
	import { i18n } from '$lib/i18n';
	import { catOf } from '$lib/model/access';
	import {
		eventErrors,
		eventStatus,
		googleCalendarUrl,
		icsFile,
		icsFileName,
		storedEvent,
		type CalendarEntry,
		type EventFieldError,
		type EventInput
	} from '$lib/model/event';
	import { attachmentSubpath, threadUrl } from '$lib/model/paths';
	import type { Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import EventEditor from './EventEditor.svelte';
	import { eventTimes } from './eventTimes';

	let { thread }: { thread: Thread } = $props();

	const uid = $props.id();
	const MAX_GOING = 8;

	const e = $derived(forum.settings?.features.events === true ? thread.body.event : null);
	const subpath = $derived(attachmentSubpath(thread.ref));
	const rsvps = $derived(
		e ? cached(`rsvps:${subpath}`, [subpath], () => listRsvps(thread.ref)) : null
	);
	const all = $derived(rsvps?.data ?? []);
	const list = $derived(answers(all));
	const counts = $derived(rsvpCounts(all));
	const going = $derived(list.filter((r) => r.answer === 'going').map((r) => r.owner));
	const me = $derived(session.user?.shortname ?? null);
	const mine = $derived(list.find((r) => r.owner === me)?.answer ?? null);

	/** The time, ticking each minute while the card shows (status and "in 3 hours"). */
	let now = $state(Date.now());
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 60_000);
		return () => clearInterval(t);
	});
	const status = $derived(e ? eventStatus(e, now) : null);
	const closed = $derived(e ? rsvpClosed(thread, now) : true);
	const canAnswer = $derived(!!me && session.access.canInteract(catOf(thread)) && !closed);
	// a suspended author edits nothing (dmart refuses it anyway)
	const canEdit = $derived(
		!!me &&
			!session.suspended &&
			!thread.body.deleted &&
			(thread.owner === me || session.access.canModerate(catOf(thread)))
	);
	const times = $derived(e ? eventTimes(e, i18n.locale) : null);

	let busy = $state(false);
	async function answer(a: RsvpAnswer | null): Promise<void> {
		if (busy || !me) return;
		busy = true;
		try {
			if (a === null) await clearRsvp(thread, me, all);
			else await setRsvp(thread, me, a, all);
			await rsvps?.refresh();
		} catch (err) {
			toast.error($_('events.rsvp_failed'), {
				description: err instanceof Error ? err.message : undefined
			});
		} finally {
			busy = false;
		}
	}

	const entry = $derived<CalendarEntry | null>(
		e
			? {
					uid: thread.uuid || `${thread.category}-${thread.shortname}`,
					title: thread.body.title,
					url: `${location.origin}${href(threadUrl(thread) as `/${string}`)}`,
					event: e
				}
			: null
	);

	function download(): void {
		if (!entry) return;
		const blob = new Blob([icsFile(entry)], { type: 'text/calendar;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = icsFileName(entry.title);
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	// ── Editing (the author, or a moderator of the category)
	let editing = $state<EventInput | null>(null);
	let editErrors = $state<Partial<Record<EventFieldError, string>>>({});
	let saving = $state(false);

	function edit(): void {
		if (!e) return;
		editing = { start: e.start, end: e.end, tz: e.tz, location: e.location, link: e.link };
		editErrors = {};
	}

	async function save(next: EventInput | null): Promise<void> {
		if (saving) return;
		if (next) {
			editErrors = eventErrors(next);
			if (Object.keys(editErrors).length) return;
		}
		saving = true;
		try {
			await setEvent(thread, next ? storedEvent(next) : null);
			editing = null;
			toast.success($_(next ? 'events.saved' : 'events.removed'));
		} catch (err) {
			toast.error($_('events.save_failed'), {
				description: err instanceof Error ? err.message : undefined
			});
		} finally {
			saving = false;
		}
	}

	const LABELS: Record<RsvpAnswer, string> = {
		going: 'events.going',
		maybe: 'events.maybe',
		no: 'events.not_going'
	};
</script>

{#if e && times && status}
	<section
		class="flex flex-col gap-4 rounded-[10px] border border-border bg-card p-4.5 text-card-foreground"
		aria-labelledby="{uid}-when"
		data-testid="event-card"
		data-status={status}
	>
		<header class="flex flex-wrap items-start gap-3">
			<div
				class="flex w-14 shrink-0 flex-col items-center overflow-hidden rounded-lg border border-border text-center"
				aria-hidden="true"
			>
				<span class="w-full bg-primary py-0.5 text-[11px] font-semibold text-primary-foreground"
					>{times.month}</span
				>
				<span class="py-1 text-xl leading-none font-semibold tabular-nums">{times.day}</span>
			</div>
			<div class="flex min-w-0 flex-1 flex-col gap-0.5">
				<span class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground uppercase">
					<CalendarIcon class="size-3.5" aria-hidden="true" />
					{$_('events.event')}
				</span>
				<h3 id="{uid}-when" class="font-semibold" data-testid="event-when">{times.when}</h3>
				{#if times.organiser && e.tz !== times.zone}
					<p class="text-xs text-muted-foreground">
						{$_('events.organiser_time', { values: { time: times.organiser, zone: e.tz } })}
					</p>
				{/if}
			</div>
			<Badge
				variant={status === 'ended' ? 'secondary' : 'outline'}
				class={cn(status === 'live' && 'border-success/40 text-success')}
				data-testid="event-status"
			>
				{#if status === 'upcoming'}
					{$_('events.starts', {
						values: { when: formatRelative(new Date(e.start), i18n.locale) }
					})}
				{:else if status === 'live'}
					{$_('events.happening_now')}
				{:else}
					{$_('events.ended')}
				{/if}
			</Badge>
		</header>

		{#if e.location || e.link}
			<ul class="flex flex-col gap-1.5 text-sm">
				{#if e.location}
					<li class="flex items-start gap-2">
						<MapPinIcon class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
						<span class="sr-only">{$_('events.location')}:</span>
						<span class="min-w-0 break-words" dir="auto" data-testid="event-location"
							>{e.location}</span
						>
					</li>
				{/if}
				{#if e.link}
					<li class="flex items-start gap-2">
						<LinkIcon class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
						<span class="sr-only">{$_('events.link')}:</span>
						<a
							href={e.link}
							target="_blank"
							rel="nofollow noopener noreferrer"
							class="min-w-0 break-all text-primary underline underline-offset-2"
							dir="ltr">{e.link}</a
						>
					</li>
				{/if}
			</ul>
		{/if}

		{#if editing}
			<div class="flex flex-col gap-3">
				<EventEditor bind:event={editing} errors={editErrors} disabled={saving} optional={false} />
				<div class="flex flex-wrap gap-2">
					<Button size="sm" disabled={saving} onclick={() => save(editing)}>
						{$_('events.save')}
					</Button>
					<Button variant="ghost" size="sm" disabled={saving} onclick={() => (editing = null)}>
						{$_('common.cancel')}
					</Button>
					<Button
						variant="ghost"
						size="sm"
						class="ms-auto text-destructive"
						disabled={saving}
						onclick={() => save(null)}
					>
						{$_('events.remove')}
					</Button>
				</div>
			</div>
		{/if}

		<div class="flex flex-col gap-2" aria-live="polite">
			<div class="flex flex-wrap items-center gap-2" role="group" aria-label={$_('events.rsvp')}>
				{#each RSVP_ANSWERS as a (a)}
					{@const chosen = mine === a}
					{#if canAnswer}
						<Button
							size="sm"
							variant={chosen ? 'default' : 'outline'}
							aria-pressed={chosen}
							disabled={busy}
							onclick={() => answer(chosen ? null : a)}
							data-testid="rsvp-{a}"
						>
							{#if chosen}<CheckIcon />{/if}
							{$_(LABELS[a])}
							<span class="tabular-nums opacity-80">{formatNumber(counts[a], i18n.locale)}</span>
						</Button>
					{:else}
						<span
							class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-sm"
							data-testid="rsvp-{a}"
						>
							{$_(LABELS[a])}
							<span class="text-muted-foreground tabular-nums"
								>{formatNumber(counts[a], i18n.locale)}</span
							>
						</span>
					{/if}
				{/each}
				{#if closed}
					<span class="inline-flex items-center gap-1 text-xs text-muted-foreground">
						<LockIcon class="size-3.5" aria-hidden="true" />{$_('events.rsvp_closed')}
					</span>
				{:else if !me}
					<a
						href={href(`/login?next=${encodeURIComponent(threadUrl(thread))}`)}
						class="text-xs text-primary underline-offset-2 hover:underline"
						>{$_('events.sign_in_to_answer')}</a
					>
				{/if}
			</div>
			{#if canAnswer && mine}
				<p class="text-xs text-muted-foreground">{$_('events.rsvp_change_hint')}</p>
			{/if}
			{#if rsvps?.error && !rsvps.data}
				<p class="text-sm text-destructive" role="alert">{$_('events.rsvp_load_failed')}</p>
			{/if}
			{#if going.length}
				<div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
					<span class="text-muted-foreground">{$_('events.going_list')}</span>
					<ul class="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="event-going">
						{#each going.slice(0, MAX_GOING) as u (u)}
							<li><UserLink user={u} avatar class="text-xs font-normal" /></li>
						{/each}
						{#if going.length > MAX_GOING}
							<li class="text-muted-foreground">
								{$_('events.more', {
									values: { n: formatNumber(going.length - MAX_GOING, i18n.locale) }
								})}
							</li>
						{/if}
					</ul>
				</div>
			{/if}
		</div>

		<footer class="flex flex-wrap items-center gap-2 border-t border-border pt-3">
			<Button variant="outline" size="sm" onclick={download} data-testid="event-ics">
				<DownloadIcon />
				{$_('events.add_to_calendar')}
			</Button>
			{#if entry}
				<Button
					variant="ghost"
					size="sm"
					href={googleCalendarUrl(entry)}
					target="_blank"
					rel="noopener noreferrer"
					data-testid="event-google"
				>
					<CalendarPlusIcon />
					{$_('events.google_calendar')}
					<ExternalLinkIcon class="size-3 opacity-70" />
					<span class="sr-only">{$_('events.new_tab')}</span>
				</Button>
			{/if}
			{#if canEdit && !editing}
				<Button variant="ghost" size="sm" class="ms-auto" onclick={edit} data-testid="event-edit">
					<PencilIcon />
					{$_('events.edit')}
				</Button>
			{/if}
		</footer>
	</section>
{/if}
