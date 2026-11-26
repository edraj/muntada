<!--
  Create / edit form for one member group. The parent owns the draft and does the saving.
  Name and description in both languages, the role (None / Moderator: a group never gives
  Admin), the custom roles (a checklist of the live ones), the tags (a checklist of the custom tags, shown as their chips; built-ins follow roles
  and threads) and the members (MemberPicker). `status` renders above the buttons, where the
  admin pressed Save: the save's progress, its failures, a group deleted elsewhere.
  Props: draft ($bindable MemberGroup), original (the stored group, null when creating), busy?,
  locked? (true when the form can no longer be saved), status? (snippet), onsubmit(draft)
  (called only when the draft validates), oncancel().
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { _ } from 'svelte-i18n';
	import CustomRoleChecklist from './CustomRoleChecklist.svelte';
	import I18nTextInput from './I18nTextInput.svelte';
	import MemberPicker from './MemberPicker.svelte';
	import TagChecklist from './TagChecklist.svelte';
	import { Button } from '$lib/components/ui/button';
	import { validateGroup } from '$lib/forum/admin/groups';
	import type { MemberGroup } from '$lib/model/types';
	import { cn } from '$lib/utils';

	interface Props {
		draft: MemberGroup;
		original: MemberGroup | null;
		busy?: boolean;
		locked?: boolean;
		status?: Snippet;
		onsubmit: (draft: MemberGroup) => void;
		oncancel: () => void;
	}

	let {
		draft = $bindable(),
		original,
		busy = false,
		locked = false,
		status,
		onsubmit,
		oncancel
	}: Props = $props();

	let errors = $state<string[]>([]);
	let tried = $state(false);

	const id = $derived(`group-${original?.key ?? 'new'}`);
	const ROLES = [null, 'moderator'] as const;
	const roleKey = (r: MemberGroup['role']) => (r ? 'group_role_moderator' : 'group_role_none');

	$effect(() => {
		// live re-validation once the admin has tried to submit
		if (tried) errors = validateGroup(draft);
	});

	const has = (key: string) => errors.includes(key);

	function submit(e: SubmitEvent): void {
		e.preventDefault();
		tried = true;
		errors = validateGroup(draft);
		if (errors.length === 0) onsubmit(draft);
	}
</script>

<form class="flex flex-col gap-6" onsubmit={submit} novalidate>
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

	<I18nTextInput
		id="{id}-name"
		label={$_('customize.field_name')}
		invalid={has('membertags.err_group_name_required')}
		maxlength={60}
		bind:value={draft.name}
	/>

	<div class="flex flex-col gap-1.5">
		<I18nTextInput
			id="{id}-description"
			label={$_('customize.field_description')}
			multiline
			maxlength={300}
			bind:value={draft.description}
		/>
		<p class="text-xs text-muted-foreground">{$_('membertags.group_description_hint')}</p>
	</div>

	<fieldset class="flex min-w-0 flex-col gap-2" disabled={busy || locked}>
		<legend class="mb-2 text-sm font-medium">{$_('membertags.group_role')}</legend>
		<div class="grid gap-2 sm:grid-cols-2">
			{#each ROLES as r (r ?? 'none')}
				{@const on = draft.role === r}
				<label
					class={cn(
						'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50',
						on ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/60'
					)}
					data-testid="group-role-{r ?? 'none'}"
				>
					<input
						type="radio"
						class="sr-only"
						name="{id}-role"
						value={r ?? 'none'}
						checked={on}
						onchange={() => (draft.role = r)}
					/>
					<!-- the radio's dot, in line with the first line of the label -->
					<span
						class={cn(
							'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
							on ? 'border-primary' : 'border-input'
						)}
						aria-hidden="true"
					>
						{#if on}<span class="size-2 rounded-full bg-primary"></span>{/if}
					</span>
					<span class="flex min-w-0 flex-col gap-0.5">
						<span class="text-sm font-medium">{$_(`membertags.${roleKey(r)}`)}</span>
						<span class="text-xs text-muted-foreground">
							{$_(`membertags.${roleKey(r)}_hint`)}
						</span>
					</span>
				</label>
			{/each}
		</div>
	</fieldset>

	<fieldset class="flex min-w-0 flex-col gap-2" disabled={busy || locked}>
		<legend class="mb-1 text-sm font-medium">{$_('membertags.custom_roles')}</legend>
		<p class="text-xs text-muted-foreground">{$_('membertags.custom_roles_hint')}</p>
		<CustomRoleChecklist
			bind:selected={draft.custom_roles}
			disabled={busy || locked}
			testid="group-roles-checklist"
		/>
	</fieldset>

	<fieldset class="flex min-w-0 flex-col gap-2" disabled={busy || locked}>
		<legend class="mb-1 text-sm font-medium">{$_('membertags.group_tags')}</legend>
		<p class="text-xs text-muted-foreground">{$_('membertags.group_tags_hint')}</p>
		<TagChecklist
			bind:selected={draft.tags}
			disabled={busy || locked}
			testid="group-tags-checklist"
		/>
	</fieldset>

	<MemberPicker bind:members={draft.members} role={draft.role} {id} disabled={busy || locked} />

	{#if status}{@render status()}{/if}

	<div class="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
		<Button type="button" variant="ghost" onclick={oncancel} disabled={busy}>
			{$_('customize.cancel')}
		</Button>
		<Button type="submit" disabled={busy || locked}>
			{busy ? $_('customize.saving') : original ? $_('customize.save') : $_('customize.create')}
		</Button>
	</div>
</form>
