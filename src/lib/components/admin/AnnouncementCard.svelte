<!--
  Admin › Settings › Announcement (model/announcement.ts): the bar shown above every page. On or
  off, the text (inline markdown: bold, italic, links; at most 280 characters), the tone (info,
  warning, success), who sees it (everyone, visitors only, members only) and an optional end
  date-time (in this browser's time; it hides after it), with a live preview, saved on its own
  (only `announcement` changes in the stored settings). Until "Update forum" wrote its marker the
  card says so and turns its controls off.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import MegaphoneIcon from '@lucide/svelte/icons/megaphone';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import AnnouncementBar from '$lib/components/shell/AnnouncementBar.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { Switch } from '$lib/components/ui/switch';
	import { cachedAnnouncementState } from '$lib/forum/announcement';
	import { updateSettings } from '$lib/forum/admin/settingsAdmin';
	import { formatNumber } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { fromLocalInput, toLocalInput } from '$lib/localTime';
	import {
		ANNOUNCEMENT_AUDIENCES,
		ANNOUNCEMENT_MAX,
		ANNOUNCEMENT_TONES,
		announcementErrors,
		blankAnnouncement,
		type Announcement
	} from '$lib/model/announcement';
	import { forum } from '$lib/state/forum.svelte';

	const uid = $props.id();
	const ready = $derived(cachedAnnouncementState());
	const needsUpdate = $derived(ready.data === 'needs_update');
	const off = $derived(ready.data !== 'ready');

	let form = $state<Announcement | null>(null);
	let saved = $state('');
	let busy = $state(false);
	let errors = $state<string[]>([]);

	$effect(() => {
		if (!form && forum.settings) load(forum.settings.announcement);
	});

	function load(a: Announcement | null): void {
		form = { ...(a ?? blankAnnouncement()) };
		saved = JSON.stringify(form);
		errors = [];
	}

	const dirty = $derived(form !== null && JSON.stringify(form) !== saved);
	const length = $derived(form?.text.length ?? 0);
	const ended = $derived(!!form?.ends_at && form.ends_at <= Date.now());

	async function save(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (!form || off) return;
		const next = { ...$state.snapshot(form), text: form.text.trim() };
		errors = announcementErrors(next);
		if (errors.length) return;
		busy = true;
		try {
			const s = await updateSettings((cur) => ({ ...cur, announcement: next }));
			load(s.announcement);
			await forum.load();
			toast.success($_('announcement.saved'));
		} catch (err) {
			notifyError(err);
		} finally {
			busy = false;
		}
	}

	const selectClass =
		'h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50';
</script>

<Card.Root data-testid="announcement-card">
	<Card.Header>
		<Card.Title class="flex items-center gap-2">
			<MegaphoneIcon class="size-4" aria-hidden="true" />
			{$_('announcement.admin_title')}
		</Card.Title>
		<Card.Description>{$_('announcement.admin_intro')}</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if needsUpdate}
			<div class="mb-4">
				<MemberTagsUpdateHint text={$_('announcement.needs_update')} />
			</div>
		{/if}
		{#if form}
			<form class="flex flex-col gap-4" onsubmit={save} novalidate>
				{#if errors.length}
					<div
						role="alert"
						class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
					>
						<ul class="list-inside list-disc space-y-1">
							{#each errors as err (err)}<li>
									{$_(err, { values: { max: ANNOUNCEMENT_MAX } })}
								</li>{/each}
						</ul>
					</div>
				{/if}

				<div class="flex items-start justify-between gap-4">
					<div class="flex flex-col gap-0.5">
						<label for="{uid}-on" class="text-sm font-medium">{$_('announcement.on')}</label>
						<p class="text-xs text-muted-foreground">{$_('announcement.on_hint')}</p>
					</div>
					<Switch id="{uid}-on" bind:checked={form.on} disabled={off || busy} />
				</div>

				<div class="flex flex-col gap-1.5">
					<label for="{uid}-text" class="text-sm font-medium">{$_('announcement.text')}</label>
					<textarea
						id="{uid}-text"
						bind:value={form.text}
						rows="3"
						maxlength={ANNOUNCEMENT_MAX}
						disabled={off || busy}
						dir="auto"
						aria-describedby="{uid}-text-hint {uid}-text-count"
						class="min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
					></textarea>
					<div class="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
						<p id="{uid}-text-hint">{$_('announcement.text_hint')}</p>
						<p id="{uid}-text-count" class="tabular-nums" aria-live="polite">
							{$_('announcement.count', {
								values: {
									n: formatNumber(length, i18n.locale),
									max: formatNumber(ANNOUNCEMENT_MAX, i18n.locale)
								}
							})}
						</p>
					</div>
				</div>

				<div class="grid gap-4 sm:grid-cols-3">
					<div class="flex flex-col gap-1.5">
						<label for="{uid}-tone" class="text-sm font-medium">{$_('announcement.tone')}</label>
						<select
							id="{uid}-tone"
							bind:value={form.tone}
							disabled={off || busy}
							class={selectClass}
						>
							{#each ANNOUNCEMENT_TONES as t (t)}
								<option value={t}>{$_(`announcement.tone_${t}`)}</option>
							{/each}
						</select>
					</div>
					<div class="flex flex-col gap-1.5">
						<label for="{uid}-audience" class="text-sm font-medium"
							>{$_('announcement.audience')}</label
						>
						<select
							id="{uid}-audience"
							bind:value={form.audience}
							disabled={off || busy}
							class={selectClass}
						>
							{#each ANNOUNCEMENT_AUDIENCES as a (a)}
								<option value={a}>{$_(`announcement.audience_${a}`)}</option>
							{/each}
						</select>
					</div>
					<div class="flex flex-col gap-1.5">
						<label for="{uid}-ends" class="text-sm font-medium">{$_('announcement.ends_at')}</label>
						<input
							id="{uid}-ends"
							type="datetime-local"
							value={toLocalInput(form.ends_at)}
							onchange={(e) => form && (form.ends_at = fromLocalInput(e.currentTarget.value))}
							disabled={off || busy}
							class={selectClass}
						/>
					</div>
				</div>
				<p class="-mt-2 text-xs text-muted-foreground">
					{ended ? $_('announcement.ended') : $_('announcement.ends_hint')}
				</p>

				{#if form.text.trim()}
					<div class="flex flex-col gap-1.5">
						<span class="text-sm font-medium">{$_('announcement.preview')}</span>
						<div class="overflow-hidden rounded-lg border border-border">
							<AnnouncementBar preview={form} />
						</div>
					</div>
				{/if}

				<div class="flex items-center justify-end gap-2">
					<Button
						type="button"
						variant="ghost"
						disabled={!dirty || busy}
						onclick={() => load(forum.settings?.announcement ?? null)}
					>
						{$_('announcement.discard')}
					</Button>
					<Button type="submit" disabled={!dirty || busy || off}>
						{busy ? $_('announcement.saving') : $_('announcement.save')}
					</Button>
				</div>
			</form>
		{/if}
	</Card.Content>
</Card.Root>
