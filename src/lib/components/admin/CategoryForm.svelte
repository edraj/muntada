<!--
  Create / edit form for one category. The parent owns the draft and does the saving.
  Props:
    draft ($bindable Category), original (the stored version, null when creating),
    others (every other category), postTypes (the forum's post types),
    threadCount (threads in the stored folder, null while counting), busy?,
    customRoles (every custom role: a new key one still holds is refused), privateReady?
    (custom roles are ready: the private access level is offered; tierChoices), replyReady?
    (the members-reply levels are ready: offered too), rolesSection?
    (snippet: the Roles section, shown under the access level), picture ($bindable
    PictureChange: the picture change to save), pictureUrl (the stored picture's address, or null),
    onsubmit(draft) (called only when the draft validates), oncancel().
-->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import ImageIcon from '@lucide/svelte/icons/image';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import UploadIcon from '@lucide/svelte/icons/upload';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { pickText } from '$lib/format';
	import { tierChoices, validateCategory } from '$lib/forum/admin/categoriesAdmin';
	import {
		CATEGORY_PICTURE_ACCEPT,
		checkCategoryPicture,
		type PictureChange
	} from '$lib/forum/admin/categoryPicture';
	import { toKeyInput } from '$lib/forum/admin/keys';
	import { i18n } from '$lib/i18n';
	import { LAYOUT_KEYS, isLayoutKey } from '$lib/layouts/keys';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import type { Category, CustomRole, PostType } from '$lib/model/types';
	import I18nTextInput from './I18nTextInput.svelte';
	import IconPicker from './IconPicker.svelte';
	import TierPicker from './TierPicker.svelte';

	interface Props {
		draft: Category;
		original: Category | null;
		others: Category[];
		postTypes: PostType[];
		threadCount: number | null;
		busy?: boolean;
		picture?: PictureChange;
		pictureUrl?: string | null;
		customRoles?: readonly CustomRole[];
		privateReady?: boolean;
		replyReady?: boolean;
		rolesSection?: Snippet;
		onsubmit: (draft: Category) => void;
		oncancel: () => void;
	}

	let {
		draft = $bindable(),
		original,
		others,
		postTypes,
		threadCount,
		busy = false,
		picture = $bindable({ kind: 'keep' }),
		pictureUrl = null,
		customRoles = [],
		privateReady = false,
		replyReady = false,
		rolesSection,
		onsubmit,
		oncancel
	}: Props = $props();

	let errors = $state<string[]>([]);
	let tried = $state(false);
	/** Why the last picked file was refused (a message key), or null. */
	let pictureError = $state<string | null>(null);

	/** An object URL of the picked file, revoked when it changes or the form goes. */
	let pickedUrl = $state<string | null>(null);
	$effect(() => {
		if (picture.kind !== 'set') {
			pickedUrl = null;
			return;
		}
		const url = URL.createObjectURL(picture.file);
		pickedUrl = url;
		return () => URL.revokeObjectURL(url);
	});
	/** What the preview shows: the picked file, the stored picture, or nothing once removed. */
	const shownPicture = $derived(
		picture.kind === 'set' ? pickedUrl : picture.kind === 'keep' ? pictureUrl : null
	);

	function pickPicture(e: Event & { currentTarget: HTMLInputElement }): void {
		const input = e.currentTarget;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		pictureError = checkCategoryPicture(file);
		if (!pictureError) picture = { kind: 'set', file };
	}

	let pictureInput = $state<HTMLInputElement | null>(null);

	function removePicture(): void {
		pictureError = null;
		picture = pictureUrl ? { kind: 'remove' } : { kind: 'keep' };
		// the Remove button goes: keep keyboard focus on the form
		void tick().then(() => pictureInput?.focus());
	}

	const id = $derived(`cat-${original?.key ?? 'new'}`);
	const isNew = $derived(original === null);
	const parents = $derived(others.filter((o) => !o.parent));
	const hasChildren = $derived(others.some((o) => o.parent === draft.key));
	const moving = $derived(!!original && original.tier !== draft.tier);
	const displayName = $derived(pickText(draft.name, i18n.locale) || draft.key);
	const sections = $derived(forum.settings?.sections ?? []);
	const tiers = $derived(
		tierChoices({ private: privateReady, reply: replyReady }, draft.tier, original?.tier)
	);

	/** An existing key never changes, so only a new one is held to the key format. */
	const check = () =>
		validateCategory(
			draft,
			others,
			postTypes.map((p) => p.key),
			{ existing: !isNew, roles: customRoles, sections }
		);

	$effect(() => {
		// live re-validation once the admin has tried to submit
		if (tried) errors = check();
	});

	const has = (...keys: string[]) => keys.some((k) => errors.includes(k));

	function submit(e: SubmitEvent): void {
		e.preventDefault();
		tried = true;
		errors = check();
		if (errors.length === 0) onsubmit(draft);
	}

	function pickParent(v: string): void {
		draft.parent = v || null;
		// a sub-category sits under its parent: it has no section of its own
		if (draft.parent) draft.section = null;
	}

	function onKeyInput(v: string): void {
		draft.key = toKeyInput(v);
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

	<div class="flex flex-col gap-1.5">
		<label for="{id}-key" class="text-sm font-medium">{$_('customize.field_key')}</label>
		<Input
			id="{id}-key"
			dir="ltr"
			class="font-mono"
			autocomplete="off"
			spellcheck={false}
			maxlength={64}
			disabled={!isNew}
			aria-invalid={has(
				'customize.err_key_format',
				'customize.err_key_underscores',
				'customize.err_key_taken',
				'customize.err_key_in_role'
			) || undefined}
			aria-describedby="{id}-key-hint"
			value={draft.key}
			oninput={(e) => onKeyInput(e.currentTarget.value)}
		/>
		<p id="{id}-key-hint" class="text-xs text-muted-foreground">{$_('customize.field_key_hint')}</p>
	</div>

	<I18nTextInput
		id="{id}-name"
		label={$_('customize.field_name')}
		invalid={has('customize.err_name_required')}
		bind:value={draft.name}
	/>
	<I18nTextInput
		id="{id}-desc"
		label={$_('customize.field_description')}
		multiline
		bind:value={draft.description}
	/>

	<div class="grid gap-4 sm:grid-cols-[1fr_auto]">
		<div class="flex flex-col gap-1.5">
			<label for="{id}-parent" class="text-sm font-medium">{$_('customize.field_parent')}</label>
			<select
				id="{id}-parent"
				class="h-8 rounded-lg border border-input bg-background px-2 text-sm"
				disabled={hasChildren}
				aria-invalid={has(
					'customize.err_parent_self',
					'customize.err_parent_missing',
					'customize.err_parent_depth'
				) || undefined}
				value={draft.parent ?? ''}
				onchange={(e) => pickParent(e.currentTarget.value)}
			>
				<option value="">{$_('customize.parent_none')}</option>
				{#each parents as p (p.key)}
					<option value={p.key}>{pickText(p.name, i18n.locale) || p.key}</option>
				{/each}
			</select>
		</div>
		<div class="flex flex-col gap-1.5">
			<label for="{id}-color" class="text-sm font-medium">{$_('customize.field_color')}</label>
			<div class="flex items-center gap-2">
				<input
					id="{id}-color"
					type="color"
					class="h-8 w-12 cursor-pointer rounded-md border border-input bg-background p-0.5"
					aria-invalid={has('customize.err_color') || undefined}
					value={draft.color || '#64748b'}
					oninput={(e) => (draft.color = e.currentTarget.value)}
				/>
				<span class="font-mono text-xs text-muted-foreground" dir="ltr">{draft.color || '—'}</span>
			</div>
		</div>
	</div>

	{#if !draft.parent}
		<div class="flex flex-col gap-1.5">
			<label for="{id}-section" class="text-sm font-medium">{$_('customize.field_section')}</label>
			<select
				id="{id}-section"
				class="h-8 rounded-lg border border-input bg-background px-2 text-sm"
				aria-invalid={has('customize.err_section_missing') || undefined}
				value={draft.section ?? ''}
				onchange={(e) => (draft.section = e.currentTarget.value || null)}
			>
				<option value="">{$_('customize.field_section_none')}</option>
				{#if draft.section && !sections.some((s) => s.key === draft.section)}
					<option value={draft.section} disabled>{draft.section}</option>
				{/if}
				{#each sections as s (s.key)}
					<option value={s.key}>{pickText(s.name, i18n.locale) || s.key}</option>
				{/each}
			</select>
		</div>
	{/if}

	<div class="flex flex-col gap-1.5">
		<label for="{id}-layout" class="text-sm font-medium">{$_('customize.field_layout')}</label>
		<select
			id="{id}-layout"
			class="h-8 rounded-lg border border-input bg-background px-2 text-sm"
			aria-invalid={has('customize.err_layout') || undefined}
			value={draft.layout ?? ''}
			onchange={(e) => {
				const v = e.currentTarget.value;
				draft.layout = isLayoutKey(v) ? v : null;
			}}
		>
			<option value="">{$_('customize.field_layout_forum')}</option>
			{#each LAYOUT_KEYS as k (k)}
				<option value={k}>{$_(`customize.layout_${k}`)}</option>
			{/each}
		</select>
	</div>

	<IconPicker name="{id}-icon" legend={$_('customize.field_icon')} bind:value={draft.icon} />

	<fieldset class="flex flex-col gap-2">
		<legend id="{id}-picture-legend" class="mb-2 text-sm font-medium"
			>{$_('customize.field_picture')}</legend
		>
		<div class="flex flex-wrap items-center gap-3">
			<div
				class="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted"
			>
				{#if shownPicture}
					<img src={shownPicture} alt="" class="size-full object-cover" />
				{:else}
					<ImageIcon class="size-5 text-muted-foreground" aria-hidden="true" />
				{/if}
			</div>
			<label
				class={cn(
					'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-sm font-medium hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50',
					busy && 'pointer-events-none opacity-50'
				)}
			>
				<UploadIcon class="size-4" aria-hidden="true" />
				<span id="{id}-picture-action">
					{shownPicture ? $_('customize.replace') : $_('customize.upload')}
				</span>
				<input
					bind:this={pictureInput}
					type="file"
					class="sr-only"
					aria-labelledby="{id}-picture-legend {id}-picture-action"
					aria-describedby={pictureError
						? `${id}-picture-hint ${id}-picture-error`
						: `${id}-picture-hint`}
					aria-invalid={pictureError ? true : undefined}
					accept={CATEGORY_PICTURE_ACCEPT}
					disabled={busy}
					onchange={pickPicture}
				/>
			</label>
			{#if shownPicture}
				<Button
					type="button"
					variant="ghost"
					class="shrink-0 text-destructive hover:text-destructive"
					disabled={busy}
					onclick={removePicture}
				>
					<TrashIcon aria-hidden="true" />
					{$_('customize.picture_remove')}
				</Button>
			{/if}
		</div>
		<p id="{id}-picture-hint" class="text-xs text-muted-foreground">
			{$_('customize.picture_hint')}
		</p>
		{#if pictureError}
			<p id="{id}-picture-error" role="alert" class="text-xs text-destructive">
				{$_(pictureError)}
			</p>
		{/if}
	</fieldset>

	<fieldset class="flex flex-col gap-2">
		<legend class="mb-2 text-sm font-medium">{$_('customize.field_post_types')}</legend>
		<div class="flex flex-wrap gap-2">
			{#each postTypes as pt (pt.key)}
				<label
					class="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5"
				>
					<input
						type="checkbox"
						class="size-4 accent-primary"
						value={pt.key}
						bind:group={draft.post_types}
					/>
					{pickText(pt.label, i18n.locale) || pt.key}
				</label>
			{/each}
		</div>
		{#if has('customize.err_post_types_required', 'customize.err_post_type_unknown')}
			<p class="text-xs text-destructive">
				{$_(
					has('customize.err_post_types_required')
						? 'customize.err_post_types_required'
						: 'customize.err_post_type_unknown'
				)}
			</p>
		{/if}
	</fieldset>

	<TierPicker
		name="{id}-tier"
		legend={$_('customize.field_access')}
		{tiers}
		bind:value={draft.tier}
	/>

	{#if draft.tier === 'priv' && original?.tier !== 'priv'}
		<div
			class="flex gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm"
			role="status"
			data-testid="going-private-warning"
		>
			<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
			<p>{$_('customize.going_private_warning')}</p>
		</div>
	{/if}

	{@render rolesSection?.()}

	{#if moving && threadCount}
		<div
			class="flex gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm"
			role="status"
		>
			<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
			<p>
				{$_('customize.move_warning', { values: { name: displayName, count: threadCount } })}
			</p>
		</div>
	{/if}

	<div class="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
		<Button type="button" variant="ghost" onclick={oncancel} disabled={busy}>
			{$_('customize.cancel')}
		</Button>
		<Button type="submit" disabled={busy}>
			{busy ? $_('customize.saving') : isNew ? $_('customize.create') : $_('customize.save')}
		</Button>
	</div>
</form>
