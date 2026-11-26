<!--
  The event fields of a thread (model/event.ts), as the new-thread form and the event card's Edit
  show them: start (date and time, required), end (optional), location, online link. Times are the
  author's browser's, whose zone is stored with them when the start or end is set here (and named
  under the fields); editing only the place or link keeps the organiser's zone. Starts with an
  "Add an event" button when there is none (`optional`), and a Remove button takes it off.
  Props: event (bindable; EventInput or null), errors (field → i18n key), disabled?, optional?
  (true: the "Add an event" button and Remove).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CalendarPlusIcon from '@lucide/svelte/icons/calendar-plus';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { fromLocalInput, toLocalInput } from '$lib/localTime';
	import {
		browserTimeZone,
		LINK_MAX,
		LOCATION_MAX,
		withEdit,
		type EventFieldError,
		type EventInput
	} from '$lib/model/event';

	interface Props {
		event: EventInput | null;
		errors?: Partial<Record<EventFieldError, string>>;
		disabled?: boolean;
		optional?: boolean;
	}

	let { event = $bindable(), errors = {}, disabled = false, optional = true }: Props = $props();

	const uid = $props.id();
	const zone = browserTimeZone();

	function start(): void {
		// tomorrow, at the next full hour (in the author's zone)
		const hour = 3_600_000;
		const next = Math.ceil((Date.now() + 86_400_000) / hour) * hour;
		event = { start: next, end: null, tz: zone, location: '', link: null };
	}

	/** The organiser's zone stays unless the start or the end is set here (withEdit). */
	function set(patch: Partial<EventInput>): void {
		if (event) event = withEdit(event, patch, zone);
	}

	const describe = (f: EventFieldError) => (errors[f] ? `${uid}-${f}-err` : undefined);
</script>

{#if !event}
	{#if optional}
		<Button variant="outline" size="sm" onclick={start} {disabled} class="self-start">
			<CalendarPlusIcon />
			{$_('events.add')}
		</Button>
	{/if}
{:else}
	<fieldset
		class="flex flex-col gap-4 rounded-[10px] border border-border p-4"
		data-testid="event-editor"
	>
		<legend class="px-1 text-sm font-medium">{$_('events.editor_title')}</legend>
		<div class="grid gap-4 sm:grid-cols-2">
			<div class="flex flex-col gap-1.5">
				<Label for="{uid}-start">{$_('events.start')}</Label>
				<Input
					id="{uid}-start"
					type="datetime-local"
					value={toLocalInput(event.start || null)}
					onchange={(e) => set({ start: fromLocalInput(e.currentTarget.value) ?? 0 })}
					{disabled}
					required
					aria-invalid={errors.start ? true : undefined}
					aria-describedby={describe('start')}
				/>
				{#if errors.start}
					<p id="{uid}-start-err" class="text-xs text-destructive">{$_(errors.start)}</p>
				{/if}
			</div>
			<div class="flex flex-col gap-1.5">
				<Label for="{uid}-end">{$_('events.end')}</Label>
				<Input
					id="{uid}-end"
					type="datetime-local"
					value={toLocalInput(event.end)}
					onchange={(e) => set({ end: fromLocalInput(e.currentTarget.value) })}
					{disabled}
					aria-invalid={errors.end ? true : undefined}
					aria-describedby={describe('end')}
				/>
				{#if errors.end}
					<p id="{uid}-end-err" class="text-xs text-destructive">{$_(errors.end)}</p>
				{/if}
			</div>
		</div>
		<p class="-mt-2 text-xs text-muted-foreground">
			{$_('events.zone_hint', { values: { zone } })}
		</p>
		<div class="grid gap-4 sm:grid-cols-2">
			<div class="flex flex-col gap-1.5">
				<Label for="{uid}-location">{$_('events.location')}</Label>
				<Input
					id="{uid}-location"
					value={event.location}
					oninput={(e) => set({ location: e.currentTarget.value })}
					maxlength={LOCATION_MAX}
					placeholder={$_('events.location_placeholder')}
					{disabled}
					dir="auto"
					aria-invalid={errors.location ? true : undefined}
					aria-describedby={describe('location')}
				/>
				{#if errors.location}
					<p id="{uid}-location-err" class="text-xs text-destructive">{$_(errors.location)}</p>
				{/if}
			</div>
			<div class="flex flex-col gap-1.5">
				<Label for="{uid}-link">{$_('events.link')}</Label>
				<Input
					id="{uid}-link"
					type="url"
					value={event.link ?? ''}
					oninput={(e) => set({ link: e.currentTarget.value.trim() || null })}
					maxlength={LINK_MAX}
					placeholder="https://"
					{disabled}
					dir="ltr"
					aria-invalid={errors.link ? true : undefined}
					aria-describedby={describe('link')}
				/>
				{#if errors.link}
					<p id="{uid}-link-err" class="text-xs text-destructive">{$_(errors.link)}</p>
				{/if}
			</div>
		</div>
		{#if optional}
			<Button
				variant="ghost"
				size="sm"
				class="self-start text-muted-foreground"
				onclick={() => (event = null)}
				{disabled}
			>
				<XIcon />
				{$_('events.remove')}
			</Button>
		{/if}
	</fieldset>
{/if}
