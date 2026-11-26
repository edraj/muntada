<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CheckCircleIcon from '@lucide/svelte/icons/circle-check';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import FlagIcon from '@lucide/svelte/icons/flag';
	import LockIcon from '@lucide/svelte/icons/lock';
	import PinIcon from '@lucide/svelte/icons/pin';
	import RotateCwIcon from '@lucide/svelte/icons/rotate-cw';
	import ScrollTextIcon from '@lucide/svelte/icons/scroll-text';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import ModMenu from '$lib/components/moderation/ModMenu.svelte';
	import ReviewQueue from '$lib/components/moderation/ReviewQueue.svelte';
	import { cachedQueueState, cachedWaiting } from '$lib/forum/queue';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Label } from '$lib/components/ui/label';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import * as Tabs from '$lib/components/ui/tabs';
	import { Textarea } from '$lib/components/ui/textarea';
	import {
		REPORTS_PAGE,
		listReports,
		loadReportTarget,
		resolveReport
	} from '$lib/forum/admin/moderation';
	import {
		dismissMove,
		moveErrorText,
		needsWiderConfirm,
		pendingMoves,
		resumeMove
	} from '$lib/forum/admin/moves.svelte';
	import { formatNumber, formatRelative, pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { excerpt } from '$lib/markdown';
	import { SUB, threadUrl } from '$lib/model/paths';
	import type { Report } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	type Status = 'open' | 'resolved';
	type Tab = Status | 'waiting';
	const KNOWN_REASONS = [
		'spam',
		'abuse',
		'harassment',
		'off_topic',
		'inappropriate',
		'illegal',
		'other'
	];

	let tab = $state<Tab>('open');
	/** The approval queue's tab (feature 8): built-in staff, once "Update forum" added it. */
	const queueState = $derived(session.isModerator ? cachedQueueState() : null);
	const queueReady = $derived(queueState?.data === 'ready');
	const waiting = $derived(queueReady ? cachedWaiting() : null);
	const waitingCount = $derived(waiting?.data?.total ?? 0);
	/** The reports tab shown (the waiting tab has its own list). */
	const status = $derived<Status>(tab === 'waiting' ? 'open' : tab);

	// The first page of each tab is cached (and refreshed live on /reports events); further
	// pages are appended per tab.
	const first = $derived(cached(`mod:reports:${status}`, [SUB.reports], () => listReports(status)));
	let extra = $state<Record<Status, Report[]>>({ open: [], resolved: [] });
	let extraDone = $state<Record<Status, boolean>>({ open: false, resolved: false });
	let loadingMore = $state(false);
	let moreError = $state<string | null>(null);
	/** Resolved here, so they leave the open tab at once (before the refetch lands). */
	let resolvedHere = $state<string[]>([]);

	const reports = $derived.by(() => {
		const seen: string[] = [];
		const out: Report[] = [];
		for (const r of [...(first.data ?? []), ...extra[status]]) {
			if (seen.includes(r.shortname)) continue;
			if (status === 'open' && resolvedHere.includes(r.shortname)) continue;
			seen.push(r.shortname);
			out.push(r);
		}
		return out;
	});
	const hasMore = $derived(
		!extraDone[status] && (extra[status].length > 0 || (first.data?.length ?? 0) >= REPORTS_PAGE)
	);

	async function loadMore() {
		const status: Status = tab === 'waiting' ? 'open' : tab;
		loadingMore = true;
		moreError = null;
		try {
			const page = await listReports(status, { offset: reports.length });
			extra[status] = [...extra[status], ...page];
			if (page.length < REPORTS_PAGE) extraDone[status] = true;
		} catch (e) {
			moreError = e instanceof Error ? e.message : String(e);
		} finally {
			loadingMore = false;
		}
	}

	const moves = $derived(pendingMoves());
	const catName = (key: string) => {
		const c = forum.category(key);
		return (c && pickText(c.name, i18n.locale)) || key;
	};

	function reasonLabel(reason: string): string {
		return KNOWN_REASONS.includes(reason) ? $_(`moderation.reason_${reason}`) : reason;
	}

	/* ------------------------------------------------------------ resolve */

	let resolving = $state<Report | null>(null);
	let resolveOpen = $state(false);
	let resolution = $state('');
	let resolveBusy = $state(false);

	function openResolve(r: Report) {
		resolving = r;
		resolution = '';
		resolveOpen = true;
	}

	async function submitResolve(e: SubmitEvent) {
		e.preventDefault();
		const r = resolving;
		if (!r || resolveBusy) return;
		resolveBusy = true;
		try {
			await resolveReport(r, resolution.trim());
			resolvedHere = [...resolvedHere, r.shortname];
			extra.open = extra.open.filter((x) => x.shortname !== r.shortname);
			resolveOpen = false;
			toast.success($_('moderation.resolved_done'));
		} catch (err) {
			toast.error($_('moderation.failed'), {
				description: err instanceof Error ? err.message : String(err)
			});
		} finally {
			resolveBusy = false;
		}
	}
</script>

{#snippet target(r: Report)}
	{@const scopes = session.access.scopes}
	{@const t = cached(
		`mod:target:${scopes.join(',')}:${r.target.subpath}/${r.target.shortname}`,
		[r.target.subpath],
		() => loadReportTarget(r, scopes)
	)}
	<div class="flex flex-col gap-3 rounded-lg bg-muted/50 p-3">
		{#if t.data === undefined && !t.error}
			<Skeleton class="h-4 w-2/3" />
			<Skeleton class="h-4 w-full" />
		{:else if t.error && !t.data}
			<p class="text-sm text-destructive">{$_('moderation.target_error')}</p>
		{:else if !t.data}
			<p class="text-sm text-muted-foreground">{$_('moderation.target_gone')}</p>
		{:else}
			{@const { thread, reply } = t.data}
			{@const post = reply ?? thread}
			{@const link = href(
				`${threadUrl(thread)}${reply ? `#${encodeURIComponent(reply.shortname)}` : ''}` as `/${string}`
			)}
			<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
				<Badge variant="outline">
					{$_(reply ? 'moderation.target_reply' : 'moderation.target_thread')}
				</Badge>
				<a href={link} class="min-w-0 font-medium text-foreground hover:underline">
					<bdi>{thread.body.title}</bdi>
				</a>
				<span class="text-muted-foreground">{$_('moderation.target_by')}</span>
				<UserLink user={post.owner} />
				{#if thread.body.pinned}
					<Badge variant="secondary"><PinIcon />{$_('moderation.status_pinned')}</Badge>
				{/if}
				{#if thread.body.locked}
					<Badge variant="secondary"><LockIcon />{$_('moderation.status_locked')}</Badge>
				{/if}
			</div>
			<p class="text-sm break-words text-foreground/90" dir="auto">
				{#if post.body.deleted}
					<span class="text-muted-foreground italic">{$_('moderation.deleted_post')}</span>
				{:else}
					{excerpt(post.body.body, 280)}
				{/if}
			</p>
			<div class="flex flex-wrap items-center gap-2">
				<Button href={link} variant="outline" size="sm">
					<ExternalLinkIcon class="rtl:-scale-x-100" />
					{$_('moderation.open_in_context')}
				</Button>
				<!-- captions tell the two menus apart (icon-only on narrow screens) -->
				{#if reply}
					<span class="ms-1 text-xs text-muted-foreground">{$_('moderation.target_reply')}</span>
					<ModMenu {thread} {reply} />
					<span class="ms-1 text-xs text-muted-foreground">{$_('moderation.target_thread')}</span>
				{/if}
				<ModMenu {thread} />
			</div>
		{/if}
	</div>
{/snippet}

{#snippet list(status: Status)}
	{#if first.error && !first.data}
		<div
			role="alert"
			class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
		>
			<span
				>{$_('moderation.error_load')} <span class="opacity-80">{first.error.message}</span></span
			>
			<Button variant="outline" size="sm" onclick={() => first.refresh()}>
				{$_('common.retry')}
			</Button>
		</div>
	{:else if !first.data}
		<div class="flex flex-col gap-3" aria-busy="true">
			{#each [0, 1, 2] as i (i)}
				<Skeleton class="h-36 w-full rounded-xl" />
			{/each}
		</div>
	{:else if reports.length === 0}
		{#if status === 'open'}
			<EmptyState
				icon={CheckCircleIcon}
				title={$_('moderation.empty_open')}
				description={$_('moderation.empty_open_desc')}
			/>
		{:else}
			<EmptyState icon={FlagIcon} title={$_('moderation.empty_resolved')} />
		{/if}
	{:else}
		<ul class="flex flex-col gap-3">
			{#each reports as r (r.shortname)}
				<li
					class="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
					data-testid="report"
				>
					<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
						<Badge variant={status === 'open' ? 'destructive' : 'secondary'}>
							<FlagIcon />
							<bdi>{reasonLabel(r.reason)}</bdi>
						</Badge>
						<span class="text-muted-foreground">
							{$_('moderation.reported', {
								values: { when: formatRelative(r.createdAt, i18n.locale) }
							})}
						</span>
						<span class="text-muted-foreground">·</span>
						<span class="text-muted-foreground">{$_('moderation.reported_by')}</span>
						<UserLink user={r.reporter} />
					</div>
					{#if r.note}
						<blockquote
							class="border-s-2 border-border ps-3 text-sm break-words text-muted-foreground"
							dir="auto"
						>
							{r.note}
						</blockquote>
					{/if}

					{@render target(r)}

					{#if status === 'resolved'}
						<p class="text-sm">
							<span class="font-medium">{$_('moderation.resolution')}:</span>
							<span class="break-words text-muted-foreground" dir="auto">
								{r.resolution || '—'}
							</span>
						</p>
					{:else}
						<div class="flex justify-end">
							<Button size="sm" onclick={() => openResolve(r)}>
								<CheckCircleIcon />
								{$_('moderation.resolve')}
							</Button>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
		{#if moreError}
			<p role="alert" class="text-sm text-destructive">
				{$_('moderation.error_load')} <span class="opacity-80">{moreError}</span>
			</p>
		{/if}
		{#if hasMore}
			<div class="flex justify-center">
				<Button variant="outline" size="sm" disabled={loadingMore} onclick={loadMore}>
					{$_('moderation.load_more')}
				</Button>
			</div>
		{/if}
	{/if}
{/snippet}

<div class="flex flex-col gap-6">
	<div>
		<div class="flex flex-wrap items-start justify-between gap-2">
			<h1 class="text-2xl font-semibold tracking-tight">{$_('moderation.title')}</h1>
			{#if session.isModerator}
				<!-- the log: built-in staff only (a role-only moderator holds no grant on it) -->
				<Button
					href={href('/admin/moderation/log')}
					variant="outline"
					size="sm"
					data-testid="open-modlog"
				>
					<ScrollTextIcon />
					{$_('modlog.open_log')}
				</Button>
			{/if}
		</div>
		<p class="text-sm text-muted-foreground">{$_('moderation.subtitle')}</p>
		{#if session.access.scoped}
			<p class="mt-1 text-sm text-foreground" data-testid="queue-scope">
				{$_('moderation.queue_scope', {
					values: {
						categories: new Intl.ListFormat(i18n.locale, {
							style: 'long',
							type: 'conjunction'
						}).format(session.access.moderated.map(catName))
					}
				})}
			</p>
		{/if}
	</div>

	{#if moves.length > 0}
		<!-- moves that stopped partway in this tab (they also survive a reload) -->
		<section
			class="flex flex-col gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4"
			aria-labelledby="pending-moves-title"
		>
			<div>
				<h2 id="pending-moves-title" class="text-sm font-semibold">
					{$_('moderation.move_pending_title')}
				</h2>
				<p class="text-xs text-muted-foreground">{$_('moderation.move_pending_desc')}</p>
			</div>
			<ul class="flex flex-col gap-2">
				{#each moves as m (m.key)}
					<li
						class="flex flex-wrap items-center justify-between gap-2 text-sm"
						data-testid="pending-move"
					>
						<div class="min-w-0">
							<p class="font-medium"><bdi>{m.from.body.title}</bdi></p>
							<p class="text-xs text-muted-foreground">
								{$_('moderation.move_pending_route', {
									values: { from: catName(m.from.category), to: catName(m.to.key) }
								})}
								·
								{#if m.running}
									{m.total > 0
										? $_('moderation.move_progress', { values: { done: m.done, total: m.total } })
										: $_('moderation.move_starting')}
								{:else if m.error}
									<span class="text-destructive">{moveErrorText(m.error)}</span>
								{:else}
									{$_('moderation.move_interrupted')}
								{/if}
							</p>
						</div>
						{#if !m.running}
							<div class="flex gap-2">
								<!-- a more public target: the error above explains it, this accepts it -->
								<Button
									size="sm"
									onclick={() => resumeMove(m.key, { allowWider: needsWiderConfirm(m) })}
								>
									<RotateCwIcon />
									{$_(
										needsWiderConfirm(m)
											? 'moderation.move_resume_anyway'
											: 'moderation.move_resume'
									)}
								</Button>
								<Button size="sm" variant="ghost" onclick={() => dismissMove(m.key)}>
									{$_('moderation.move_dismiss')}
								</Button>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<Tabs.Root bind:value={tab} class="flex flex-col gap-4">
		<Tabs.List>
			<Tabs.Trigger value="open">{$_('moderation.tab_open')}</Tabs.Trigger>
			<Tabs.Trigger value="resolved">{$_('moderation.tab_resolved')}</Tabs.Trigger>
			{#if queueReady}
				<Tabs.Trigger value="waiting" data-testid="tab-waiting">
					{waitingCount > 0
						? $_('queue.tab_count', { values: { n: formatNumber(waitingCount, i18n.locale) } })
						: $_('queue.tab')}
				</Tabs.Trigger>
			{/if}
		</Tabs.List>
		<Tabs.Content value="open">
			{#if tab === 'open'}{@render list('open')}{/if}
		</Tabs.Content>
		<Tabs.Content value="resolved">
			{#if tab === 'resolved'}{@render list('resolved')}{/if}
		</Tabs.Content>
		{#if queueReady}
			<Tabs.Content value="waiting">
				{#if tab === 'waiting'}<ReviewQueue />{/if}
			</Tabs.Content>
		{/if}
	</Tabs.Root>
</div>

<Dialog.Root bind:open={resolveOpen}>
	<Dialog.Content
		showCloseButton={false}
		escapeKeydownBehavior={resolveBusy ? 'ignore' : 'close'}
		interactOutsideBehavior={resolveBusy ? 'ignore' : 'close'}
	>
		<form class="grid gap-4" onsubmit={submitResolve}>
			<Dialog.Header>
				<Dialog.Title>{$_('moderation.resolve_title')}</Dialog.Title>
				<Dialog.Description>{$_('moderation.resolve_desc')}</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-1.5">
				<Label for="resolve-note">{$_('moderation.resolve_note')}</Label>
				<Textarea
					id="resolve-note"
					bind:value={resolution}
					rows={3}
					dir="auto"
					placeholder={$_('moderation.resolve_note_placeholder')}
				/>
			</div>
			<Dialog.Footer>
				<Button
					variant="outline"
					type="button"
					disabled={resolveBusy}
					onclick={() => (resolveOpen = false)}
				>
					{$_('common.cancel')}
				</Button>
				<Button type="submit" disabled={resolveBusy}>{$_('moderation.resolve_submit')}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
