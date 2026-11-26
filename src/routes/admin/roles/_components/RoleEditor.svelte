<!--
  A role's form on a page of its own (custom roles spec, "Admin: Roles"): /admin/roles/new
  (`original` null) and /admin/roles/<key>. A back link to the list page it was opened from
  (`from`), the title (with the status and Delete for an existing role), then the names and
  description in both languages, the powers matrix, a plain summary under it and its warnings.
  Saving new powers, or a new role, asks for a csdmart global administrator's sign-in first (the
  shared prompt, with promptSummary as its line); a new role gets its key inside the prompt's run
  (pickRoleKey over every definition's key) just before saveRole. Saving only the names or the
  description needs no sign-in (saveRoleText). A step that fails is named in the prompt, with Try
  again; closing it then leaves the role saved but Not applied, which this page says. A role
  another tab deleted (or is deleting) is refused and says so here, with a way back. Saved: back
  to the list, on the page that shows the role. Leaving with unsaved edits, or while a delete
  runs, asks first. Until "Update forum" the update hint shows and nothing can be saved.
  Props: original (the role as stored when the page opened, null when creating), from (the list
  page it was opened from).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import InfoIcon from '@lucide/svelte/icons/info';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import I18nTextInput from '$lib/components/admin/I18nTextInput.svelte';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import ServerAdminDialog from '$lib/components/admin/ServerAdminDialog.svelte';
	import { notifyError } from '$lib/components/admin/notify';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import type { DmartOps } from '$lib/dmart/client';
	import { categoryFamilies, listPath, localName, rolePage } from '$lib/forum/admin/adminLists';
	import {
		RoleStepError,
		pickRoleKey,
		saveRole,
		saveRoleText,
		validateRole
	} from '$lib/forum/admin/customRoles';
	import { formExit } from '$lib/forum/admin/formExit.svelte';
	import { formText, leaveReason } from '$lib/forum/admin/formState';
	import { guardLeave } from '$lib/forum/admin/leaveGuard.svelte';
	import { levelLines, promptSummary, roleWarnings } from '$lib/forum/admin/roleMatrix';
	import { adminErrorKey, currentSettings } from '$lib/forum/admin/settingsAdmin';
	import { isolate } from '$lib/forum/badges/display';
	import { cachedCustomRolesState } from '$lib/forum/upgrade';
	import { i18n } from '$lib/i18n';
	import { samePowers } from '$lib/model/customRoles';
	import type { CustomRole, Power } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import DeleteRoleDialog from './DeleteRoleDialog.svelte';
	import PowersMatrix from './PowersMatrix.svelte';
	import RoleStatusChip from './RoleStatusChip.svelte';
	import { roleErrorText } from './roleErrors';

	interface Props {
		original: CustomRole | null;
		from: number;
	}

	let { original, from }: Props = $props();

	type Draft = Pick<CustomRole, 'name' | 'description' | 'powers'>;

	/**
	 * The page edits the role as it was when the page opened; later reloads leave it be. Only the
	 * categories the forum has: one deleted meanwhile can't be shown, given or saved.
	 */
	let draft = $state<Draft>(
		untrack(() => {
			const r = original ? (structuredClone($state.snapshot(original)) as CustomRole) : null;
			const known = new Set(forum.categories.map((c) => c.key));
			return {
				name: r?.name ?? {},
				description: r?.description ?? {},
				powers: Object.fromEntries(
					Object.entries(r?.powers ?? {}).filter(([k]) => known.has(k))
				) as Record<string, Power>
			};
		})
	);
	/** The form as the page opened it (or as last stored): edits are what differ from it. */
	let baseline = $state(untrack(() => formText(draft)));
	let errors = $state<string[]>([]);
	/** What the last save was refused with (kept until the next save, whatever the form says). */
	let refusal = $state<string | null>(null);
	let tried = $state(false);
	/** Checking the forum, or saving: the form waits. */
	let busy = $state(false);
	/** The save found the role deleted elsewhere (or being deleted): nothing here can be saved. */
	let gone = $state(false);
	/** A save stored the definition, but the server step didn't finish: the role is Not applied. */
	let notApplied = $state(false);
	/** True while the delete dialog deletes. */
	let deleting = $state(false);
	let deleteDialog = $state<ReturnType<typeof DeleteRoleDialog> | null>(null);
	let prompt = $state<ReturnType<typeof ServerAdminDialog> | null>(null);
	/** A new role's key once the prompt picked one: Try again, or a later Save, goes on with it. */
	let pickedKey: string | null = null;
	/** The role the last prompt run saved, or null when it ended otherwise (refused, gone). */
	let savedKey: string | null = null;
	const exit = formExit('roles', () => from);

	const id = $derived(`role-${original?.key ?? 'new'}`);
	const upgrade = $derived(cachedCustomRolesState());
	/** "Update forum" made the private tier and let the settings hold what this page saves. */
	const ready = $derived(upgrade.data === 'ready');
	const locked = $derived(gone || !ready);
	const rows = $derived(categoryFamilies(forum.categories).flat());
	const ordered = $derived(rows.map((r) => r.cat));
	const lines = $derived(levelLines(draft.powers, ordered, i18n.locale));
	const warnings = $derived(roleWarnings(draft.powers, forum.categories));
	const powersChanged = $derived(!original || !samePowers(original.powers, draft.powers));
	const summary = $derived(
		promptSummary(draft, ordered, i18n.locale, (key, values) =>
			$_(key, { values: values as Record<string, string | number> })
		)
	);

	const dirty = $derived(formText(draft) !== baseline);
	guardLeave(
		'role-form',
		() => leaveReason({ dirty: dirty && !gone, moving: deleting, done: exit.done }),
		(r) => confirm($_(r === 'moving' ? 'membertags.leave_running' : 'customize.leave_unsaved'))
	);

	/** What keeps the form from saving (the key is the prompt's to pick for a new role). */
	function check(): string[] {
		const role: CustomRole = { key: original?.key ?? 'r00000000', ...draft, applied: null };
		return validateRole(role, [], forum.categories);
	}

	$effect(() => {
		// live re-validation once the admin has tried to submit
		if (tried) errors = check();
	});

	$effect(() => {
		// a category deleted meanwhile (the forum reloaded) leaves the matrix: its power goes too
		const known = new Set(forum.categories.map((c) => c.key));
		const powers = untrack(() => draft.powers);
		if (Object.keys(powers).some((k) => !known.has(k)))
			draft.powers = Object.fromEntries(
				Object.entries(powers).filter(([k]) => known.has(k))
			) as Record<string, Power>;
	});

	/** The form's errors and the last refusal, as the alert lists them. */
	const messages = $derived(refusal && !errors.includes(refusal) ? [...errors, refusal] : errors);
	const has = (key: string) => errors.includes(key);

	/** Back to the list, on the page that shows the role, scrolled to it. */
	async function finish(key: string): Promise<void> {
		await forum.load().catch((e) => console.warn('montada: could not reload the forum', e));
		toast.success($_(original ? 'roles.saved' : 'roles.created'));
		exit.finish(rolePage(forum.settings?.custom_roles ?? [], key), key);
	}

	/**
	 * A refusal before anything was written shows on the form (gone shows the notice). The forum is
	 * read again: the roles this tab holds may still list a deleted role, and a category deleted
	 * meanwhile then leaves the matrix, so saving again works.
	 */
	function refused(e: unknown): boolean {
		const key = adminErrorKey(e);
		if (!key) return false;
		if (key === 'roles.err_role_gone') gone = true;
		else refusal = key;
		void forum.load().catch((err) => console.warn('montada: could not reload the forum', err));
		return true;
	}

	/** The prompt's run: the server admin's (or a global admin's own) session is `ops`. */
	async function run(ops: DmartOps): Promise<void> {
		savedKey = null;
		const next = $state.snapshot(draft) as Draft;
		try {
			if (original) {
				await saveRole({ ...original, ...next }, { mode: 'edit', ops });
				savedKey = original.key;
				return;
			}
			const stored = (await currentSettings()).custom_roles;
			pickedKey ??= await pickRoleKey(
				ops,
				stored.map((r) => r.key)
			);
			const key = pickedKey;
			// a run that stored the definition before failing: this one goes on with it
			const mode = stored.some((r) => r.key === key) ? 'edit' : 'create';
			await saveRole({ key, ...next, applied: null }, { mode, ops });
			savedKey = key;
		} catch (e) {
			if (e instanceof RoleStepError) {
				if (e.step !== 'definition') {
					// the definition is stored: leaving no longer loses anything
					notApplied = true;
					baseline = formText(next);
					void forum
						.load()
						.catch((err) => console.warn('montada: could not reload the forum', err));
				}
				throw e;
			}
			// a refusal wrote nothing: the prompt closes and the form says why
			if (!refused(e)) throw e;
		}
	}

	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		tried = true;
		refusal = null;
		errors = check();
		if (errors.length || locked || busy) return;
		busy = true;
		try {
			if (!original || powersChanged) {
				// a global admin's own session runs here, with no prompt; otherwise the prompt opens
				await prompt?.start();
				return;
			}
			await saveRoleText(
				original.key,
				$state.snapshot(draft.name),
				$state.snapshot(draft.description)
			);
			await finish(original.key);
		} catch (err) {
			if (!refused(err)) notifyError(err);
		} finally {
			busy = false;
		}
	}
</script>

<div class="mx-auto flex w-full max-w-5xl flex-col gap-6">
	<header class="flex flex-col gap-2">
		<a
			href={href(listPath('roles', from))}
			class="-ms-2 inline-flex min-h-9 items-center gap-2 self-start rounded-lg px-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
		>
			<ArrowLeftIcon class="size-4 rtl:-scale-x-100" aria-hidden="true" />
			{$_('roles.back')}
		</a>
		<div class="flex flex-wrap items-center gap-3">
			<!-- the name isolated: one in the other direction keeps the quotes around it -->
			<h1 class="min-w-0 text-xl font-semibold">
				{original
					? $_('roles.edit_named', {
							values: { name: isolate(localName(original.name, original.key, i18n.locale)) }
						})
					: $_('roles.new_role')}
			</h1>
			{#if original}<RoleStatusChip role={original} />{/if}
			<span class="flex-1"></span>
			{#if original && !gone}
				{@const stored = original}
				<Button
					variant="ghost"
					class="text-destructive hover:text-destructive"
					disabled={busy || deleting || !ready}
					data-testid="role-delete"
					onclick={() => deleteDialog?.ask(stored)}
				>
					<TrashIcon aria-hidden="true" />
					{$_('roles.delete_role')}
				</Button>
			{/if}
		</div>
	</header>

	{#if upgrade.data === 'needs_update'}
		<MemberTagsUpdateHint text={$_('roles.needs_update')} />
	{/if}

	{#if gone}
		<div
			class="flex flex-col gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
			role="alert"
			data-testid="role-gone"
		>
			<p class="flex gap-2">
				<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
				{$_('roles.err_role_gone')}
			</p>
			<Button
				href={href(listPath('roles', from))}
				variant="outline"
				size="sm"
				class="ms-6 self-start"
			>
				{$_('roles.back')}
			</Button>
		</div>
	{:else if notApplied}
		<p
			class="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
			role="status"
			data-testid="role-not-applied"
		>
			<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
			{$_('roles.saved_not_applied')}
		</p>
	{/if}

	<Card.Root>
		<Card.Content>
			<form class="flex flex-col gap-6" onsubmit={submit} novalidate>
				{#if messages.length}
					<div
						role="alert"
						class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
					>
						<ul class="list-inside list-disc space-y-1">
							{#each messages as err (err)}<li>{$_(err)}</li>{/each}
						</ul>
					</div>
				{/if}

				<I18nTextInput
					id="{id}-name"
					label={$_('customize.field_name')}
					invalid={has('roles.err_name_required')}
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
					<p class="text-xs text-muted-foreground">{$_('roles.description_hint')}</p>
				</div>

				<fieldset class="flex min-w-0 flex-col gap-3" disabled={busy || locked}>
					<legend class="mb-1 text-sm font-medium">{$_('roles.matrix_title')}</legend>
					<p class="text-xs text-muted-foreground">{$_('roles.matrix_hint')}</p>
					<PowersMatrix bind:powers={draft.powers} {rows} {id} disabled={busy || locked} />
				</fieldset>

				<section
					class="flex flex-col gap-2"
					aria-labelledby="{id}-summary"
					data-testid="role-summary"
				>
					<h2 id="{id}-summary" class="text-sm font-medium">{$_('roles.summary_title')}</h2>
					{#if lines.length}
						<ul class="flex flex-col gap-1 text-sm">
							{#each lines as l (l.power)}
								<li>
									{$_('roles.summary_line', {
										values: { power: $_(`roles.power_${l.power}`), categories: l.categories }
									})}
								</li>
							{/each}
						</ul>
					{:else}
						<p class="text-sm text-muted-foreground">{$_('roles.summary_none')}</p>
					{/if}
				</section>

				{#if warnings.publishByMove || warnings.manyScopes}
					<div class="flex flex-col gap-2" data-testid="role-warnings">
						{#if warnings.publishByMove}
							<p
								class="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
								data-testid="warn-publish-by-move"
							>
								<TriangleAlertIcon
									class="mt-0.5 size-4 shrink-0 text-destructive"
									aria-hidden="true"
								/>
								{$_('roles.warn_publish_by_move')}
							</p>
						{/if}
						{#if warnings.manyScopes}
							<p
								class="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
								data-testid="warn-many-scopes"
							>
								<TriangleAlertIcon
									class="mt-0.5 size-4 shrink-0 text-destructive"
									aria-hidden="true"
								/>
								{$_('roles.warn_many_scopes')}
							</p>
						{/if}
					</div>
				{/if}

				<div class="flex flex-col gap-3 border-t border-border pt-4">
					{#if powersChanged}
						<p class="flex gap-2 text-xs text-muted-foreground">
							<InfoIcon class="size-4 shrink-0" aria-hidden="true" />
							{$_(original ? 'roles.save_hint' : 'roles.save_hint_new')}
						</p>
					{/if}
					<div class="flex flex-wrap items-center justify-end gap-2">
						<Button type="button" variant="ghost" onclick={exit.cancel} disabled={busy}>
							{$_('customize.cancel')}
						</Button>
						<Button type="submit" disabled={busy || locked} data-testid="role-save">
							{busy
								? $_('customize.saving')
								: original
									? $_('customize.save')
									: $_('customize.create')}
						</Button>
					</div>
				</div>
			</form>
		</Card.Content>
	</Card.Root>
</div>

<ServerAdminDialog
	bind:this={prompt}
	title={$_('roles.prompt_title')}
	body={$_('roles.prompt_body')}
	{summary}
	selfBody={$_('roles.prompt_body_self')}
	confirmLabel={$_('roles.apply')}
	{run}
	errorText={roleErrorText}
	ondone={() => {
		if (savedKey) void finish(savedKey);
	}}
/>

<DeleteRoleDialog bind:this={deleteDialog} bind:busy={deleting} ondeleted={exit.deleted} />
