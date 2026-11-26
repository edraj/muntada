<!--
  The moderation log (feature 9): every moderation action, newest first, 25 at a time with Load
  more, filtered by action, moderator and member. For built-in moderators and admins (a role-only
  moderator reaches /admin/moderation too, but holds no grant on the log: it is told so). Until
  "Update forum" has added the log, staff see the update hint.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import ScrollTextIcon from '@lucide/svelte/icons/scroll-text';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import ModLogItem from '$lib/components/moderation/ModLogItem.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { formatNumber } from '$lib/format';
	import {
		MOD_ACTIONS,
		cachedModLogState,
		listLog,
		type LogFilter,
		type ModAction,
		type ModLogEntry
	} from '$lib/forum/modlog';
	import { i18n } from '$lib/i18n';
	import { SUB } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { cached } from '$lib/state/cache.svelte';
	import { session } from '$lib/state/session.svelte';

	/** The actions the filter offers (the bookkeeping-only `trust_due` is listed with them). */
	const ACTIONS = MOD_ACTIONS;

	const modState = $derived(cachedModLogState());
	const ready = $derived(modState.data === 'ready');

	let action = $state<'' | ModAction>('');
	let moderator = $state('');
	let member = $state('');
	/** The filter in use: the text fields apply after a pause in typing. */
	let applied = $state<LogFilter>({});
	$effect(() => {
		const next: LogFilter = { action: action || null, moderator, member };
		const t = setTimeout(() => (applied = next), 300);
		return () => clearTimeout(t);
	});
	const filterKey = $derived(JSON.stringify(applied));

	const first = $derived.by(() => {
		if (!ready || !session.isModerator) return null;
		const f = applied;
		return cached(`modlog:list:${filterKey}`, [SUB.modlog], () => listLog(f));
	});
	let extra = $state.raw<ModLogEntry[]>([]);
	let extraFor = $state('');
	let loadingMore = $state(false);
	let moreError = $state<string | null>(null);
	const entries = $derived.by(() => {
		const seen: string[] = [];
		const out: ModLogEntry[] = [];
		const more = extraFor === filterKey ? extra : [];
		for (const e of [...(first?.data?.items ?? []), ...more]) {
			if (seen.includes(e.shortname)) continue;
			seen.push(e.shortname);
			out.push(e);
		}
		return out;
	});
	const total = $derived(first?.data?.total ?? 0);
	const hasMore = $derived(entries.length < total);
	const filtered = $derived(
		!!(applied.action || applied.moderator?.trim() || applied.member?.trim())
	);

	async function loadMore(): Promise<void> {
		const key = filterKey;
		const f = applied;
		loadingMore = true;
		moreError = null;
		try {
			const page = await listLog(f, entries.length);
			if (key !== filterKey) return;
			extra = [...(extraFor === key ? extra : []), ...page.items];
			extraFor = key;
		} catch (e) {
			moreError = e instanceof Error ? e.message : String(e);
		} finally {
			loadingMore = false;
		}
	}

	function clear(): void {
		action = '';
		moderator = '';
		member = '';
	}

	const n = (v: number) => formatNumber(v, i18n.locale);
</script>

<div class="flex flex-col gap-6">
	<div class="flex flex-col gap-2">
		<a
			href={href('/admin/moderation')}
			class="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground"
		>
			<ArrowLeftIcon class="size-4 rtl:-scale-x-100" aria-hidden="true" />
			{$_('modlog.back')}
		</a>
		<h1 class="text-2xl font-semibold tracking-tight">{$_('modlog.title')}</h1>
		<p class="text-sm text-muted-foreground">{$_('modlog.subtitle')}</p>
	</div>

	{#if !session.isModerator}
		<EmptyState
			icon={ScrollTextIcon}
			title={$_('modlog.title')}
			description={$_('modlog.panel_staff_only')}
		/>
	{:else if modState.data === 'needs_update'}
		<p
			class="flex items-start gap-2 text-sm text-muted-foreground"
			data-testid="modlog-needs-update"
		>
			<WrenchIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
			<span>
				{$_('modlog.needs_update')}
				{#if session.isAdmin}
					<a href={href('/setup')} class="text-primary underline-offset-4 hover:underline">
						{$_('modlog.needs_update_link')}
					</a>
				{/if}
			</span>
		</p>
	{:else if !ready}
		<Skeleton class="h-24 w-full rounded-xl" />
	{:else}
		<form
			class="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
			onsubmit={(e) => e.preventDefault()}
		>
			<div class="grid gap-1.5">
				<Label for="modlog-action">{$_('modlog.filter_action')}</Label>
				<select
					id="modlog-action"
					bind:value={action}
					class="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm dark:bg-input/30"
					data-testid="modlog-filter-action"
				>
					<option value="">{$_('modlog.filter_all')}</option>
					{#each ACTIONS as a (a)}
						<option value={a}>{$_(`modlog.action_${a}`)}</option>
					{/each}
				</select>
			</div>
			<div class="grid gap-1.5">
				<Label for="modlog-moderator">{$_('modlog.filter_moderator')}</Label>
				<Input
					id="modlog-moderator"
					bind:value={moderator}
					dir="ltr"
					autocomplete="off"
					placeholder={$_('modlog.filter_user_placeholder')}
					data-testid="modlog-filter-moderator"
				/>
			</div>
			<div class="grid gap-1.5">
				<Label for="modlog-member">{$_('modlog.filter_member')}</Label>
				<Input
					id="modlog-member"
					bind:value={member}
					dir="ltr"
					autocomplete="off"
					placeholder={$_('modlog.filter_user_placeholder')}
					data-testid="modlog-filter-member"
				/>
			</div>
			<Button type="button" variant="ghost" size="sm" disabled={!filtered} onclick={clear}>
				{$_('modlog.clear_filters')}
			</Button>
		</form>

		{#if first?.error && !first.data}
			<div
				role="alert"
				class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
			>
				<span>{$_('modlog.load_failed')} <span class="opacity-80">{first.error.message}</span></span
				>
				<Button variant="outline" size="sm" onclick={() => first?.refresh()}>
					{$_('common.retry')}
				</Button>
			</div>
		{:else if !first?.data}
			<div class="flex flex-col gap-3" aria-busy="true">
				{#each [0, 1, 2] as i (i)}
					<Skeleton class="h-16 w-full rounded-xl" />
				{/each}
			</div>
		{:else if entries.length === 0}
			<EmptyState
				icon={ScrollTextIcon}
				title={$_(filtered ? 'modlog.empty_filtered' : 'modlog.empty')}
				description={filtered ? undefined : $_('modlog.empty_desc')}
			/>
		{:else}
			<p class="text-sm text-muted-foreground" data-testid="modlog-total">
				{$_('modlog.total', { values: { count: total, n: n(total) } })}
			</p>
			<ul class="m-0 flex list-none flex-col gap-3 p-0" data-testid="modlog-list">
				{#each entries as e (e.shortname)}
					<li class="rounded-xl border border-border bg-card p-4 text-card-foreground">
						<ModLogItem entry={e} />
					</li>
				{/each}
			</ul>
			{#if moreError}
				<p role="alert" class="text-sm text-destructive">
					{$_('modlog.load_failed')} <span class="opacity-80">{moreError}</span>
				</p>
			{/if}
			{#if hasMore}
				<div class="flex justify-center">
					<Button variant="outline" size="sm" disabled={loadingMore} onclick={loadMore}>
						{$_('modlog.load_more')}
					</Button>
				</div>
			{/if}
		{/if}
	{/if}
</div>
