<!--
  "Custom roles for <name>", from a row of the Users page. It reads the person's `/people`
  record and the groups fresh when it opens, then shows a checklist of the live custom roles
  given to them directly and, read-only below it, the ones their groups give ("From Mod team").
  Saving stores the direct roles and recalculates the person (no server sign-in: the forum admin
  may grant custom roles). On the caller's own account and on one holding roles from outside the
  forum the bookkeeping changes no role: the dialog says so, and the roles are stored all the
  same. A save that couldn't update everything toasts and says so here, with a Close button.
  `ask(user)` opens it.
  Props: busy ($bindable, true while saving), onsaved?(user) (after every save that wrote
  something, so the page can read the row again).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import UsersRoundIcon from '@lucide/svelte/icons/users-round';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { editPath, sameSet } from '$lib/forum/admin/adminLists';
	import { listGroups } from '$lib/forum/admin/groups';
	import { getPerson, setDirectCustomRoles } from '$lib/forum/admin/people';
	import { customRoleLabel, customRolesFromGroups, groupNames } from '$lib/forum/admin/userTags';
	import { manageBlock, type ForumUser } from '$lib/forum/admin/users';
	import { liveRoleKeys } from '$lib/forum/badges/rules';
	import { i18n } from '$lib/i18n';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import CustomRoleChecklist from './CustomRoleChecklist.svelte';
	import { notifyError } from './notify';

	interface Props {
		busy?: boolean;
		onsaved?: (user: ForumUser) => void;
	}

	let { busy = $bindable(false), onsaved }: Props = $props();

	let target = $state<ForumUser | null>(null);
	let open = $state(false);
	/** What the dialog opened with: the direct roles stored (live ones), and the person's groups. */
	let loaded = $state.raw<{
		direct: string[];
		groups: ReturnType<typeof customRolesFromGroups>;
	} | null>(null);
	let loadFailed = $state(false);
	let selected = $state<string[]>([]);
	/** The save went through only in part: the dialog says so and only closes. */
	let failed = $state(false);
	let reading = 0;

	const defs = $derived(forum.settings?.custom_roles ?? []);
	const name = $derived(target?.displayname ?? '');
	const changed = $derived(loaded !== null && !sameSet(selected, loaded.direct));
	const block = $derived(
		target
			? manageBlock(
					target,
					session.user?.shortname ?? null,
					defs.map((d) => d.key)
				)
			: null
	);
	const labelOf = (key: string) => {
		const d = defs.find((x) => x.key === key);
		return d ? customRoleLabel(d, i18n.locale) : key;
	};

	export function ask(u: ForumUser): void {
		target = u;
		failed = false;
		open = true;
		void read(u);
	}

	async function read(u: ForumUser): Promise<void> {
		const mine = ++reading;
		loaded = null;
		loadFailed = false;
		try {
			const [person, groups] = await Promise.all([getPerson(u.shortname), listGroups()]);
			if (mine !== reading) return;
			const live = liveRoleKeys(defs);
			const direct = (person?.custom_roles ?? []).filter((k) => live.includes(k));
			loaded = { direct, groups: customRolesFromGroups(u.shortname, groups, defs) };
			selected = direct;
		} catch (e) {
			console.error(`montada: could not read the custom roles of ${u.shortname}`, e);
			if (mine === reading) loadFailed = true;
		}
	}

	async function save(): Promise<void> {
		const u = target;
		if (!u || !loaded || busy) return;
		busy = true;
		try {
			const res = await setDirectCustomRoles(u.shortname, [...selected]);
			onsaved?.(u);
			if (res.failed.length) {
				failed = true;
				toast.error($_('membertags.user_not_updated', { values: { name: u.displayname } }));
				return;
			}
			toast.success($_('membertags.custom_roles_saved', { values: { name: u.displayname } }));
			open = false;
		} catch (e) {
			notifyError(e);
		} finally {
			busy = false;
		}
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content
		showCloseButton={false}
		class="sm:max-w-lg"
		escapeKeydownBehavior={busy ? 'ignore' : 'close'}
		interactOutsideBehavior={busy ? 'ignore' : 'close'}
		data-testid="user-roles-dialog"
	>
		<Dialog.Header>
			<Dialog.Title>{$_('membertags.custom_roles_title', { values: { name } })}</Dialog.Title>
			<Dialog.Description>
				{$_('membertags.custom_roles_intro', { values: { name } })}
			</Dialog.Description>
		</Dialog.Header>

		{#if loadFailed}
			<div
				role="alert"
				class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
			>
				<span>{$_('membertags.custom_roles_load_failed')}</span>
				<Button variant="outline" size="sm" onclick={() => target && read(target)}>
					{$_('common.retry')}
				</Button>
			</div>
		{:else if !loaded}
			<div class="flex flex-col gap-3" aria-busy="true">
				<Skeleton class="h-4 w-32" />
				<Skeleton class="h-9 w-full" />
				<Skeleton class="h-4 w-24" />
				<Skeleton class="h-6 w-full" />
			</div>
		{:else}
			{#if block}
				<p class="text-sm text-muted-foreground" data-testid="user-roles-note">
					{$_(
						block === 'self'
							? 'membertags.role_not_changed_self'
							: 'membertags.role_not_changed_foreign'
					)}
				</p>
			{/if}
			<fieldset class="flex min-w-0 flex-col gap-2" disabled={busy || failed}>
				<legend class="mb-1 text-sm font-medium">{$_('membertags.custom_roles_direct')}</legend>
				<CustomRoleChecklist
					bind:selected
					disabled={busy || failed}
					testid="user-roles-checklist"
				/>
			</fieldset>

			<section class="flex min-w-0 flex-col gap-2" aria-labelledby="user-roles-from-groups">
				<h3 id="user-roles-from-groups" class="text-sm font-medium">
					{$_('membertags.custom_roles_from_groups')}
				</h3>
				{#if loaded.groups.length}
					<ul class="flex flex-col gap-2" data-testid="user-roles-groups">
						{#each loaded.groups as r (`${r.key}:${r.group.key}`)}
							<li
								class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm"
							>
								<Badge variant="outline">{labelOf(r.key)}</Badge>
								<a
									href={href(editPath('groups', r.group.key))}
									class="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
								>
									<UsersRoundIcon class="size-4 shrink-0" aria-hidden="true" />
									<span class="truncate">
										{$_('membertags.user_tags_from_group', {
											values: { name: groupNames([r.group], i18n.locale) }
										})}
									</span>
								</a>
							</li>
						{/each}
					</ul>
					<p class="text-xs text-muted-foreground">{$_('membertags.user_tags_groups_hint')}</p>
				{:else}
					<p class="text-sm text-muted-foreground">{$_('membertags.custom_roles_no_groups')}</p>
				{/if}
			</section>
		{/if}

		{#if failed}
			<div
				class="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
				role="alert"
			>
				<TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
				<p>{$_('membertags.user_not_updated', { values: { name } })}</p>
			</div>
		{/if}

		<Dialog.Footer>
			{#if failed}
				<Button onclick={() => (open = false)}>{$_('common.close')}</Button>
			{:else}
				<Button variant="ghost" disabled={busy} onclick={() => (open = false)}>
					{$_('customize.cancel')}
				</Button>
				<Button disabled={busy || !changed} onclick={save} data-testid="user-roles-save">
					{#if busy}<LoaderIcon class="animate-spin" aria-hidden="true" />{/if}
					{$_('common.save')}
				</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
