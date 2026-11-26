<!--
  Notification settings (round 3, feature 6): the panel the notifications page opens with its
  Settings button (shared by every layout). One switch per alert group (model/notifyPrefs.ts
  settingsGroups): a group switched off leaves the bell's count, the inbox, the pop-ups and the
  phone notifications, and comes back when switched on (hidden, never deleted). Moderation and
  account notices always show. Quiet hours (phone notifications only) appear while Montada's push
  plugin answers with its key: from and to, kept with this device's time zone. Each change shows
  at once and is saved behind it (state/notifyPrefs.svelte.ts).
  Props: { id?: string } (the panel's id, for the button's aria-controls).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import MoonIcon from '@lucide/svelte/icons/moon';
	import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { Switch } from '$lib/components/ui/switch';
	import { montadaPushKey } from '$lib/dmart/client';
	import { isolate } from '$lib/forum/badges/display';
	import { browserTimeZone } from '$lib/forum/notifyPrefs';
	import {
		groupOn,
		quietError,
		settingsGroups,
		withGroup,
		withQuiet,
		type NotifyGroup,
		type QuietHours
	} from '$lib/model/notifyPrefs';
	import { notifyPrefs } from '$lib/state/notifyPrefs.svelte';
	import { session } from '$lib/state/session.svelte';

	let { id = 'notify-settings' }: { id?: string } = $props();

	const uid = $props.id();
	const groups = settingsGroups();
	const me = $derived(session.user?.shortname ?? null);
	const prefs = $derived(notifyPrefs.prefs);
	const deviceZone = browserTimeZone();

	/** Whether Montada's push plugin runs (its key route answers): quiet hours mean something. */
	let pushRuns = $state(false);
	$effect(() => {
		const user = me;
		pushRuns = false;
		if (!user) return;
		void montadaPushKey().then((k) => {
			if (me === user) pushRuns = k !== null;
		});
	});

	/** How the last change of this panel went (a failed one has said so in a toast). */
	let outcome = $state<'saved' | 'failed' | null>(null);
	const status = $derived(
		notifyPrefs.saving > 0
			? $_('notifyprefs.saving')
			: outcome === 'saved'
				? $_('notifyprefs.saved')
				: ''
	);

	function save(edit: Parameters<typeof notifyPrefs.change>[0]): void {
		void notifyPrefs.change(edit).then((ok) => (outcome = ok ? 'saved' : 'failed'));
	}

	function setGroup(group: NotifyGroup, on: boolean): void {
		save((p) => withGroup(p, group, on));
	}

	/** Times typed that can't be saved (the same twice), shown until they are fixed. */
	let draft = $state<{ from: string; to: string } | null>(null);
	const shown = $derived(
		draft ?? { from: prefs?.quiet.from ?? '22:00', to: prefs?.quiet.to ?? '07:00' }
	);
	const error = $derived(
		draft && prefs ? quietError({ ...prefs.quiet, ...draft, on: true }) : null
	);

	/** Saves quiet hours with this device's zone (or the one stored, when the device names none). */
	function saveQuiet(change: Partial<QuietHours>): void {
		save((p) => withQuiet(p, { ...change, tz: deviceZone || p.quiet.tz }));
	}

	function setQuietOn(on: boolean): void {
		draft = null;
		saveQuiet({ on });
	}

	function editTime(which: 'from' | 'to', value: string): void {
		if (!prefs) return;
		const next = { ...shown, [which]: value };
		if (quietError({ ...prefs.quiet, ...next, on: true })) {
			draft = next;
			return;
		}
		draft = null;
		saveQuiet(next);
	}
</script>

<section
	{id}
	class="flex flex-col rounded-lg border border-border"
	aria-labelledby="{uid}-title"
	data-testid="notify-settings"
>
	<div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 p-4">
		<div class="flex min-w-0 flex-col gap-1">
			<h2 id="{uid}-title" class="text-sm font-semibold">{$_('notifyprefs.title')}</h2>
			<p class="text-sm text-muted-foreground">{$_('notifyprefs.description')}</p>
		</div>
		<p class="min-h-4 text-xs text-muted-foreground" role="status" data-testid="notify-status">
			{status}
		</p>
	</div>

	{#if !prefs}
		<ul class="m-0 list-none border-t border-border p-0" aria-busy="true">
			{#each groups as g (g)}
				<li class="flex items-center justify-between gap-4 border-b border-border px-4 py-3">
					<div class="flex flex-1 flex-col gap-1.5">
						<Skeleton class="h-4 w-1/3" />
						<Skeleton class="h-3 w-2/3" />
					</div>
					<Skeleton class="h-[18px] w-8 rounded-full" />
				</li>
			{/each}
		</ul>
	{:else}
		<ul class="m-0 list-none border-t border-border p-0">
			{#each groups as g (g)}
				<li
					class="flex items-start justify-between gap-4 border-b border-border px-4 py-3"
					data-group={g}
				>
					<div class="flex min-w-0 flex-col gap-0.5">
						<Label for="{uid}-{g}" class="text-sm font-medium">
							{$_(`notifyprefs.group_${g}`)}
						</Label>
						<p id="{uid}-{g}-hint" class="text-xs text-muted-foreground">
							{$_(`notifyprefs.group_${g}_hint`)}
						</p>
					</div>
					<Switch
						id="{uid}-{g}"
						class="mt-0.5"
						aria-describedby="{uid}-{g}-hint"
						bind:checked={() => groupOn(prefs, g), (on) => setGroup(g, on)}
					/>
				</li>
			{/each}
		</ul>
		<p class="flex items-start gap-2 px-4 py-3 text-xs text-muted-foreground">
			<ShieldCheckIcon class="size-4 shrink-0" aria-hidden="true" />
			<span>{$_('notifyprefs.always_on')}</span>
		</p>

		{#if pushRuns}
			<div class="flex flex-col gap-3 border-t border-border p-4" data-testid="quiet-hours">
				<div class="flex items-start justify-between gap-4">
					<div class="flex min-w-0 items-start gap-3">
						<MoonIcon class="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
						<div class="flex min-w-0 flex-col gap-0.5">
							<Label for="{uid}-quiet" class="text-sm font-semibold">
								{$_('notifyprefs.quiet_title')}
							</Label>
							<p id="{uid}-quiet-hint" class="text-xs text-muted-foreground">
								{$_('notifyprefs.quiet_description')}
							</p>
						</div>
					</div>
					<Switch
						id="{uid}-quiet"
						class="mt-0.5"
						aria-describedby="{uid}-quiet-hint"
						bind:checked={() => prefs.quiet.on, setQuietOn}
					/>
				</div>
				{#if prefs.quiet.on}
					<div class="flex flex-col gap-2 ps-8">
						<div class="flex flex-wrap items-end gap-3">
							<div class="flex flex-col gap-1.5">
								<Label for="{uid}-from">{$_('notifyprefs.quiet_from')}</Label>
								<Input
									id="{uid}-from"
									type="time"
									dir="ltr"
									class="w-32"
									value={shown.from}
									aria-invalid={error ? true : undefined}
									onchange={(e) => editTime('from', e.currentTarget.value)}
								/>
							</div>
							<div class="flex flex-col gap-1.5">
								<Label for="{uid}-to">{$_('notifyprefs.quiet_to')}</Label>
								<Input
									id="{uid}-to"
									type="time"
									dir="ltr"
									class="w-32"
									value={shown.to}
									aria-invalid={error ? true : undefined}
									onchange={(e) => editTime('to', e.currentTarget.value)}
								/>
							</div>
						</div>
						{#if error}
							<p class="text-xs text-destructive" role="alert">
								{$_(`notifyprefs.quiet_err_${error}`)}
							</p>
						{/if}
						{#if prefs.quiet.tz}
							<p class="text-xs text-muted-foreground" data-testid="quiet-zone">
								{$_('notifyprefs.quiet_zone', { values: { zone: isolate(prefs.quiet.tz) } })}
								{#if deviceZone && deviceZone !== prefs.quiet.tz}
									<button
										type="button"
										class="text-primary underline-offset-4 hover:underline"
										onclick={() => saveQuiet({})}
									>
										{$_('notifyprefs.quiet_use_device_zone', {
											values: { zone: isolate(deviceZone) }
										})}
									</button>
								{/if}
							</p>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	{/if}
</section>
