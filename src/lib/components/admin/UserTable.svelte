<!--
  The users list: name and username (and the person's member tags as chips), role, status,
  join date, and a row menu (set role, Tags…, Custom roles…, ban/unban). The menu only reports intents; the
  page confirms and runs them.
  The role control sets the person's own role: a row whose role a group raises above it says so
  ("through Mod team") and its menu ticks the own role. No role or ban items on your own row,
  nor on an account holding a role or group from outside the forum (dmart refuses those changes
  to a forum admin, and so does the service): each says why. Tags… is on every row, those
  included (they still get their tags).
  Props: users, me (the signed-in shortname), busy? (a shortname whose change is in flight),
  tags? (each user's stored member tag keys; null or missing shows no chips), raised? (the rows
  a group raises, by shortname), onRole(user, role), onBan(user, banned), onTags?(user) (without
  it, no Tags… item), onRoles?(user) (the same for Custom roles…). The person's custom roles show
  as outline chips under their name, each by its name in the current language (else the other
  one, else its key); a role without a definition is left out. onHistory?(user) adds "History
  and notes…" (the moderation panel) to every row but your own. onWarn?(user), onSuspend?(user)
  and onLift?(user) add Warn…, and Suspend… or Lift suspension, to the rows the role items are on
  (feature 7); a suspended row has no role items (its roles wait for the lift), and its status
  says until when (`until`: the end of each suspension by shortname); one whose record is gone
  (`recordsRead` and not in `until`) has its role items, to set its roles.
  An account the montada_signup plugin locked at sign-up (round 2) says so and why, and its menu
  offers Activate… (onActivate?(user); without it, Unban…) in place of Unban….
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import BanIcon from '@lucide/svelte/icons/ban';
	import CheckIcon from '@lucide/svelte/icons/check';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import HistoryIcon from '@lucide/svelte/icons/book-user';
	import LockKeyholeIcon from '@lucide/svelte/icons/lock-keyhole';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import ShieldIcon from '@lucide/svelte/icons/shield';
	import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
	import TagsIcon from '@lucide/svelte/icons/tags';
	import ShieldPlusIcon from '@lucide/svelte/icons/shield-plus';
	import UserIcon from '@lucide/svelte/icons/user';
	import UserCheckIcon from '@lucide/svelte/icons/user-check';
	import CirclePauseIcon from '@lucide/svelte/icons/circle-pause';
	import CirclePlayIcon from '@lucide/svelte/icons/circle-play';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-exclamation-point';
	import UsersRoundIcon from '@lucide/svelte/icons/users-round';
	import MemberTagChip from '$lib/components/forum/MemberTagChip.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import * as Table from '$lib/components/ui/table';
	import { customRoleLabel, groupNames, type Raised } from '$lib/forum/admin/userTags';
	import { manageBlock, type ForumUser, type StaffRole } from '$lib/forum/admin/users';
	import { displayTags } from '$lib/forum/badges/rules';
	import { i18n } from '$lib/i18n';
	import { userUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';

	interface Props {
		users: ForumUser[];
		me: string | null;
		busy?: string | null;
		tags?: ReadonlyMap<string, string[]> | null;
		raised?: ReadonlyMap<string, Raised>;
		onRole: (user: ForumUser, role: StaffRole) => void;
		onBan: (user: ForumUser, banned: boolean) => void;
		onTags?: (user: ForumUser) => void;
		onRoles?: (user: ForumUser) => void;
		onHistory?: (user: ForumUser) => void;
		onWarn?: (user: ForumUser) => void;
		onSuspend?: (user: ForumUser) => void;
		onLift?: (user: ForumUser) => void;
		onActivate?: (user: ForumUser) => void;
		until?: ReadonlyMap<string, number>;
		/** `until` was read (feature 7): a suspended row missing from it has lost its record. */
		recordsRead?: boolean;
	}

	let {
		users,
		me,
		busy = null,
		tags = null,
		raised = new Map(),
		onRole,
		onBan,
		onTags,
		onRoles,
		onHistory,
		onWarn,
		onSuspend,
		onLift,
		onActivate,
		until = new Map(),
		recordsRead = false
	}: Props = $props();
	const stamp = $derived(
		new Intl.DateTimeFormat(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
			dateStyle: 'medium',
			timeStyle: 'short'
		})
	);

	const ROLES: { role: StaffRole; key: string; icon: typeof UserIcon }[] = [
		{ role: 'member', key: 'admin.users_make_member', icon: UserIcon },
		{ role: 'moderator', key: 'admin.users_make_moderator', icon: ShieldIcon },
		{ role: 'admin', key: 'admin.users_make_admin', icon: ShieldCheckIcon }
	];

	const joined = $derived(
		new Intl.DateTimeFormat(i18n.locale === 'ar' ? 'ar-u-nu-latn' : 'en', { dateStyle: 'medium' })
	);
	const order = $derived(forum.settings?.member_tags ?? []);
	/** Every custom role definition's key: a custom role with one is the forum's own. */
	const known = $derived((forum.settings?.custom_roles ?? []).map((r) => r.key));
	/** The role chips of a person: the roles they hold that have a definition, in its order. */
	const rolesOf = (u: ForumUser) =>
		(forum.settings?.custom_roles ?? []).filter((r) => u.custom.includes(r.key));
	const chipsOf = (user: string) => {
		const stored = tags?.get(user);
		return stored ? displayTags({ stored, isAuthor: false, order }) : [];
	};
</script>

<Table.Root>
	<Table.Header>
		<Table.Row>
			<Table.Head class="text-start">{$_('admin.users_col_user')}</Table.Head>
			<Table.Head class="text-start">{$_('admin.users_col_role')}</Table.Head>
			<Table.Head class="text-start">{$_('admin.users_col_status')}</Table.Head>
			<Table.Head class="text-start">{$_('admin.users_col_joined')}</Table.Head>
			<Table.Head class="w-12 text-end">
				<span class="sr-only">{$_('admin.users_col_actions')}</span>
			</Table.Head>
		</Table.Row>
	</Table.Header>
	<Table.Body>
		{#each users as u (u.shortname)}
			{@const chips = chipsOf(u.shortname)}
			{@const roles = rolesOf(u)}
			{@const lift = raised.get(u.shortname)}
			{@const block = manageBlock(u, me, known)}
			<Table.Row data-testid="user-row" data-user={u.shortname}>
				<Table.Cell>
					<div class="flex min-w-0 flex-col">
						<a
							href={href(userUrl(u.shortname) as `/${string}`)}
							class="truncate font-medium text-foreground hover:underline"
						>
							<bdi>{u.displayname}</bdi>
						</a>
						<span class="truncate text-xs text-muted-foreground">
							<bdi>@{u.shortname}</bdi>
							{#if u.email}
								· <bdi>{u.email}</bdi>
							{/if}
						</span>
						{#if roles.length}
							<span class="mt-1 flex flex-wrap items-center gap-1" data-testid="user-custom-roles">
								{#each roles as r (r.key)}
									<Badge variant="outline" data-role={r.key}>
										{customRoleLabel(r, i18n.locale)}
									</Badge>
								{/each}
							</span>
						{/if}
						{#if chips.length}
							<span class="mt-1 flex flex-wrap items-center gap-1" data-testid="user-tags">
								{#each chips as t (t.key)}
									<MemberTagChip tag={t} />
								{/each}
							</span>
						{/if}
					</div>
				</Table.Cell>
				<Table.Cell>
					<div class="flex flex-col items-start gap-1">
						<Badge variant={u.role === 'member' ? 'outline' : 'secondary'}>
							{$_(`admin.users_role_${u.role}`)}
						</Badge>
						{#if lift}
							<span
								class="inline-flex items-center gap-1 text-xs text-muted-foreground"
								data-testid="user-role-through"
							>
								<UsersRoundIcon class="size-3.5 shrink-0" aria-hidden="true" />
								{$_('membertags.role_through', {
									values: { groups: groupNames(lift.groups, i18n.locale) }
								})}
							</span>
						{/if}
					</div>
				</Table.Cell>
				<Table.Cell>
					{#if u.banned && u.signupLock}
						<Badge
							variant="outline"
							class="border-destructive/50 text-destructive"
							title={$_(`invitesadmin.lock_${u.signupLock}`)}
							data-testid="user-signup-locked"
						>
							{$_('invitesadmin.status_locked')}
						</Badge>
						<span class="sr-only">{$_(`invitesadmin.lock_${u.signupLock}`)}</span>
					{:else if u.banned}
						<Badge variant="destructive">{$_('admin.users_status_banned')}</Badge>
					{:else if u.suspended}
						{@const end = until.get(u.shortname)}
						<Badge variant="destructive" data-testid="user-suspended">
							{end
								? $_('suspensions.status_suspended_until', {
										values: { date: stamp.format(new Date(end)) }
									})
								: recordsRead
									? $_('suspensions.status_record_missing')
									: $_('suspensions.status_suspended')}
						</Badge>
					{:else}
						<span class="text-muted-foreground">{$_('admin.users_status_active')}</span>
					{/if}
				</Table.Cell>
				<Table.Cell class="text-muted-foreground tabular-nums">
					{u.createdAt.getTime() > 0 ? joined.format(u.createdAt) : ''}
				</Table.Cell>
				<Table.Cell class="text-end">
					{#if busy === u.shortname}
						<LoaderIcon
							class="ms-auto size-4 animate-spin text-muted-foreground"
							aria-hidden="true"
						/>
					{:else}
						<div class="flex items-center justify-end gap-2">
							{#if block === 'self'}
								<span
									class="text-xs whitespace-nowrap text-muted-foreground"
									title={$_('admin.users_self_hint')}
								>
									{$_('admin.users_you')}
									<span class="sr-only">{$_('admin.users_self_hint')}</span>
								</span>
							{:else if block === 'foreign'}
								<span
									class="inline-flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground"
									title={$_('admin.users_protected_hint')}
									data-testid="user-protected"
								>
									<LockKeyholeIcon class="size-3.5 shrink-0" aria-hidden="true" />
									{$_('admin.users_protected')}
									<span class="sr-only">{$_('admin.users_protected_hint')}</span>
								</span>
							{/if}
							{#if !block || onTags || onRoles || (onHistory && block !== 'self')}
								{@const own = lift?.own ?? u.role}
								<DropdownMenu.Root dir={i18n.dir}>
									<DropdownMenu.Trigger>
										{#snippet child({ props })}
											<Button
												{...props}
												variant="ghost"
												size="icon-sm"
												aria-label={$_('admin.users_actions_for', {
													values: { name: u.displayname }
												})}
												disabled={busy !== null}
											>
												<EllipsisIcon />
											</Button>
										{/snippet}
									</DropdownMenu.Trigger>
									<DropdownMenu.Content align="end" class="w-56">
										<!-- a suspended account's roles wait for the lift, unless its record is gone -->
										{#if !block && (!u.suspended || (recordsRead && !until.has(u.shortname)))}
											<DropdownMenu.Label>
												{$_(lift ? 'membertags.own_role_label' : 'admin.users_set_role')}
											</DropdownMenu.Label>
											{#each ROLES as r (r.role)}
												<DropdownMenu.Item
													disabled={own === r.role}
													onSelect={() => onRole(u, r.role)}
												>
													<r.icon />
													<span>{$_(r.key)}</span>
													{#if own === r.role}
														<CheckIcon class="ms-auto" />
													{/if}
												</DropdownMenu.Item>
											{/each}
										{/if}
										{#if onTags || onRoles}
											{#if !block}<DropdownMenu.Separator />{/if}
											{#if onTags}
												<DropdownMenu.Item onSelect={() => onTags(u)} data-testid="user-tags-item">
													<TagsIcon />
													<span>{$_('membertags.user_tags_menu')}</span>
												</DropdownMenu.Item>
											{/if}
											{#if onRoles}
												<DropdownMenu.Item
													onSelect={() => onRoles(u)}
													data-testid="user-roles-item"
												>
													<ShieldPlusIcon />
													<span>{$_('membertags.custom_roles_menu')}</span>
												</DropdownMenu.Item>
											{/if}
										{/if}
										{#if onHistory && block !== 'self'}
											<DropdownMenu.Separator />
											<DropdownMenu.Item
												onSelect={() => onHistory(u)}
												data-testid="user-history-item"
											>
												<HistoryIcon />
												<span>{$_('modlog.open_history')}</span>
											</DropdownMenu.Item>
										{/if}
										{#if !block && (onWarn || onSuspend || onLift)}
											<DropdownMenu.Separator />
											{#if onWarn}
												<DropdownMenu.Item onSelect={() => onWarn(u)} data-testid="user-warn-item">
													<TriangleAlertIcon />
													<span>{$_('suspensions.warn')}</span>
												</DropdownMenu.Item>
											{/if}
											{#if u.suspended && onLift}
												<DropdownMenu.Item onSelect={() => onLift(u)} data-testid="user-lift-item">
													<CirclePlayIcon />
													<span>{$_('suspensions.lift')}</span>
												</DropdownMenu.Item>
											{:else if !u.suspended && onSuspend}
												<DropdownMenu.Item
													variant="destructive"
													onSelect={() => onSuspend(u)}
													data-testid="user-suspend-item"
												>
													<CirclePauseIcon />
													<span>{$_('suspensions.suspend')}</span>
												</DropdownMenu.Item>
											{/if}
										{/if}
										{#if !block}
											<DropdownMenu.Separator />
											{#if u.banned && u.signupLock}
												<DropdownMenu.Item
													onSelect={() => (onActivate ? onActivate(u) : onBan(u, false))}
													data-testid="user-activate-item"
												>
													<UserCheckIcon />
													<span>{$_('invitesadmin.activate')}</span>
												</DropdownMenu.Item>
											{:else if u.banned}
												<DropdownMenu.Item onSelect={() => onBan(u, false)}>
													<UserCheckIcon />
													<span>{$_('admin.users_unban')}</span>
												</DropdownMenu.Item>
											{:else}
												<DropdownMenu.Item variant="destructive" onSelect={() => onBan(u, true)}>
													<BanIcon />
													<span>{$_('admin.users_ban')}</span>
												</DropdownMenu.Item>
											{/if}
										{/if}
									</DropdownMenu.Content>
								</DropdownMenu.Root>
							{/if}
						</div>
					{/if}
				</Table.Cell>
			</Table.Row>
		{/each}
	</Table.Body>
</Table.Root>
