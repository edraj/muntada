<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import MailPlusIcon from '@lucide/svelte/icons/mail-plus';
	import SearchIcon from '@lucide/svelte/icons/search';
	import TicketIcon from '@lucide/svelte/icons/ticket';
	import XIcon from '@lucide/svelte/icons/x';
	import UsersIcon from '@lucide/svelte/icons/users';
	import MemberTagsUpdateHint from '$lib/components/admin/MemberTagsUpdateHint.svelte';
	import UserRolesDialog from '$lib/components/admin/UserRolesDialog.svelte';
	import UserTable from '$lib/components/admin/UserTable.svelte';
	import UserTagsDialog from '$lib/components/admin/UserTagsDialog.svelte';
	import MemberModPanel from '$lib/components/moderation/MemberModPanel.svelte';
	import ModActionDialogs from '$lib/components/moderation/ModActionDialogs.svelte';
	import { listSuspensions, probeSuspensions, sweepExpired } from '$lib/forum/suspensions';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { DmartError } from '$lib/dmart/client';
	import { formatNumber } from '$lib/format';
	import { peopleOf } from '$lib/forum/admin/badgeData';
	import { recalc } from '$lib/forum/admin/bookkeeping';
	import { listGroups } from '$lib/forum/admin/groups';
	import { setOwnRole } from '$lib/forum/admin/people';
	import { adminErrorKey } from '$lib/forum/admin/settingsAdmin';
	import {
		customRoleLabel,
		groupNames,
		keptBy,
		needsRepair,
		raisedBy,
		roleChanges,
		type Raised,
		type RoleChange
	} from '$lib/forum/admin/userTags';
	import {
		FOREIGN_ROLES,
		NOT_FOUND,
		SELF,
		USERS_PAGE,
		activateAccount,
		forumAccounts,
		inviteUser,
		isValidEmail,
		isValidUsername,
		listForumUsers,
		setBanned,
		setForumRoles,
		type ForumUser,
		type StaffRole
	} from '$lib/forum/admin/users';
	import { fetchBadges } from '$lib/forum/badges/public';
	import { probeMemberTags, type MemberTagsState } from '$lib/forum/upgrade';
	import { i18n } from '$lib/i18n';
	import { CUSTOM_ROLE_KEY } from '$lib/model/customRoles';
	import { href } from '$lib/nav';
	import type { MemberGroup, PersonRecord } from '$lib/model/types';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	/* ------------------------------------------------------------ list */

	let q = $state('');
	let items = $state.raw<ForumUser[]>([]);
	let total = $state(0);
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let request = 0;

	/** `?role=<key>`: only the people holding that custom role (a bad key filters nothing). */
	const roleFilter = $derived.by(() => {
		const r = page.url.searchParams.get('role');
		return r && CUSTOM_ROLE_KEY.test(r) ? r : null;
	});
	const filterName = $derived.by(() => {
		const d = (forum.settings?.custom_roles ?? []).find((r) => r.key === roleFilter);
		return d ? customRoleLabel(d, i18n.locale) : (roleFilter ?? '');
	});

	async function load(reset: boolean): Promise<void> {
		const mine = ++request;
		const search = q.trim();
		loading = true;
		loadError = null;
		try {
			const page = await listForumUsers({
				search,
				role: roleFilter ?? undefined,
				offset: reset ? 0 : items.length,
				limit: USERS_PAGE
			});
			if (mine !== request) return;
			const seen = new Set(reset ? [] : items.map((u) => u.shortname));
			const fresh = page.items.filter((u) => !seen.has(u.shortname));
			items = reset ? page.items : [...items, ...fresh];
			total = page.total;
			void readTags(reset ? page.items : fresh);
		} catch (e) {
			if (mine === request) loadError = e instanceof Error ? e.message : String(e);
		} finally {
			if (mine === request) loading = false;
		}
	}

	// load at once, then again on each search term (debounced)
	let firstLoad = true;
	$effect(() => {
		void q;
		void roleFilter;
		const t = setTimeout(() => void load(true), firstLoad ? 0 : 300);
		firstLoad = false;
		return () => clearTimeout(t);
	});

	const num = (n: number) => formatNumber(n, i18n.locale);

	/* ------------------------------------------------------------ member tags */

	/**
	 * Whether the forum has member tags' data yet (ruling R16): before "Update forum" there are no
	 * tags, groups or /people records, so the page shows a hint instead and changes roles the way
	 * it did before member tags. Checked once per visit; an `unknown` answer (the check failed)
	 * is checked again by the next list load or role change.
	 */
	let tagsState = $state<MemberTagsState | null>(null);
	let probing: Promise<MemberTagsState> | null = null;

	function forumState(): Promise<MemberTagsState> {
		probing ??= probeMemberTags().then((s) => {
			tagsState = s;
			if (s === 'unknown') probing = null;
			return s;
		});
		return probing;
	}

	/** Each listed user's stored member tag keys (their /badges entry; [] without one). */
	let stored = $state.raw<Map<string, string[]>>(new Map());
	/** /badges could be read: the forum has member tags (chips, Tags…, the repair). */
	let tagsRead = $state(false);
	/** The rows a group raises above their own role ("Moderator through Mod team"). */
	let raised = $state.raw<Map<string, Raised>>(new Map());
	/** Users this visit already tried to repair: each is tried once, not on every search. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
	const repairTried = new Set<string>();
	let groupsRead: Promise<MemberGroup[] | null> | null = null;
	/** The groups, once read (for the role confirm). */
	let groups = $state.raw<MemberGroup[] | null>(null);

	/** Every group, read once per visit (null when it can't be read: no notes then). */
	function pageGroups(): Promise<MemberGroup[] | null> {
		groupsRead ??= listGroups().then(
			(gs) => (groups = gs),
			(e) => {
				console.error('montada: could not read the member groups', e);
				return null;
			}
		);
		return groupsRead;
	}

	/**
	 * After a page of users loads: their stored tags (one /badges query for the page), the
	 * "through <group>" notes, and a silent repair of everyone whose stored role tag disagrees
	 * with their account's role (a role changed outside Montada): a toast when it fails, and one
	 * per person whose role it changed, naming the new role and the groups behind it (ruling
	 * R17: a Moderator group puts back a moderator demoted outside Montada). A failed /badges
	 * read (a forum without member tags yet) shows and repairs nothing.
	 */
	async function readTags(users: ForumUser[]): Promise<void> {
		// before "Update forum" nothing here exists (a hint says so); unknown: the next load checks
		if (!users.length || (await forumState()) !== 'ready') return;
		let found: Map<string, string[]>;
		try {
			found = await fetchBadges(users.map((u) => u.shortname));
		} catch (e) {
			console.error('montada: could not read the member tags of the users', e);
			return;
		}
		tagsRead = true;
		stored = new Map([...stored, ...found]);
		// before any repair, whose own re-read of the notes must land last
		await readRaised(users);

		const broken = users
			.filter((u) => !repairTried.has(u.shortname))
			.filter((u) => needsRepair(u, found.get(u.shortname) ?? []))
			.map((u) => u.shortname);
		if (!broken.length) return;
		broken.forEach((u) => repairTried.add(u));
		const before = users.filter((u) => broken.includes(u.shortname));
		let failed: string[];
		try {
			failed = (await recalc(broken)).failed;
		} catch (e) {
			console.error('montada: could not repair member tags', e);
			failed = broken;
		}
		if (failed.length) {
			const count = failed.length;
			toast.error($_('membertags.repair_failed', { values: { count, n: num(count) } }));
		}
		await refresh(broken);
		const after = items.filter((u) => broken.includes(u.shortname));
		for (const c of roleChanges(before, after, failed)) toastRoleRepaired(c);
	}

	/** A repair changed this person's role: name them, the role, and the groups behind it. */
	function toastRoleRepaired(c: RoleChange): void {
		const name = c.user.displayname;
		const role = $_(`admin.users_role_${c.to}`);
		const lift = raised.get(c.user.shortname);
		const title = lift
			? $_('membertags.repair_role_through', {
					values: { name, role, groups: groupNames(lift.groups, i18n.locale) }
				})
			: $_('admin.users_role_done', { values: { name, role } });
		toast.info(title, { description: $_('membertags.repair_role_hint') });
	}

	/**
	 * The "through <group>" notes of `users`. Only a moderator whom a Moderator group could
	 * explain can have one, so only their /people records are read (one query).
	 */
	async function readRaised(users: ForumUser[]): Promise<void> {
		const all = await pageGroups();
		if (!all || !users.length) return;
		const maybe = users.filter((u) => raisedBy(u, null, all) !== null);
		let people = new Map<string, PersonRecord>();
		if (maybe.length) {
			try {
				people = await peopleOf(maybe.map((u) => u.shortname));
			} catch (e) {
				console.error('montada: could not read the own roles of the users', e);
				return;
			}
		}
		const names = users.map((u) => u.shortname);
		const read = maybe.flatMap((u) => {
			const r = raisedBy(u, people.get(u.shortname)?.own_role ?? null, all);
			return r ? [[u.shortname, r] as const] : [];
		});
		raised = new Map([...[...raised].filter(([user]) => !names.includes(user)), ...read]);
	}

	/** Reads the rows of `names` again after a change: account, stored tags, the notes. */
	async function refresh(names: string[]): Promise<void> {
		try {
			const accounts = await forumAccounts(names);
			items = items.map((u) => accounts.get(u.shortname) ?? u);
		} catch (e) {
			console.error('montada: could not read the changed accounts again', e);
		}
		try {
			const found = await fetchBadges(names);
			stored = new Map([...stored, ...found]);
			tagsRead = true;
		} catch (e) {
			console.error('montada: could not read the changed member tags again', e);
		}
		await readRaised(items.filter((u) => names.includes(u.shortname)));
	}

	let tagsDialog = $state<ReturnType<typeof UserTagsDialog> | null>(null);
	/* ------------------------------------------------------------ warnings and suspensions */

	/**
	 * Feature 7, once "Update forum" has added it: each suspension's end (the status column), and
	 * on every visit first the suspensions whose end has passed are lifted (dmart has no timer).
	 */
	let suspensionsReady = $state(false);
	let until = $state.raw<ReadonlyMap<string, number>>(new Map());
	let recordsRead = $state(false);
	let modDialogs = $state<ReturnType<typeof ModActionDialogs> | null>(null);
	async function readSuspensions(): Promise<void> {
		try {
			until = new Map((await listSuspensions()).map((x) => [x.user, x.until]));
			recordsRead = true;
		} catch (e) {
			console.warn('montada: could not read the suspensions', e);
		}
	}
	$effect(() => {
		void (async () => {
			if ((await probeSuspensions()) !== 'ready') return;
			suspensionsReady = true;
			const lifted = await sweepExpired(knownRoles()).catch(() => [] as string[]);
			await readSuspensions();
			if (lifted.length) {
				await catchUp(lifted);
				void load(true);
			}
		})();
	});
	/**
	 * Member tags bookkeeping leaves a suspended account alone: once lifted, what changed meanwhile
	 * (its groups) is applied. Best effort; before member tags exist there is nothing to apply.
	 */
	async function catchUp(users: string[]): Promise<void> {
		if ((await forumState()) !== 'ready') return;
		await recalc(users).catch((e) => console.warn('montada: could not recalculate', e));
	}
	async function afterModAction(user: string, action?: string): Promise<void> {
		if (action === 'lift') await catchUp([user]);
		await readSuspensions();
		try {
			const fresh = (await forumAccounts([user])).get(user);
			if (fresh) replace(user, fresh);
		} catch (e) {
			console.warn('montada: could not read the account again', e);
		}
	}
	const whoOf = (u: ForumUser) => ({ shortname: u.shortname, displayname: u.displayname });

	/** The person whose moderation history and notes are open (feature 9). */
	let historyOf = $state<ForumUser | null>(null);
	let historyOpen = $state(false);
	function openHistory(u: ForumUser): void {
		historyOf = u;
		historyOpen = true;
	}
	let rolesDialog = $state<ReturnType<typeof UserRolesDialog> | null>(null);

	/* ------------------------------------------------------------ role / ban */

	type Pending =
		| { kind: 'role'; user: ForumUser; role: StaffRole }
		| { kind: 'ban'; user: ForumUser; banned: boolean }
		| { kind: 'activate'; user: ForumUser };

	let pending = $state<Pending | null>(null);
	let confirmOpen = $state(false);
	let busyUser = $state<string | null>(null);

	function ask(p: Pending) {
		pending = p;
		confirmOpen = true;
	}

	function replace(user: string, change: Partial<ForumUser>) {
		items = items.map((u) => (u.shortname === user ? { ...u, ...change } : u));
	}

	/** Every custom role definition's key: a custom role with one is the forum's own. */
	const knownRoles = () => (forum.settings?.custom_roles ?? []).map((r) => r.key);

	function refusal(e: unknown): { title: string; description?: string } {
		const key = adminErrorKey(e);
		if (key) return { title: $_(key) };
		if (e instanceof DmartError && e.type === FOREIGN_ROLES)
			return { title: $_('admin.users_err_foreign_roles') };
		if (e instanceof DmartError && e.type === SELF) return { title: $_('admin.users_self_hint') };
		if (e instanceof DmartError && e.type === NOT_FOUND)
			return { title: $_('admin.users_err_not_found') };
		return {
			title: $_('admin.users_err_generic'),
			description: e instanceof Error ? e.message : String(e)
		};
	}

	async function confirm() {
		const p = pending;
		if (!p) return;
		confirmOpen = false;
		busyUser = p.user.shortname;
		const name = p.user.displayname;
		try {
			if (p.kind === 'role' && (p.user.suspended || (await forumState()) === 'needs_update')) {
				// before "Update forum" (no groups or /people records yet), or a suspended account
				// whose record is gone (the bookkeeping leaves suspended accounts alone): the plain
				// role path, which takes the suspended role off with it (the custom roles the account
				// holds stay)
				await setForumRoles(p.user.shortname, p.role, p.user.custom, knownRoles());
				replace(p.user.shortname, { role: p.role, suspended: false });
				if (p.user.suspended) await catchUp([p.user.shortname]);
				toast.success(
					$_('admin.users_role_done', {
						values: { name, role: $_(`admin.users_role_${p.role}`) }
					})
				);
			} else if (p.kind === 'role') {
				// the own role; a group can keep the account above it
				const user = p.user.shortname;
				const res = await setOwnRole(user, p.role);
				replace(user, { role: p.role });
				await refresh([user]);
				const lift = raised.get(user);
				const now = items.find((u) => u.shortname === user)?.role;
				if (res.failed.length) {
					toast.error($_('membertags.user_not_updated', { values: { name } }));
				} else if (lift && now !== p.role) {
					toast.success(
						$_('membertags.own_role_kept', {
							values: {
								name,
								own: $_(`admin.users_role_${p.role}`),
								groups: groupNames(lift.groups, i18n.locale)
							}
						})
					);
				} else {
					toast.success(
						$_('admin.users_role_done', {
							values: { name, role: $_(`admin.users_role_${p.role}`) }
						})
					);
				}
			} else if (p.kind === 'activate') {
				// an account the sign-up plugin locked (round 2): let in, not unbanned
				await activateAccount(p.user.shortname, knownRoles());
				replace(p.user.shortname, { banned: false, signupLock: null });
				toast.success($_('invitesadmin.activated_done', { values: { name } }));
			} else {
				await setBanned(p.user.shortname, p.banned, knownRoles());
				replace(p.user.shortname, { banned: p.banned });
				toast.success(
					$_(p.banned ? 'admin.users_banned_done' : 'admin.users_unbanned_done', {
						values: { name }
					})
				);
			}
		} catch (e) {
			const r = refusal(e);
			toast.error(r.title, { description: r.description });
		} finally {
			busyUser = null;
		}
	}

	/* ------------------------------------------------------------ invite */

	let inviteOpen = $state(false);
	let inv = $state({ username: '', email: '', displayname: '' });
	let invTouched = $state(false);
	let inviting = $state(false);
	let invError = $state<string | null>(null);
	let invited = $state<{ name: string; email: string } | null>(null);

	const invUserBad = $derived(!isValidUsername(inv.username.trim()));
	const invEmailBad = $derived(!isValidEmail(inv.email.trim()));

	function openInvite() {
		inv = { username: '', email: '', displayname: '' };
		invTouched = false;
		invError = null;
		invited = null;
		inviteOpen = true;
	}

	async function submitInvite(e: SubmitEvent) {
		e.preventDefault();
		invTouched = true;
		if (invUserBad || invEmailBad || inviting) return;
		inviting = true;
		invError = null;
		try {
			await inviteUser(inv);
			invited = {
				name: inv.displayname.trim() || inv.username.trim(),
				email: inv.email.trim()
			};
			void load(true);
		} catch (err) {
			invError =
				err instanceof DmartError && err.type === 'invalid_username'
					? $_('admin.users_invite_err_username')
					: err instanceof DmartError && err.type === 'invalid_email'
						? $_('admin.users_invite_err_email')
						: err instanceof Error
							? err.message
							: String(err);
		} finally {
			inviting = false;
		}
	}
</script>

<div class="flex flex-col gap-6">
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<h1 class="text-2xl font-semibold tracking-tight">{$_('admin.users_title')}</h1>
			<p class="text-sm text-muted-foreground">{$_('admin.users_subtitle')}</p>
		</div>
		<div class="flex flex-wrap items-center gap-2">
			<!-- invite links (round 2): their own page -->
			<Button href={href('/admin/users/invites')} variant="outline" data-testid="open-invites">
				<TicketIcon />
				{$_('invitesadmin.open')}
			</Button>
			<Button onclick={openInvite}>
				<MailPlusIcon />
				{$_('admin.users_invite')}
			</Button>
		</div>
	</div>

	{#if tagsState === 'needs_update'}
		<MemberTagsUpdateHint />
	{/if}

	<div class="relative max-w-sm">
		<SearchIcon
			class="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
			aria-hidden="true"
		/>
		<Input
			type="search"
			bind:value={q}
			placeholder={$_('admin.users_search_placeholder')}
			aria-label={$_('admin.users_search')}
			class="ps-8"
		/>
	</div>

	{#if roleFilter}
		<div class="flex flex-wrap items-center gap-2" data-testid="users-role-filter">
			<Badge variant="outline" class="h-7 gap-1.5 ps-2.5 pe-1">
				{$_('membertags.filter_role', { values: { role: filterName } })}
				<a
					href={href('/admin/users')}
					class="inline-flex size-5 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
					aria-label={$_('membertags.filter_remove')}
					data-testid="users-role-filter-remove"
				>
					<XIcon class="size-3.5" aria-hidden="true" />
				</a>
			</Badge>
		</div>
	{/if}

	{#if loadError && items.length === 0}
		<div
			role="alert"
			class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
		>
			<span>{$_('admin.users_error_load')} <span class="opacity-80">{loadError}</span></span>
			<Button variant="outline" size="sm" onclick={() => load(true)}>{$_('common.retry')}</Button>
		</div>
	{:else if loading && items.length === 0}
		<div class="flex flex-col gap-2" aria-busy="true">
			{#each [0, 1, 2, 3] as i (i)}
				<Skeleton class="h-12 w-full" />
			{/each}
		</div>
	{:else if items.length === 0}
		<EmptyState
			icon={UsersIcon}
			title={$_('admin.users_empty')}
			description={q.trim()
				? $_('admin.users_empty_search', { values: { q: q.trim() } })
				: undefined}
		/>
	{:else}
		<div class="rounded-xl border border-border">
			<UserTable
				users={items}
				me={session.user?.shortname ?? null}
				busy={busyUser}
				tags={tagsRead ? stored : null}
				{raised}
				onRole={(user, role) => ask({ kind: 'role', user, role })}
				onBan={(user, banned) => ask({ kind: 'ban', user, banned })}
				onActivate={(user) => ask({ kind: 'activate', user })}
				onTags={tagsRead ? (user) => tagsDialog?.ask(user) : undefined}
				onRoles={tagsRead ? (user) => rolesDialog?.ask(user) : undefined}
				onHistory={openHistory}
				{until}
				{recordsRead}
				onWarn={suspensionsReady ? (u) => modDialogs?.warn(whoOf(u)) : undefined}
				onSuspend={suspensionsReady ? (u) => modDialogs?.suspend(whoOf(u)) : undefined}
				onLift={suspensionsReady ? (u) => modDialogs?.lift(whoOf(u)) : undefined}
			/>
		</div>
		<div class="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
			<span class="tabular-nums">
				{$_('admin.users_count', {
					values: { shown: num(items.length), total: num(Math.max(total, items.length)) }
				})}
			</span>
			{#if items.length < total}
				<Button variant="outline" size="sm" disabled={loading} onclick={() => load(false)}>
					{$_('admin.users_load_more')}
				</Button>
			{/if}
		</div>
		{#if loadError}
			<p role="alert" class="text-sm text-destructive">
				{$_('admin.users_error_load')} <span class="opacity-80">{loadError}</span>
			</p>
		{/if}
	{/if}
</div>

<!-- confirm a role change or a ban -->
<Dialog.Root bind:open={confirmOpen}>
	<Dialog.Content showCloseButton={false}>
		{#if pending}
			{@const name = pending.user.displayname}
			<Dialog.Header>
				{#if pending.kind === 'role'}
					{@const role = $_(`admin.users_role_${pending.role}`)}
					{@const keep = groups ? keptBy(pending.user.shortname, pending.role, groups) : []}
					<Dialog.Title>{$_('admin.users_role_title', { values: { name } })}</Dialog.Title>
					<Dialog.Description class="grid gap-1">
						{#if keep.length}
							<!-- a group keeps them above the own role chosen: no "becomes" -->
							<span>
								{$_('membertags.own_role_confirm', {
									values: { name, role, groups: groupNames(keep, i18n.locale) }
								})}
							</span>
						{:else}
							<span>{$_('admin.users_role_body', { values: { name, role } })}</span>
							<span>{$_(`admin.users_role_body_${pending.role}`)}</span>
						{/if}
					</Dialog.Description>
				{:else if pending.kind === 'activate'}
					<Dialog.Title>{$_('invitesadmin.activate_title', { values: { name } })}</Dialog.Title>
					<Dialog.Description class="grid gap-1">
						<span>{$_('invitesadmin.activate_body')}</span>
						{#if pending.user.signupLock}
							<span>{$_(`invitesadmin.lock_${pending.user.signupLock}`)}</span>
						{/if}
					</Dialog.Description>
				{:else if pending.banned}
					<Dialog.Title>{$_('admin.users_ban_title', { values: { name } })}</Dialog.Title>
					<Dialog.Description>{$_('admin.users_ban_body')}</Dialog.Description>
				{:else}
					<Dialog.Title>{$_('admin.users_unban_title', { values: { name } })}</Dialog.Title>
					<Dialog.Description>{$_('admin.users_unban_body')}</Dialog.Description>
				{/if}
			</Dialog.Header>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => (confirmOpen = false)}>
					{$_('common.cancel')}
				</Button>
				{#if pending.kind === 'role'}
					<Button onclick={confirm}>{$_('admin.users_role_confirm')}</Button>
				{:else if pending.kind === 'activate'}
					<Button onclick={confirm} data-testid="user-activate-confirm">
						{$_('invitesadmin.activate_confirm')}
					</Button>
				{:else if pending.banned}
					<Button variant="destructive" onclick={confirm}>{$_('admin.users_ban_confirm')}</Button>
				{:else}
					<Button onclick={confirm}>{$_('admin.users_unban_confirm')}</Button>
				{/if}
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<!-- warn, suspend, lift (feature 7) -->
<ModActionDialogs bind:this={modDialogs} ondone={(a, user) => void afterModAction(user, a)} />

<!-- a person's moderation history and notes (feature 9) -->
<Dialog.Root bind:open={historyOpen}>
	<Dialog.Content class="max-h-[85vh] overflow-y-auto sm:max-w-xl">
		{#if historyOf}
			<Dialog.Header>
				<Dialog.Title>
					{$_('modlog.history_dialog_title', { values: { name: historyOf.displayname } })}
				</Dialog.Title>
			</Dialog.Header>
			<MemberModPanel
				user={historyOf.shortname}
				name={historyOf.displayname}
				framed={false}
				onchange={(a) => historyOf && void afterModAction(historyOf.shortname, a)}
			/>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<!-- a person's direct tags -->
<UserTagsDialog bind:this={tagsDialog} onsaved={(u) => void refresh([u.shortname])} />

<!-- a person's direct custom roles -->
<UserRolesDialog bind:this={rolesDialog} onsaved={(u) => void refresh([u.shortname])} />

<!-- invite -->
<Dialog.Root bind:open={inviteOpen}>
	<Dialog.Content
		showCloseButton={false}
		escapeKeydownBehavior={inviting ? 'ignore' : 'close'}
		interactOutsideBehavior={inviting ? 'ignore' : 'close'}
	>
		{#if invited}
			<Dialog.Header>
				<Dialog.Title>{$_('admin.users_invite_done_title')}</Dialog.Title>
				<Dialog.Description>
					{$_('admin.users_invite_done_body', {
						values: { name: invited.name, email: invited.email }
					})}
				</Dialog.Description>
			</Dialog.Header>
			<Dialog.Footer>
				<Button variant="outline" onclick={openInvite}>{$_('admin.users_invite_another')}</Button>
				<Button onclick={() => (inviteOpen = false)}>{$_('common.close')}</Button>
			</Dialog.Footer>
		{:else}
			<form class="grid gap-4" onsubmit={submitInvite} novalidate>
				<Dialog.Header>
					<Dialog.Title>{$_('admin.users_invite_title')}</Dialog.Title>
					<Dialog.Description>{$_('admin.users_invite_desc')}</Dialog.Description>
				</Dialog.Header>

				<div class="grid gap-1.5">
					<Label for="invite-username">{$_('admin.users_invite_username')}</Label>
					<Input
						id="invite-username"
						bind:value={inv.username}
						autocomplete="off"
						dir="auto"
						required
						aria-invalid={invTouched && invUserBad}
						aria-describedby="invite-username-hint"
					/>
					<p
						id="invite-username-hint"
						class={invTouched && invUserBad
							? 'text-xs text-destructive'
							: 'text-xs text-muted-foreground'}
					>
						{invTouched && invUserBad
							? $_('admin.users_invite_err_username')
							: $_('admin.users_invite_username_hint')}
					</p>
				</div>

				<div class="grid gap-1.5">
					<Label for="invite-email">{$_('admin.users_invite_email')}</Label>
					<Input
						id="invite-email"
						type="email"
						bind:value={inv.email}
						autocomplete="off"
						dir="ltr"
						required
						aria-invalid={invTouched && invEmailBad}
					/>
					{#if invTouched && invEmailBad}
						<p class="text-xs text-destructive">{$_('admin.users_invite_err_email')}</p>
					{/if}
				</div>

				<div class="grid gap-1.5">
					<Label for="invite-displayname">{$_('admin.users_invite_displayname')}</Label>
					<Input
						id="invite-displayname"
						bind:value={inv.displayname}
						autocomplete="off"
						dir="auto"
					/>
				</div>

				{#if invError}
					<div
						role="alert"
						class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
					>
						<p>{$_('admin.users_invite_failed')}</p>
						<p class="mt-1 text-xs break-words opacity-80">{invError}</p>
					</div>
				{/if}

				<Dialog.Footer>
					<Button
						variant="outline"
						type="button"
						disabled={inviting}
						onclick={() => (inviteOpen = false)}
					>
						{$_('common.cancel')}
					</Button>
					<Button type="submit" disabled={inviting}>{$_('admin.users_invite_submit')}</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
