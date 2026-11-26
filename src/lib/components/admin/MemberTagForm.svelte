<!--
  Create / edit form for one member tag. The parent owns the draft and does the saving.
  An existing tag shows its key, read-only (keys never change); a built-in also says it can't
  be deleted. Name in both languages, colour (the categories' colour input), and a live
  preview of the chip in both languages on the forum's light and dark backgrounds.
  Props: draft ($bindable MemberTag), original (the stored tag, null when creating), busy?,
  locked? (true when the form can no longer be saved, as after the tag was deleted elsewhere),
  onsubmit(draft) (called only when the draft validates), oncancel().
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import LockIcon from '@lucide/svelte/icons/lock';
	import MemberTagChip from '$lib/components/forum/MemberTagChip.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { hasText } from '$lib/forum/admin/settingsAdmin';
	import { validateMemberTag } from '$lib/forum/admin/memberTags';
	import { DAFTAR_THEME } from '$lib/model/defaults';
	import type { Locale, MemberTag } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import I18nTextInput from './I18nTextInput.svelte';

	interface Props {
		draft: MemberTag;
		original: MemberTag | null;
		busy?: boolean;
		locked?: boolean;
		onsubmit: (draft: MemberTag) => void;
		oncancel: () => void;
	}

	let {
		draft = $bindable(),
		original,
		busy = false,
		locked = false,
		onsubmit,
		oncancel
	}: Props = $props();

	let errors = $state<string[]>([]);
	let tried = $state(false);

	const id = $derived(`tag-${original?.key ?? 'new'}`);
	const theme = $derived(forum.settings?.theme ?? DAFTAR_THEME);
	const MODES = ['light', 'dark'] as const;
	const LOCALES: Locale[] = ['en', 'ar'];
	/**
	 * The chip as it will look; a tag without a name yet shows a placeholder in each language,
	 * not its key.
	 */
	const preview = $derived<MemberTag>(
		hasText(draft.name)
			? draft
			: {
					...draft,
					name: {
						en: $_('membertags.name_placeholder', { locale: 'en' }),
						ar: $_('membertags.name_placeholder', { locale: 'ar' })
					}
				}
	);

	$effect(() => {
		// live re-validation once the admin has tried to submit
		if (tried) errors = validateMemberTag(draft);
	});

	const has = (key: string) => errors.includes(key);

	/** The colour input only takes #rrggbb: a stored #rgb is widened for it. */
	function pickerValue(c: string): string {
		const s = c.trim();
		if (/^#[0-9a-f]{3}$/i.test(s)) return '#' + [...s.slice(1)].map((x) => x + x).join('');
		return /^#[0-9a-f]{6}$/i.test(s) ? s : '#64748b';
	}

	function submit(e: SubmitEvent): void {
		e.preventDefault();
		tried = true;
		errors = validateMemberTag(draft);
		if (errors.length === 0) onsubmit(draft);
	}
</script>

<form class="flex flex-col gap-5" onsubmit={submit} novalidate>
	{#if errors.length}
		<div
			role="alert"
			class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
		>
			<ul class="list-inside list-disc space-y-1">
				{#each errors as err (err)}<li>{$_(err)}</li>{/each}
			</ul>
		</div>
	{/if}

	{#if original}
		<div class="flex flex-col gap-1.5">
			<label for="{id}-key" class="text-sm font-medium">{$_('customize.field_key')}</label>
			<Input
				id="{id}-key"
				dir="ltr"
				class="bg-muted font-mono text-muted-foreground sm:max-w-64"
				readonly
				aria-describedby="{id}-key-hint"
				value={original.key}
			/>
			<p id="{id}-key-hint" class="text-xs text-muted-foreground">{$_('membertags.key_hint')}</p>
		</div>
		{#if original.builtin}
			<p class="flex gap-2 rounded-lg bg-muted p-3 text-sm text-muted-foreground">
				<LockIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
				{$_('membertags.builtin_note')}
			</p>
		{/if}
	{/if}

	<I18nTextInput
		id="{id}-name"
		label={$_('customize.field_name')}
		invalid={has('membertags.err_name_required')}
		maxlength={40}
		bind:value={draft.name}
	/>

	<div class="flex flex-col gap-1.5">
		<label for="{id}-color" class="text-sm font-medium">{$_('customize.field_color')}</label>
		<div class="flex items-center gap-2">
			<input
				id="{id}-color"
				type="color"
				class="h-8 w-12 cursor-pointer rounded-md border border-input bg-background p-0.5"
				aria-invalid={has('membertags.err_color') || undefined}
				value={pickerValue(draft.color)}
				oninput={(e) => (draft.color = e.currentTarget.value)}
			/>
			<span class="font-mono text-xs text-muted-foreground" dir="ltr">{draft.color || '—'}</span>
		</div>
	</div>

	<section class="flex flex-col gap-2" aria-labelledby="{id}-preview">
		<h2 id="{id}-preview" class="text-sm font-medium">{$_('membertags.preview')}</h2>
		<div class="grid grid-cols-2 gap-2">
			{#each MODES as mode (mode)}
				{@const t = theme[mode]}
				<div
					class="flex min-w-0 flex-col gap-2 rounded-lg border p-3"
					style:background-color={t.background}
					style:border-color={t.border}
					data-testid="tag-preview-{mode}"
				>
					<span class="text-xs" style:color={t['muted-foreground']}>
						{$_(`membertags.preview_${mode}`)}
					</span>
					<div class="flex min-w-0 flex-wrap items-center gap-1.5">
						{#each LOCALES as locale (locale)}
							<MemberTagChip tag={preview} {mode} {locale} />
						{/each}
					</div>
				</div>
			{/each}
		</div>
	</section>

	<div class="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
		<Button type="button" variant="ghost" onclick={oncancel} disabled={busy}>
			{$_('customize.cancel')}
		</Button>
		<Button type="submit" disabled={busy || locked}>
			{busy ? $_('customize.saving') : original ? $_('customize.save') : $_('customize.create')}
		</Button>
	</div>
</form>
