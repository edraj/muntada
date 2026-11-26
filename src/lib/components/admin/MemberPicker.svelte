<!--
  A group's members on its form (member tags spec, "Admin: Groups"): find people by name (the
  Users page's search, debounced) and add them with a button; the members listed with their
  name, username and a Remove button, 20 per page past 20 (`?members=N` for a link opened
  elsewhere; a click turns the page in place, the form's edits kept). When the group gives the
  Moderator role, a member whose role the bookkeeping can't change says so ("Role not changed:
  your own account" / "…has roles from outside the forum"), and a member who is no longer a
  forum account says that. Adding and removing are announced to screen readers, and keep the
  focus in the picker: after Add, on the next result still to add (else the search box); after
  Remove, on the Remove button now in its place (else the search box). The rules are in
  $lib/forum/admin/memberPicker (unit-tested).
  Props: members ($bindable shortnames), role (the group's role on the form), id (unique
  prefix), disabled?.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { page } from '$app/state';
	import type { ResolvedPathname } from '$app/types';
	import { _ } from 'svelte-i18n';
	import CheckIcon from '@lucide/svelte/icons/check';
	import InfoIcon from '@lucide/svelte/icons/info';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import SearchIcon from '@lucide/svelte/icons/search';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Pager, revealList } from '$lib/components/ui/pagination';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber } from '$lib/format';
	import {
		forumAccounts,
		listForumUsers,
		manageBlock,
		type ForumUser
	} from '$lib/forum/admin/users';
	import {
		addMember,
		latestSearch,
		memberNote,
		nextToAdd,
		removeMember
	} from '$lib/forum/admin/memberPicker';
	import { i18n } from '$lib/i18n';
	import { pageCount, pageSlice, readPage } from '$lib/pagination';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	interface Props {
		members: string[];
		role: 'moderator' | null;
		id: string;
		disabled?: boolean;
	}

	let { members = $bindable(), role, id, disabled = false }: Props = $props();

	/** Search results shown at once (type more of the name to narrow them). */
	const RESULTS = 8;
	const me = $derived(session.user?.shortname ?? null);
	/** Every custom role definition's key: a custom role with one is the forum's own. */
	const known = $derived((forum.settings?.custom_roles ?? []).map((r) => r.key));
	const n = (v: number) => formatNumber(v, i18n.locale);

	/* ------------------------------------------------------------ accounts */

	/** The accounts the picker knows: the members' (read once), and everyone a search found. */
	let accounts = $state.raw(new Map<string, ForumUser>());
	/** The members' accounts were read: a member missing from them is not a forum account. */
	let accountsRead = $state(false);

	onMount(() => {
		const initial = [...members];
		if (!initial.length) {
			accountsRead = true;
			return;
		}
		let live = true;
		forumAccounts(initial)
			.then((found) => {
				if (!live) return;
				// people a search found meanwhile keep their (newer) account
				accounts = new Map([...found, ...accounts]);
				accountsRead = true;
			})
			// names fall back to usernames and no note is shown: nothing else depends on it
			.catch((e) => console.error('montada: could not read the group members', e));
		return () => (live = false);
	});

	const nameOf = (u: string) => accounts.get(u)?.displayname ?? u;

	/** A member row's note (memberNote), as an i18n key. */
	function noteOf(u: string): string | null {
		const a = accounts.get(u);
		return memberNote({
			known: !!a,
			read: accountsRead,
			role,
			block: a ? manageBlock(a, me, known) : null
		});
	}

	/* ------------------------------------------------------------ search */

	let q = $state('');
	let results = $state.raw<ForumUser[]>([]);
	let total = $state(0);
	let searching = $state(false);
	let searchError = $state(false);
	let searchBox = $state<HTMLInputElement | null>(null);
	let found = $state<HTMLElement | null>(null);
	const term = $derived(q.trim());

	const finder = latestSearch((text: string) => listForumUsers({ search: text, limit: RESULTS }));
	const answers = {
		done: (res: { items: ForumUser[]; total: number }) => {
			results = res.items;
			total = res.total;
			searching = false;
		},
		failed: (e: unknown) => {
			console.error('montada: member search failed', e);
			results = [];
			searchError = true;
			searching = false;
		}
	};

	/** Searches `text` after the usual pause, or at once (`wait` 0, for Try again). */
	function search(text: string, wait?: number): void {
		searching = true;
		searchError = false;
		finder.ask(text, answers, wait);
	}

	// each search term, once typing pauses (as on the Users page); nothing while the box is
	// empty; an answer to an earlier term, or one arriving after the page is left, is dropped
	$effect(() => {
		const text = term;
		if (!text) {
			results = [];
			total = 0;
			searching = false;
			searchError = false;
			return;
		}
		search(text);
		return () => finder.cancel();
	});

	/* ------------------------------------------------------------ members */

	let list = $state<HTMLElement | null>(null);
	/** What a screen reader hears after an add or a remove. */
	let announce = $state('');
	let memberPage = $state(
		untrack(() => readPage(page.url.searchParams.get('members'), pageCount(members.length)))
	);
	const pages = $derived(pageCount(members.length));
	const current = $derived(Math.min(memberPage, pages));
	const shown = $derived(pageSlice(members, current));

	/** The form page with the member list on page `p` (page.url's path already has the base). */
	function pageHref(p: number): ResolvedPathname {
		const params = [...page.url.searchParams].filter(([k]) => k !== 'members');
		if (p > 1) params.push(['members', String(p)]);
		const s = new URLSearchParams(params).toString();
		return `${page.url.pathname}${s ? `?${s}` : ''}` as ResolvedPathname;
	}

	async function toPage(p: number): Promise<void> {
		memberPage = p;
		await tick();
		revealList(list);
	}

	/**
	 * Adds `u` at the end of the list and shows the page they land on. Their Add button turns
	 * into "In the group", so the focus moves to the next result still to add, else the search
	 * box (it would otherwise fall to the page).
	 */
	async function add(u: ForumUser): Promise<void> {
		const next = disabled ? null : addMember(members, u.shortname);
		if (!next) return;
		accounts = new Map([...accounts, [u.shortname, u]]);
		members = next.members;
		memberPage = next.page;
		announce = $_('membertags.group_member_added', { values: { name: u.displayname } });
		const target = nextToAdd(
			results.map((r) => r.shortname),
			members,
			u.shortname
		);
		await tick();
		const button = target
			? found?.querySelector<HTMLButtonElement>(`[data-add="${CSS.escape(target)}"]`)
			: null;
		(button ?? searchBox)?.focus();
	}

	/**
	 * Removes `u`; the focus moves to the Remove button now in its place (or the one before),
	 * or to the search box when no member is left (the list is gone then).
	 */
	async function remove(u: string): Promise<void> {
		const next = disabled ? null : removeMember(members, u, current);
		if (!next) return;
		const name = nameOf(u);
		members = next.members;
		memberPage = next.page;
		announce = $_('membertags.group_member_removed', { values: { name } });
		await tick();
		const buttons = list?.querySelectorAll<HTMLButtonElement>('[data-remove]') ?? [];
		const button = next.focus === null ? null : buttons[next.focus];
		(button ?? searchBox)?.focus();
	}
</script>

{#snippet who(name: string, user: string)}
	<span class="flex min-w-0 flex-wrap items-baseline gap-x-2">
		<span class="min-w-0 truncate text-sm font-medium" dir="auto">{name}</span>
		<span class="min-w-0 truncate text-xs text-muted-foreground"><bdi>@{user}</bdi></span>
	</span>
{/snippet}

<fieldset class="flex min-w-0 flex-col gap-3" {disabled} data-testid="member-picker">
	<legend class="mb-2 text-sm font-medium">
		{$_('membertags.group_members')}
		{#if members.length}
			<span class="font-normal text-muted-foreground">
				· {$_('membertags.group_members_count', {
					values: { count: members.length, n: n(members.length) }
				})}
			</span>
		{/if}
	</legend>

	<div class="flex flex-col gap-1.5">
		<label for="{id}-find" class="text-xs text-muted-foreground"
			>{$_('membertags.group_find')}</label
		>
		<div class="relative sm:max-w-sm">
			<SearchIcon
				class="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
				aria-hidden="true"
			/>
			<Input
				id="{id}-find"
				type="search"
				bind:ref={searchBox}
				bind:value={q}
				autocomplete="off"
				placeholder={$_('admin.users_search_placeholder')}
				class="ps-8"
			/>
		</div>
	</div>

	{#if term}
		<div class="flex flex-col gap-1.5" data-testid="member-search">
			{#if searchError}
				<div role="alert" class="flex flex-wrap items-center gap-3 text-sm text-destructive">
					{$_('membertags.group_search_failed')}
					<Button variant="outline" size="sm" onclick={() => search(term, 0)}>
						{$_('common.retry')}
					</Button>
				</div>
			{:else if searching && !results.length}
				<div class="flex flex-col gap-1" aria-busy="true">
					<Skeleton class="h-11 w-full" />
					<Skeleton class="h-11 w-full" />
				</div>
			{:else if !results.length}
				<p class="text-sm text-muted-foreground">
					{$_('membertags.group_search_none', { values: { q: term } })}
				</p>
			{:else}
				<ul
					bind:this={found}
					class="flex flex-col divide-y divide-border rounded-lg border border-border"
					aria-label={$_('membertags.group_find')}
					aria-busy={searching}
				>
					{#each results as u (u.shortname)}
						<li class="flex min-h-11 items-center gap-3 px-3 py-1.5">
							<span class="flex min-w-0 flex-1">{@render who(u.displayname, u.shortname)}</span>
							{#if members.includes(u.shortname)}
								<span
									class="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
									data-testid="member-in-group"
								>
									<CheckIcon class="size-3.5 shrink-0" aria-hidden="true" />
									{$_('membertags.group_in_group')}
								</span>
							{:else}
								<Button
									variant="outline"
									size="sm"
									class="shrink-0"
									aria-label={$_('membertags.group_add_named', {
										values: { name: u.displayname }
									})}
									data-testid="member-add"
									data-add={u.shortname}
									onclick={() => add(u)}
								>
									<PlusIcon aria-hidden="true" />
									{$_('membertags.group_add')}
								</Button>
							{/if}
						</li>
					{/each}
				</ul>
				{#if total > results.length}
					<p class="text-xs text-muted-foreground">
						{$_('membertags.group_search_more', {
							values: { shown: n(results.length), total: n(total) }
						})}
					</p>
				{/if}
			{/if}
		</div>
	{/if}

	{#if members.length === 0}
		<p
			class="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground"
		>
			{$_('membertags.group_members_empty')}
		</p>
	{:else}
		<ul
			bind:this={list}
			class="flex scroll-mt-4 flex-col divide-y divide-border rounded-lg border border-border outline-none"
			aria-label={$_('membertags.group_members')}
			tabindex="-1"
			data-testid="group-members-list"
		>
			{#each shown as u (u)}
				{@const note = noteOf(u)}
				<li class="flex min-h-11 items-center gap-3 px-3 py-1.5" data-testid="group-member">
					<span class="flex min-w-0 flex-1 flex-col gap-0.5">
						{@render who(nameOf(u), u)}
						{#if note}
							<span class="flex items-start gap-1.5 text-xs text-muted-foreground" data-note>
								<InfoIcon class="mt-px size-3.5 shrink-0" aria-hidden="true" />
								{$_(note)}
							</span>
						{/if}
					</span>
					<Button
						variant="ghost"
						size="icon-sm"
						class="shrink-0"
						aria-label={$_('membertags.group_remove_named', { values: { name: nameOf(u) } })}
						data-remove
						onclick={() => remove(u)}
					>
						<XIcon />
					</Button>
				</li>
			{/each}
		</ul>
		<Pager
			page={current}
			count={pages}
			href={pageHref}
			label={$_('membertags.group_members_pages')}
			onpage={toPage}
		/>
	{/if}

	<p class="sr-only" aria-live="polite">{announce}</p>
</fieldset>
