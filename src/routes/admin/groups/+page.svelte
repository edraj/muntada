<!--
  The group list (member tags spec, "Admin: Groups"), 20 per page, by name, the page in
  `?page=N`: each group's name (and its name in the other language), how many members it has,
  its role, and its tags as chips (all of them: a group gives a few, and this is where the admin
  checks them), Edit and Delete. New and Edit open the form on a page of its own; Delete asks
  here, then updates the members with its progress. A save's `#group-<key>` brings that row
  into view once the list has loaded. On a forum not updated for member tags yet, a hint links
  to the setup page, and New group and Delete are off (there is no folder to keep groups in).
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import ShieldOffIcon from '@lucide/svelte/icons/shield-off';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import UsersIcon from '@lucide/svelte/icons/users';
	import UsersRoundIcon from '@lucide/svelte/icons/users-round';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import MemberTagChip from '$lib/components/forum/MemberTagChip.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Pager, revealList } from '$lib/components/ui/pagination';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber } from '$lib/format';
	import {
		editPath,
		groupTags,
		listPath,
		localName,
		newPath,
		otherName,
		rowId,
		sortGroups
	} from '$lib/forum/admin/adminLists';
	import { guardLeave } from '$lib/forum/admin/leaveGuard.svelte';
	import { cachedMemberTagsState } from '$lib/forum/upgrade';
	import { i18n } from '$lib/i18n';
	import type { MemberGroup } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { pageCount, pageSlice, readPage } from '$lib/pagination';
	import { forum } from '$lib/state/forum.svelte';
	import { cn } from '$lib/utils';
	import DeleteGroupDialog from './_components/DeleteGroupDialog.svelte';
	import { groupList } from './_components/groupList';

	/** The delete dialog is deleting. */
	let deleting = $state(false);
	let deleteDialog = $state<ReturnType<typeof DeleteGroupDialog> | null>(null);
	let list = $state<HTMLElement | null>(null);

	const groups = $derived(groupList());
	const sorted = $derived(groups.data ? sortGroups(groups.data, i18n.locale) : []);
	const pages = $derived(pageCount(sorted.length));
	const current = $derived(readPage(page.url.searchParams.get('page'), pages));
	const shown = $derived(pageSlice(sorted, current));
	const order = $derived(forum.settings?.member_tags ?? []);
	/** Before "Update forum" no group can be saved or deleted. */
	const upgrade = $derived(cachedMemberTagsState());
	const needsUpdate = $derived(upgrade.data === 'needs_update');

	// A delete goes on after an in-app navigation, but its progress and failures are no longer
	// shown; closing the tab stops it. Ask first.
	guardLeave(
		'groups-run',
		() => (deleting ? 'moving' : null),
		() => confirm($_('membertags.leave_running'))
	);

	const nameOf = (g: MemberGroup) => localName(g.name, g.key, i18n.locale);
	const n = (v: number) => formatNumber(v, i18n.locale);
	const pageHref = (p: number) => href(listPath('groups', p));

	/** Another page from the pager: the list's top comes into view and takes the focus. */
	async function toPage(p: number): Promise<void> {
		await goto(pageHref(p), { noScroll: true, keepFocus: true });
		await tick();
		revealList(list);
	}

	// Back from a save (`#group-<key>`): the row may only appear once the list has loaded (a new
	// group is not in the list the cache had), so it is brought into view then, once.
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
			<h1 class="text-xl font-semibold">{$_('membertags.groups_title')}</h1>
			<p class="text-sm text-muted-foreground">{$_('membertags.groups_intro')}</p>
		</div>
		<!-- a disabled link would still look clickable: a disabled button until the update -->
		<Button
			href={needsUpdate ? undefined : href(newPath('groups', current))}
			disabled={needsUpdate}
			data-testid="group-new"
		>
			<PlusIcon aria-hidden="true" />
			{$_('membertags.groups_new')}
		</Button>
	</header>

	{#if needsUpdate}
		<MemberTagsUpdateHint />
	{/if}

	<section class="flex min-w-0 flex-col gap-4">
		{#if groups.error && !groups.data}
			<div
				role="alert"
				class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
			>
				<span>{$_('membertags.groups_load_failed')}</span>
				<Button variant="outline" size="sm" onclick={() => groups.refresh()}>
					{$_('common.retry')}
				</Button>
			</div>
		{:else if !groups.data}
			<div class="flex flex-col gap-2" aria-busy="true">
				{#each [0, 1, 2] as i (i)}
					<Skeleton class="h-18 w-full rounded-lg" />
				{/each}
			</div>
		{:else if sorted.length === 0}
			<EmptyState
				icon={UsersRoundIcon}
				title={$_('membertags.groups_empty')}
				description={$_('membertags.groups_empty_hint')}
			>
				<Button
					href={needsUpdate ? undefined : href(newPath('groups'))}
					variant="outline"
					disabled={needsUpdate}
				>
					<PlusIcon aria-hidden="true" />
					{$_('membertags.groups_new')}
				</Button>
			</EmptyState>
		{:else}
			<ul
				bind:this={list}
				class="flex scroll-mt-4 flex-col gap-2 outline-none"
				aria-label={$_('membertags.groups_title')}
				tabindex="-1"
			>
				{#each shown as g (g.key)}
					{@const other = otherName(g.name, g.key, i18n.locale)}
					{@const count = g.members.length}
					{@const tags = groupTags(g.tags, order)}
					<li
						id={rowId('groups', g.key)}
						class="flex scroll-mt-4 items-center gap-3 rounded-lg border border-border bg-card p-3"
						data-testid="group-row"
					>
						<div class="flex min-w-0 flex-1 flex-col gap-1.5">
							<div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
								<span class="min-w-0 truncate font-medium" dir="auto">{nameOf(g)}</span>
								{#if other}
									<span class="min-w-0 truncate text-sm text-muted-foreground" dir="auto">
										{other}
									</span>
								{/if}
							</div>
							<!-- as tall as a chip, with or without tags, so the rows line up -->
							<div
								class="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground"
							>
								<span class="inline-flex items-center gap-1" data-testid="group-members">
									<UsersIcon class="size-3.5 shrink-0" aria-hidden="true" />
									{$_('membertags.group_members_count', { values: { count, n: n(count) } })}
								</span>
								<span
									class={cn(
										'inline-flex items-center gap-1',
										g.role === 'moderator' && 'font-medium text-foreground'
									)}
									data-testid="group-role"
								>
									{#if g.role === 'moderator'}
										<ShieldIcon class="size-3.5 shrink-0" aria-hidden="true" />
										{$_('membertags.group_role_moderator')}
									{:else}
										<ShieldOffIcon class="size-3.5 shrink-0" aria-hidden="true" />
										{$_('membertags.group_role_none')}
									{/if}
								</span>
								{#if tags.length}
									<span class="flex min-w-0 flex-wrap items-center gap-1" data-testid="group-tags">
										{#each tags as t (t.key)}
											<MemberTagChip tag={t} />
										{/each}
									</span>
								{/if}
							</div>
						</div>
						<div class="flex shrink-0 items-center gap-0.5">
							<Button
								variant="ghost"
								size="icon-sm"
								href={href(editPath('groups', g.key, current))}
								aria-label={$_('membertags.group_edit', { values: { name: nameOf(g) } })}
								data-edit
							>
								<PencilIcon />
							</Button>
							<Button
								variant="ghost"
								size="icon-sm"
								class="text-destructive"
								disabled={deleting || needsUpdate}
								aria-label={$_('membertags.group_delete_named', { values: { name: nameOf(g) } })}
								data-testid="group-delete"
								onclick={() => deleteDialog?.ask(g)}
							>
								<TrashIcon />
							</Button>
						</div>
					</li>
				{/each}
			</ul>
			<Pager
				page={current}
				count={pages}
				href={pageHref}
				label={$_('membertags.groups_pages')}
				onpage={toPage}
			/>
		{/if}
	</section>
</div>

<!-- after a delete the row and its Delete button are gone: the focus goes to the list -->
<DeleteGroupDialog bind:this={deleteDialog} bind:busy={deleting} refocus={() => list} />
