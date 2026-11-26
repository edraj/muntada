<!--
  The custom roles list (custom roles spec, "Admin: Roles"), in settings order, 20 per page, the
  page in `?page=N`. Each row: the role's name in both languages, its status (Applied / Not
  applied / Being deleted), a summary of its powers ("Reads 3 · starts threads in 1 · moderates
  2"), how many people hold it (linking to the Users page filtered by it) and how many groups
  give it. Actions: Edit and Delete; Apply now for a role Not applied; only Finish deleting for
  one Being deleted. At the top: New role, and a menu with Repair on the server and a link to
  Re-apply on the Member tags page. Apply now, Repair and the deletes go through the server-admin
  prompt. Repair warns when the server doesn't enforce folder content rules. Until "Update forum"
  the update hint shows and nothing here writes. A save's `#role-<key>` brings that row into view.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import UsersIcon from '@lucide/svelte/icons/users';
	import UsersRoundIcon from '@lucide/svelte/icons/users-round';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import RunProgress from '$lib/components/admin/RunProgress.svelte';
	import ServerAdminDialog from '$lib/components/admin/ServerAdminDialog.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { Pager, revealList } from '$lib/components/ui/pagination';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import type { DmartOps } from '$lib/dmart/client';
	import {
		categoryFamilies,
		editPath,
		listPath,
		localName,
		newPath,
		otherName,
		rowId
	} from '$lib/forum/admin/adminLists';
	import { applyRole, repairRoles } from '$lib/forum/admin/customRoles';
	import { guardLeave } from '$lib/forum/admin/leaveGuard.svelte';
	import { countSummary, promptSummary, roleSummary } from '$lib/forum/admin/roleMatrix';
	import { cachedCustomRolesState } from '$lib/forum/upgrade';
	import { i18n } from '$lib/i18n';
	import { roleStatus } from '$lib/model/customRoles';
	import type { CustomRole } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { pageCount, pageSlice, readPage } from '$lib/pagination';
	import { forum } from '$lib/state/forum.svelte';
	import DeleteRoleDialog from './_components/DeleteRoleDialog.svelte';
	import RoleStatusChip from './_components/RoleStatusChip.svelte';
	import { roleErrorText } from './_components/roleErrors';
	import { holdersOf } from './_components/roleList';

	/** The delete dialog is deleting. */
	let deleting = $state(false);
	/** Apply now is applying a role. */
	let applying = $state(false);
	/** Repair's progress while it runs (total 0 until it knows how many roles). */
	let repairRun = $state<{ done: number; total: number } | null>(null);
	/** What the last Repair left: what it could not converge, and the server's folder policy. */
	let repaired = $state<{ failed: string[]; enforceOff: boolean } | null>(null);
	/** The role Apply now applies. */
	let applyTarget = $state.raw<CustomRole | null>(null);
	let deleteDialog = $state<ReturnType<typeof DeleteRoleDialog> | null>(null);
	let applyPrompt = $state<ReturnType<typeof ServerAdminDialog> | null>(null);
	let repairPrompt = $state<ReturnType<typeof ServerAdminDialog> | null>(null);
	let list = $state<HTMLElement | null>(null);

	const running = $derived(deleting || applying || repairRun !== null);
	const roles = $derived(forum.settings?.custom_roles ?? []);
	const pages = $derived(pageCount(roles.length));
	const current = $derived(readPage(page.url.searchParams.get('page'), pages));
	const shown = $derived(pageSlice(roles, current));
	const holders = $derived(holdersOf(shown.map((r) => r.key)));
	/** The categories in tree order, for the summaries. */
	const ordered = $derived(
		categoryFamilies(forum.categories)
			.flat()
			.map((r) => r.cat)
	);
	const order = $derived(ordered.map((c) => c.key));
	/** Before "Update forum" the settings can't hold what a save writes: nothing here writes. */
	const upgrade = $derived(cachedCustomRolesState());
	const ready = $derived(upgrade.data === 'ready');

	// A delete or a repair goes on after an in-app navigation, but its progress and failures are
	// no longer shown; closing the tab stops it. Ask first.
	guardLeave(
		'roles-run',
		() => (deleting || repairRun ? 'moving' : null),
		() => confirm($_('membertags.leave_running'))
	);

	const nameOf = (r: CustomRole) => localName(r.name, r.key, i18n.locale);
	const t = (key: string, values?: Record<string, unknown>) =>
		$_(key, { values: values as Record<string, string | number> });
	const pageHref = (p: number) => href(listPath('roles', p));
	const usersHref = (key: string) => href(`/admin/users?role=${encodeURIComponent(key)}`);

	/** Another page from the pager: the list's top comes into view and takes the focus. */
	async function toPage(p: number): Promise<void> {
		await goto(pageHref(p), { noScroll: true, keepFocus: true });
		await tick();
		revealList(list);
	}

	async function applyNow(r: CustomRole): Promise<void> {
		applyTarget = r;
		await tick();
		await applyPrompt?.start();
	}

	async function apply(ops: DmartOps): Promise<void> {
		const r = applyTarget;
		if (!r) return;
		applying = true;
		try {
			await applyRole(r.key, ops);
		} finally {
			applying = false;
			await forum.load().catch((e) => console.warn('montada: could not reload the forum', e));
		}
	}

	async function repair(ops: DmartOps): Promise<void> {
		repairRun = { done: 0, total: 0 };
		repaired = null;
		try {
			repaired = await repairRoles(ops, {
				onProgress: (done, total) => (repairRun = { done, total })
			});
		} finally {
			repairRun = null;
			await forum.load().catch((e) => console.warn('montada: could not reload the forum', e));
		}
	}

	function repairDone(): void {
		const count = repaired?.failed.length ?? 0;
		if (count) toast.error($_('roles.repair_failed', { values: { count } }));
		else toast.success($_('roles.repair_done'));
	}

	// Back from a save (`#role-<key>`): the row may only appear once the settings have reloaded,
	// so it is brought into view then, once.
	let revealed = '';
	$effect(() => {
		const target = decodeURIComponent(page.url.hash.slice(1));
		if (!target || !shown.length || revealed === target) return;
		const row = document.getElementById(target);
		if (!row) return;
		revealed = target;
		row.scrollIntoView({ block: 'nearest' });
	});
</script>

<div class="flex flex-col gap-6">
	<header class="flex flex-wrap items-start gap-3">
		<div class="flex min-w-0 flex-1 basis-64 flex-col gap-1">
			<h1 class="text-xl font-semibold">{$_('roles.title')}</h1>
			<p class="text-sm text-muted-foreground">{$_('roles.intro')}</p>
		</div>
		<div class="flex items-center gap-2">
			<!-- a disabled link would still look clickable: a disabled button until the update -->
			<Button
				href={ready ? href(newPath('roles', current)) : undefined}
				disabled={!ready}
				data-testid="role-new"
			>
				<PlusIcon aria-hidden="true" />
				{$_('roles.new_role')}
			</Button>
			<DropdownMenu.Root dir={i18n.dir}>
				<DropdownMenu.Trigger>
					{#snippet child({ props })}
						<Button
							{...props}
							variant="outline"
							size="icon"
							aria-label={$_('roles.more_actions')}
							data-testid="roles-menu"
						>
							<EllipsisIcon />
						</Button>
					{/snippet}
				</DropdownMenu.Trigger>
				<DropdownMenu.Content align="end" class="w-64">
					<DropdownMenu.Item
						disabled={!ready || running}
						onSelect={() => repairPrompt?.start()}
						data-testid="roles-repair"
					>
						<WrenchIcon />
						<span>{$_('roles.repair')}</span>
					</DropdownMenu.Item>
					<DropdownMenu.Item>
						{#snippet child({ props })}
							<a {...props} href={href('/admin/tags')} data-testid="roles-reapply-link">
								<RefreshCwIcon />
								<span>{$_('roles.reapply_link')}</span>
							</a>
						{/snippet}
					</DropdownMenu.Item>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		</div>
	</header>

	{#if upgrade.data === 'needs_update'}
		<MemberTagsUpdateHint text={$_('roles.needs_update')} />
	{/if}

	{#if repaired?.enforceOff}
		<p
			class="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
			role="alert"
			data-testid="roles-enforce-off"
		>
			<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
			{$_('roles.warn_enforce_off')}
		</p>
	{/if}
	{#if repaired?.failed.length}
		<p
			class="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
			role="status"
			data-testid="roles-repair-failed"
		>
			<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
			{$_('roles.repair_failed', { values: { count: repaired.failed.length } })}
		</p>
	{/if}

	<section class="flex min-w-0 flex-col gap-4">
		{#if !forum.settings}
			<div class="flex flex-col gap-2" aria-busy="true">
				{#each [0, 1, 2] as i (i)}
					<Skeleton class="h-18 w-full rounded-lg" />
				{/each}
			</div>
		{:else if roles.length === 0}
			<EmptyState
				icon={ShieldCheckIcon}
				title={$_('roles.empty')}
				description={$_('roles.empty_hint')}
			>
				<Button
					href={ready ? href(newPath('roles')) : undefined}
					variant="outline"
					disabled={!ready}
				>
					<PlusIcon aria-hidden="true" />
					{$_('roles.new_role')}
				</Button>
			</EmptyState>
		{:else}
			<ul
				bind:this={list}
				class="flex scroll-mt-4 flex-col gap-2 outline-none"
				aria-label={$_('roles.title')}
				tabindex="-1"
			>
				{#each shown as r (r.key)}
					{@const status = roleStatus(r)}
					{@const other = otherName(r.name, r.key, i18n.locale)}
					{@const held = holders.data?.get(r.key)}
					<li
						id={rowId('roles', r.key)}
						class="flex scroll-mt-4 flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3"
						data-testid="role-row"
						data-key={r.key}
					>
						<div class="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
							<div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
								<span class="min-w-0 truncate font-medium" dir="auto">{nameOf(r)}</span>
								{#if other}
									<span class="min-w-0 truncate text-sm text-muted-foreground" dir="auto">
										{other}
									</span>
								{/if}
							</div>
							<div
								class="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground"
							>
								<RoleStatusChip role={r} />
								<span data-testid="role-powers">
									{countSummary(roleSummary(r.powers, order), i18n.locale, t)}
								</span>
								{#if held}
									<a
										href={usersHref(r.key)}
										class="inline-flex items-center gap-1 rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
										data-testid="role-people"
									>
										<UsersIcon class="size-3.5 shrink-0" aria-hidden="true" />
										{$_('roles.people_count', { values: { count: held.people } })}
										<span class="sr-only">
											({$_('roles.people_link', { values: { name: nameOf(r) } })})
										</span>
									</a>
									<span class="inline-flex items-center gap-1" data-testid="role-groups">
										<UsersRoundIcon class="size-3.5 shrink-0" aria-hidden="true" />
										{$_('roles.groups_count', { values: { count: held.groups } })}
									</span>
								{:else if !holders.error}
									<Skeleton class="h-3.5 w-28" />
								{/if}
							</div>
						</div>
						<div class="ms-auto flex shrink-0 items-center gap-1">
							{#if status === 'deleting'}
								<Button
									variant="outline"
									size="sm"
									disabled={running || !ready}
									aria-label={$_('roles.finish_named', { values: { name: nameOf(r) } })}
									data-testid="role-finish-delete"
									onclick={() => deleteDialog?.ask(r)}
								>
									{$_('roles.finish_deleting')}
								</Button>
							{:else}
								{#if status === 'not_applied'}
									<Button
										variant="outline"
										size="sm"
										disabled={running || !ready}
										aria-label={$_('roles.apply_named', { values: { name: nameOf(r) } })}
										data-testid="role-apply"
										onclick={() => applyNow(r)}
									>
										{$_('roles.apply_now')}
									</Button>
								{/if}
								<Button
									variant="ghost"
									size="icon-sm"
									href={href(editPath('roles', r.key, current))}
									aria-label={$_('roles.edit_named', { values: { name: nameOf(r) } })}
									data-edit
								>
									<PencilIcon />
								</Button>
								<Button
									variant="ghost"
									size="icon-sm"
									class="text-destructive"
									disabled={running || !ready}
									aria-label={$_('roles.delete_named', { values: { name: nameOf(r) } })}
									data-testid="role-delete"
									onclick={() => deleteDialog?.ask(r)}
								>
									<TrashIcon />
								</Button>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			<Pager
				page={current}
				count={pages}
				href={pageHref}
				label={$_('roles.pages')}
				onpage={toPage}
			/>
		{/if}
	</section>
</div>

<ServerAdminDialog
	bind:this={applyPrompt}
	title={$_('roles.prompt_title')}
	body={$_('roles.prompt_body')}
	summary={applyTarget ? promptSummary(applyTarget, ordered, i18n.locale, t) : undefined}
	confirmLabel={$_('roles.apply')}
	selfBody={$_('roles.prompt_body_self')}
	run={apply}
	errorText={roleErrorText}
	ondone={() => toast.success($_('roles.applied'))}
/>

<ServerAdminDialog
	bind:this={repairPrompt}
	title={$_('roles.prompt_title')}
	body={$_('roles.prompt_body')}
	summary={$_('roles.repair_summary')}
	confirmLabel={$_('roles.repair')}
	confirm
	selfBody={$_('roles.prompt_body_self')}
	run={repair}
	errorText={roleErrorText}
	ondone={repairDone}
>
	{#if repairRun && repairRun.total > 0}
		<RunProgress title={$_('roles.repairing')} done={repairRun.done} total={repairRun.total} />
	{/if}
</ServerAdminDialog>

<DeleteRoleDialog bind:this={deleteDialog} bind:busy={deleting} />
