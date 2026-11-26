<!--
  The posts waiting for review (feature 8), oldest first, for built-in staff on the moderation
  page's "Waiting for review" tab: who wrote it, where it goes, its title and text, and Approve
  (move it into place; trust its author once enough are approved) or Reject… (delete it, with an
  optional reason). A refusal (its category or thread gone, locked, or no longer open to members)
  says why and leaves it waiting. Below them, the records under /pending the queue can't publish
  (written outside the app), by account, to delete: they never hide a real post.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import CheckIcon from '@lucide/svelte/icons/check';
	import HourglassIcon from '@lucide/svelte/icons/hourglass';
	import ShieldAlertIcon from '@lucide/svelte/icons/shield-alert';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import XIcon from '@lucide/svelte/icons/x';
	import EmptyState from '$lib/components/forum/EmptyState.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Label } from '$lib/components/ui/label';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { Textarea } from '$lib/components/ui/textarea';
	import { formatNumber, formatRelative, pickText } from '$lib/format';
	import {
		ApproveError,
		approve,
		cachedWaiting,
		queueSetting,
		reject,
		removeMalformed,
		type Waiting
	} from '$lib/forum/queue';
	import { getProfile } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	const waiting = $derived(cachedWaiting());
	const items = $derived(waiting.data?.items ?? []);
	/** What the queue can't publish, by account (its author), oldest first. */
	const junk = $derived.by(() => {
		const groups: { author: string; items: Waiting[] }[] = [];
		for (const w of waiting.data?.malformed ?? []) {
			const g = groups.find((x) => x.author === w.author);
			if (g) g.items.push(w);
			else groups.push({ author: w.author, items: [w] });
		}
		return groups;
	});
	let removing = $state<{ author: string; items: Waiting[] } | null>(null);
	let removeOpen = $state(false);
	let busy = $state<string | null>(null);
	let rejecting = $state<Waiting | null>(null);
	let rejectOpen = $state(false);
	let reason = $state('');

	const catName = (key: string) => {
		const c = forum.category(key);
		return (c && pickText(c.name, i18n.locale)) || key;
	};
	const excerpt = (w: Waiting) => {
		const t = w.body.replace(/\s+/g, ' ').trim();
		return t.length > 400 ? `${t.slice(0, 399)}…` : t;
	};

	function failure(e: unknown): string {
		if (e instanceof ApproveError) return $_(`queue.refused_${e.reason}`);
		return e instanceof Error ? e.message : String(e);
	}

	async function doApprove(w: Waiting): Promise<void> {
		if (busy) return;
		busy = w.shortname;
		try {
			const res = await approve(w, {
				category: forum.category(w.category) ?? null,
				canModerate: session.access.canModerate,
				posts: queueSetting(forum.settings).posts,
				isAdmin: session.isAdmin,
				known: (forum.settings?.custom_roles ?? []).map((r) => r.key)
			});
			const name = (await getProfile(w.author).catch(() => null))?.displayname || w.author;
			toast.success(
				res.trusted === true
					? $_('queue.approved_trusted', { values: { name } })
					: res.trusted === 'due'
						? $_('queue.approved_due', { values: { name } })
						: $_('queue.approved_done')
			);
		} catch (e) {
			toast.error($_('queue.failed'), { description: failure(e) });
			// changed or withdrawn since it was shown: show what is there now
			if (e instanceof ApproveError && (e.reason === 'changed' || e.reason === 'gone'))
				void waiting.refresh();
		} finally {
			busy = null;
		}
	}

	const count = (n: number) => ({ count: n, n: formatNumber(n, i18n.locale) });
	const problems = (ws: Waiting[]) =>
		[...new Set(ws.map((w) => w.problem))]
			.map((p) => $_(`queue.problem_${p}`))
			.join(i18n.locale === 'ar' ? '، ' : ', ');

	function openRemove(g: { author: string; items: Waiting[] }): void {
		removing = g;
		removeOpen = true;
	}

	async function doRemove(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		const g = removing;
		if (!g || busy) return;
		busy = `junk:${g.author}`;
		try {
			await removeMalformed(g.items);
			removeOpen = false;
			toast.success($_('queue.malformed_removed'));
		} catch (err) {
			toast.error($_('queue.failed'), { description: failure(err) });
			void waiting.refresh();
		} finally {
			busy = null;
		}
	}

	function openReject(w: Waiting): void {
		rejecting = w;
		reason = '';
		rejectOpen = true;
	}

	async function doReject(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		const w = rejecting;
		if (!w || busy) return;
		busy = w.shortname;
		try {
			await reject(w, reason, forum.category(w.category) ?? null);
			rejectOpen = false;
			toast.success($_('queue.rejected_done'));
		} catch (err) {
			toast.error($_('queue.failed'), { description: failure(err) });
		} finally {
			busy = null;
		}
	}
</script>

{#if waiting.error && !waiting.data}
	<div
		role="alert"
		class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
	>
		<span>{$_('queue.load_failed')}</span>
		<Button variant="outline" size="sm" onclick={() => waiting.refresh()}>
			{$_('common.retry')}
		</Button>
	</div>
{:else if !waiting.data}
	<div class="flex flex-col gap-3" aria-busy="true">
		{#each [0, 1] as i (i)}
			<Skeleton class="h-28 w-full rounded-xl" />
		{/each}
	</div>
{:else}
	{#if items.length === 0}
		<EmptyState
			icon={HourglassIcon}
			title={$_('queue.empty')}
			description={$_('queue.empty_desc')}
		/>
	{:else}
		<p class="mb-3 text-xs text-muted-foreground">{$_('queue.help')}</p>
		<ul class="flex flex-col gap-3" data-testid="review-queue">
			{#each items as w (w.ref.subpath + '/' + w.shortname)}
				<li
					class="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground"
					data-testid="waiting-item"
				>
					<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
						<Badge variant="outline">
							{$_(w.kind === 'thread' ? 'queue.kind_thread' : 'queue.kind_reply')}
						</Badge>
						<span class="text-muted-foreground">
							{$_('queue.in_category', { values: { category: catName(w.category) } })}
						</span>
						<span class="text-muted-foreground">·</span>
						<span class="text-muted-foreground">{$_('queue.by')}</span>
						<UserLink user={w.author} />
						<span class="text-muted-foreground">·</span>
						<time class="text-muted-foreground" datetime={w.createdAt.toISOString()}>
							{formatRelative(w.createdAt, i18n.locale)}
						</time>
						{#if w.held}
							<!-- why auto-moderation sent it here (the rules are staff-only) -->
							<Badge variant="secondary" data-testid="held-reason">
								<ShieldAlertIcon aria-hidden="true" />
								{$_(w.held === 'words' ? 'automod.held_words' : 'automod.held_links')}
							</Badge>
						{/if}
					</div>
					{#if w.title}
						<p class="font-medium" dir="auto"><bdi>{w.title}</bdi></p>
					{/if}
					<p class="text-sm break-words whitespace-pre-wrap text-foreground/90" dir="auto">
						{excerpt(w)}
					</p>
					<div class="flex flex-wrap justify-end gap-2">
						<Button
							size="sm"
							variant="outline"
							disabled={busy !== null}
							onclick={() => openReject(w)}
							data-testid="waiting-reject"
						>
							<XIcon />
							{$_('queue.reject')}
						</Button>
						<Button
							size="sm"
							disabled={busy !== null}
							aria-busy={busy === w.shortname || undefined}
							onclick={() => doApprove(w)}
							data-testid="waiting-approve"
						>
							<CheckIcon />
							{$_('queue.approve')}
						</Button>
					</div>
				</li>
			{/each}
		</ul>
	{/if}
	{#if junk.length}
		<section
			class="mt-6 flex flex-col gap-2"
			aria-labelledby="queue-malformed-title"
			data-testid="queue-malformed"
		>
			<h3 id="queue-malformed-title" class="text-sm font-semibold">
				{$_('queue.malformed_title')}
			</h3>
			<p class="text-xs text-muted-foreground">{$_('queue.malformed_desc')}</p>
			<ul class="flex flex-col gap-2">
				{#each junk as g (g.author)}
					<li
						class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border p-3 text-sm"
						data-testid="malformed-item"
					>
						<div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
							{#if g.author}
								<UserLink user={g.author} />
							{:else}
								<span>{$_('queue.malformed_unknown')}</span>
							{/if}
							<span class="text-muted-foreground">
								{$_('queue.malformed_count', { values: count(g.items.length) })}
							</span>
							<span class="text-xs text-muted-foreground">{problems(g.items)}</span>
						</div>
						<Button
							size="sm"
							variant="outline"
							disabled={busy !== null}
							aria-busy={busy === `junk:${g.author}` || undefined}
							onclick={() => openRemove(g)}
							data-testid="malformed-delete"
						>
							<TrashIcon />
							{$_('queue.malformed_delete')}
						</Button>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
{/if}

<Dialog.Root bind:open={removeOpen}>
	<Dialog.Content showCloseButton={false}>
		<form class="grid gap-4" onsubmit={doRemove}>
			<Dialog.Header>
				<Dialog.Title>{$_('queue.malformed_confirm_title')}</Dialog.Title>
				<Dialog.Description>
					{$_('queue.malformed_confirm_desc', {
						values: count(removing?.items.length ?? 0)
					})}
				</Dialog.Description>
			</Dialog.Header>
			<Dialog.Footer>
				<Button
					variant="outline"
					type="button"
					disabled={busy !== null}
					onclick={() => (removeOpen = false)}
				>
					{$_('common.cancel')}
				</Button>
				<Button
					type="submit"
					variant="destructive"
					disabled={busy !== null}
					data-testid="malformed-submit"
				>
					{$_('queue.malformed_confirm_submit')}
				</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={rejectOpen}>
	<Dialog.Content showCloseButton={false}>
		<form class="grid gap-4" onsubmit={doReject}>
			<Dialog.Header>
				<Dialog.Title>{$_('queue.reject_title')}</Dialog.Title>
				<Dialog.Description>{$_('queue.reject_desc')}</Dialog.Description>
			</Dialog.Header>
			<div class="grid gap-1.5">
				<Label for="reject-reason">{$_('queue.reject_reason')}</Label>
				<Textarea id="reject-reason" bind:value={reason} rows={3} maxlength={1000} dir="auto" />
			</div>
			<Dialog.Footer>
				<Button
					variant="outline"
					type="button"
					disabled={busy !== null}
					onclick={() => (rejectOpen = false)}
				>
					{$_('common.cancel')}
				</Button>
				<Button
					type="submit"
					variant="destructive"
					disabled={busy !== null}
					data-testid="reject-submit"
				>
					{$_('queue.reject_submit')}
				</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
