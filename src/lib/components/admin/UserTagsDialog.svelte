<!--
  "Tags for <name>", from a row of the Users page (member tags spec, "Admin: Users page"). It
  reads the person's `/people` record and the groups fresh when it opens, then shows a checklist
  of the custom tags given to them directly (built-ins follow roles and threads, so they are
  never offered) and, read-only below it, what each of their groups gives ("From Mod team":
  Moderator and its tags). Saving stores the direct tags and recalculates the person; a save
  that couldn't update everything toasts and says so here, with a Close button. `ask(user)`
  opens it. Works on every account, the admin's own and outside-the-forum ones included.
  Props: busy ($bindable, true while saving), onsaved?(user) (after every save that wrote
  something, so the page can read the row again).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import UsersRoundIcon from '@lucide/svelte/icons/users-round';
	import MemberTagChip from '$lib/components/forum/MemberTagChip.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { editPath, groupTags, sameSet } from '$lib/forum/admin/adminLists';
	import { listGroups } from '$lib/forum/admin/groups';
	import { getPerson, setDirectTags } from '$lib/forum/admin/people';
	import { directTags, groupNames } from '$lib/forum/admin/userTags';
	import type { ForumUser } from '$lib/forum/admin/users';
	import { builtinNames } from '$lib/forum/badges/display';
	import { i18n } from '$lib/i18n';
	import { defaultMemberTags } from '$lib/model/defaults';
	import type { MemberGroup } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { notifyError } from './notify';
	import TagChecklist from './TagChecklist.svelte';

	interface Props {
		busy?: boolean;
		onsaved?: (user: ForumUser) => void;
	}

	let { busy = $bindable(false), onsaved }: Props = $props();

	let target = $state<ForumUser | null>(null);
	let open = $state(false);
	/** What the dialog opened with: the direct tags stored, and the person's groups. */
	let loaded = $state.raw<{ direct: string[]; groups: MemberGroup[] } | null>(null);
	let loadFailed = $state(false);
	let selected = $state<string[]>([]);
	/** The save went through only in part: the dialog says so and only closes. */
	let failed = $state(false);
	let reading = 0;

	const order = $derived(forum.settings?.member_tags ?? []);
	const name = $derived(target?.displayname ?? '');
	const changed = $derived(loaded !== null && !sameSet(selected, loaded.direct));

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
			const direct = directTags(person?.tags ?? [], order);
			loaded = { direct, groups: groups.filter((g) => g.members.includes(u.shortname)) };
			selected = direct;
		} catch (e) {
			console.error(`montada: could not read the member tags of ${u.shortname}`, e);
			if (mine === reading) loadFailed = true;
		}
	}

	async function save(): Promise<void> {
		const u = target;
		if (!u || !loaded || busy) return;
		busy = true;
		try {
			const res = await setDirectTags(u.shortname, [...selected]);
			onsaved?.(u);
			if (res.failed.length) {
				failed = true;
				toast.error($_('membertags.user_not_updated', { values: { name: u.displayname } }));
				return;
			}
			toast.success($_('membertags.user_tags_saved', { values: { name: u.displayname } }));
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
		data-testid="user-tags-dialog"
	>
		<Dialog.Header>
			<Dialog.Title>{$_('membertags.user_tags_title', { values: { name } })}</Dialog.Title>
			<Dialog.Description>
				{$_('membertags.user_tags_intro', { values: { name } })}
			</Dialog.Description>
		</Dialog.Header>

		{#if loadFailed}
			<div
				role="alert"
				class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
			>
				<span>{$_('membertags.user_tags_load_failed')}</span>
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
			<fieldset class="flex min-w-0 flex-col gap-2" disabled={busy || failed}>
				<legend class="mb-1 text-sm font-medium">{$_('membertags.user_tags_direct')}</legend>
				<TagChecklist bind:selected disabled={busy || failed} testid="user-tags-checklist" />
				<p class="text-xs text-muted-foreground">
					{$_('membertags.user_tags_builtin_hint', {
						values: {
							names: builtinNames(forum.settings?.member_tags ?? defaultMemberTags(), i18n.locale)
						}
					})}
				</p>
			</fieldset>

			<section class="flex min-w-0 flex-col gap-2" aria-labelledby="user-tags-from-groups">
				<h3 id="user-tags-from-groups" class="text-sm font-medium">
					{$_('membertags.user_tags_from_groups')}
				</h3>
				{#if loaded.groups.length}
					<ul class="flex flex-col gap-2" data-testid="user-tags-groups">
						{#each loaded.groups as g (g.key)}
							{@const tags = groupTags(g.tags, order)}
							<li
								class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm"
							>
								<a
									href={href(editPath('groups', g.key))}
									class="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground underline-offset-4 hover:underline"
								>
									<UsersRoundIcon
										class="size-4 shrink-0 text-muted-foreground"
										aria-hidden="true"
									/>
									<span class="truncate">
										{$_('membertags.user_tags_from_group', {
											values: { name: groupNames([g], i18n.locale) }
										})}
									</span>
								</a>
								{#if g.role === 'moderator'}
									<span class="inline-flex items-center gap-1 text-xs font-medium">
										<ShieldIcon class="size-3.5 shrink-0" aria-hidden="true" />
										{$_('membertags.group_role_moderator')}
									</span>
								{/if}
								{#if tags.length}
									<span class="flex min-w-0 flex-wrap items-center gap-1">
										{#each tags as t (t.key)}
											<MemberTagChip tag={t} />
										{/each}
									</span>
								{:else if g.role !== 'moderator'}
									<span class="text-xs text-muted-foreground">
										{$_('membertags.user_tags_group_nothing')}
									</span>
								{/if}
							</li>
						{/each}
					</ul>
					<p class="text-xs text-muted-foreground">{$_('membertags.user_tags_groups_hint')}</p>
				{:else}
					<p class="text-sm text-muted-foreground">{$_('membertags.user_tags_no_groups')}</p>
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
				<Button disabled={busy || !changed} onclick={save} data-testid="user-tags-save">
					{#if busy}<LoaderIcon class="animate-spin" aria-hidden="true" />{/if}
					{$_('common.save')}
				</Button>
			{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
