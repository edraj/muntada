<!--
  A thread's poll: the question, voting (radio or checkbox) for members who can interact in the
  tier, and live results with who voted for what. Votes are public and labelled so. Closed after
  closes_at (and on locked or deleted threads). Hidden when settings.features.polls is off or the
  thread has no poll.
  Props: thread.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import ChartBarIcon from '@lucide/svelte/icons/chart-bar';
	import CheckIcon from '@lucide/svelte/icons/check';
	import EyeIcon from '@lucide/svelte/icons/eye';
	import LockIcon from '@lucide/svelte/icons/lock';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber, formatRelative } from '$lib/format';
	import {
		listVotes,
		PollError,
		pollClosed,
		pollClosesAt,
		retractVote,
		tally,
		vote
	} from '$lib/forum/polls';
	import { i18n } from '$lib/i18n';
	import { attachmentSubpath, threadUrl } from '$lib/model/paths';
	import { catOf } from '$lib/model/access';
	import type { Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { cached } from '$lib/state/cache.svelte';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		thread: Thread;
	}

	let { thread }: Props = $props();

	const MAX_VOTERS = 8;

	const poll = $derived(thread.body.poll);
	const enabled = $derived(
		forum.settings?.features.polls === true && !!poll && poll.options.length > 0
	);
	const subpath = $derived(attachmentSubpath(thread.ref));
	const votes = $derived(
		enabled ? cached(`votes:${subpath}`, [subpath], () => listVotes(thread)) : null
	);
	const rows = $derived(poll ? tally(poll, votes?.data ?? []) : []);
	const voterCount = $derived(new Set(rows.flatMap((r) => r.voters)).size);
	const top = $derived(Math.max(1, ...rows.map((r) => r.count)));

	const me = $derived(session.user?.shortname ?? null);
	const mine = $derived(votes?.data?.find((v) => v.owner === me) ?? null);
	const closesAt = $derived(poll ? pollClosesAt(poll) : null);
	const closed = $derived(
		!!poll && (pollClosed(poll) || thread.body.locked || thread.body.deleted)
	);
	const canVote = $derived(me !== null && session.access.canInteract(catOf(thread)) && !closed);

	let picked = $state<string[] | null>(null);
	let editing = $state(false);
	let busy = $state(false);

	// Only current options: an option removed after someone voted is dropped from their selection.
	const selection = $derived(
		(picked ?? mine?.options ?? []).filter((k) => poll?.options.some((o) => o.key === k))
	);
	const showForm = $derived(canVote && (!mine || editing));
	const groupName = $derived(`poll-${thread.category}-${thread.shortname}`);

	function choose(key: string, checked: boolean) {
		if (!poll) return;
		if (!poll.multiple) picked = checked ? [key] : [];
		else picked = checked ? [...new Set([...selection, key])] : selection.filter((k) => k !== key);
	}

	function failed(e: unknown) {
		if (e instanceof PollError) {
			toast.error($_(e.reason === 'closed' ? 'engage.vote_closed' : 'engage.vote_invalid'));
		} else {
			toast.error($_('engage.vote_failed'), {
				description: e instanceof Error ? e.message : String(e)
			});
		}
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (busy || !selection.length) return;
		busy = true;
		try {
			const chosen = [...selection];
			// votes not read yet: read them first, so a vote of mine is replaced, not written over
			// (dmart refuses both writing over it and deleting one that isn't there)
			if (!votes?.data) await votes?.refresh();
			await vote(thread, chosen, myVote() !== null);
			// refresh() may hand back a fetch that started before the write: then fetch once more.
			await votes?.refresh();
			if (!sameVote(myVote(), chosen)) await votes?.refresh();
			picked = null;
			editing = false;
		} catch (err) {
			failed(err);
		} finally {
			busy = false;
		}
	}

	async function retract() {
		if (busy) return;
		busy = true;
		try {
			await retractVote(thread);
			await votes?.refresh();
			if (myVote()) await votes?.refresh();
			picked = null;
			editing = false;
		} catch (err) {
			failed(err);
		} finally {
			busy = false;
		}
	}

	/** My vote in the cached data (read now, outside the template). */
	function myVote() {
		return votes?.data?.find((v) => v.owner === me) ?? null;
	}

	function sameVote(v: { options: string[] } | null, chosen: string[]): boolean {
		return !!v && v.options.length === chosen.length && chosen.every((k) => v.options.includes(k));
	}

	function cancelEdit() {
		picked = null;
		editing = false;
	}
</script>

{#if enabled && poll}
	<section
		class="flex flex-col gap-4 rounded-[10px] border border-border bg-card p-4.5 text-card-foreground"
		aria-labelledby="{groupName}-q"
	>
		<header class="flex flex-wrap items-start gap-2">
			<!-- centred on the 16px "Poll" line above the question -->
			<ChartBarIcon class="-mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
			<div class="flex min-w-0 flex-1 flex-col gap-1">
				<span class="text-xs font-medium text-muted-foreground uppercase">{$_('engage.poll')}</span>
				<h3 id="{groupName}-q" class="font-semibold break-words" dir="auto">{poll.question}</h3>
			</div>
			{#if closed}
				<Badge variant="secondary"><LockIcon />{$_('engage.poll_closed')}</Badge>
			{:else if closesAt}
				<Badge variant="outline">
					{$_('engage.poll_closes', { values: { when: formatRelative(closesAt, i18n.locale) } })}
				</Badge>
			{/if}
		</header>

		{#if showForm}
			<form class="flex flex-col gap-3" onsubmit={submit}>
				<fieldset class="flex flex-col gap-2">
					<legend class="mb-2 text-sm text-muted-foreground">
						{poll.multiple ? $_('engage.choose_many') : $_('engage.choose_one')}
					</legend>
					{#each poll.options as o (o.key)}
						<label
							class="flex cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2 hover:bg-background has-[:checked]:border-primary"
						>
							<input
								type={poll.multiple ? 'checkbox' : 'radio'}
								name={groupName}
								value={o.key}
								checked={selection.includes(o.key)}
								onchange={(e) => choose(o.key, e.currentTarget.checked)}
								class="size-4 shrink-0 accent-primary"
							/>
							<span class="min-w-0 break-words" dir="auto">{o.label}</span>
						</label>
					{/each}
				</fieldset>
				<div class="flex flex-wrap items-center gap-2">
					<Button type="submit" size="sm" disabled={busy || !selection.length}>
						{mine ? $_('engage.change_vote') : $_('engage.vote')}
					</Button>
					{#if mine}
						<Button variant="ghost" size="sm" disabled={busy} onclick={cancelEdit}>
							{$_('common.cancel')}
						</Button>
					{/if}
				</div>
			</form>
		{/if}

		{#if votes?.error && !votes.data}
			<p class="text-sm text-destructive" role="alert">{$_('engage.results_failed')}</p>
		{/if}

		<ul class="flex flex-col gap-3" aria-live="polite">
			{#each rows as r (r.key)}
				{@const pct = voterCount ? Math.round((r.count / voterCount) * 100) : 0}
				{@const chosen = !!mine?.options.includes(r.key)}
				<li class="flex flex-col gap-1.5">
					<div class="flex items-baseline justify-between gap-3 text-sm">
						<span class="flex min-w-0 items-center gap-1.5">
							{#if chosen}
								<CheckIcon
									class="size-4 shrink-0 text-primary"
									aria-label={$_('engage.your_vote')}
								/>
							{/if}
							<span class="break-words" dir="auto">{r.label}</span>
						</span>
						<span class="shrink-0 text-muted-foreground tabular-nums">
							{$_('engage.votes_total', {
								values: { count: r.count, n: formatNumber(r.count, i18n.locale) }
							})} · {formatNumber(pct, i18n.locale)}%
						</span>
					</div>
					<div class="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
						<div
							class={cn(
								'h-full rounded-full transition-[width]',
								r.count === top && r.count > 0 ? 'bg-primary' : 'bg-primary/50'
							)}
							style="width: {pct}%"
						></div>
					</div>
					{#if r.voters.length}
						<ul class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
							{#each r.voters.slice(0, MAX_VOTERS) as v (v)}
								<li><UserLink user={v} avatar class="text-xs font-normal" /></li>
							{/each}
							{#if r.voters.length > MAX_VOTERS}
								<li class="text-muted-foreground">
									{$_('engage.voters_more', {
										values: { n: formatNumber(r.voters.length - MAX_VOTERS, i18n.locale) }
									})}
								</li>
							{/if}
						</ul>
					{/if}
				</li>
			{/each}
		</ul>

		<footer class="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
			<span>
				{$_('engage.votes_total', {
					values: { count: voterCount, n: formatNumber(voterCount, i18n.locale) }
				})}
			</span>
			<span class="inline-flex items-center gap-1">
				<EyeIcon class="size-3.5" aria-hidden="true" />
				{$_('engage.votes_public')}
			</span>
			{#if canVote && mine && !editing}
				<span class="ms-auto flex items-center gap-1">
					<Button variant="ghost" size="xs" disabled={busy} onclick={() => (editing = true)}>
						{$_('engage.change_vote')}
					</Button>
					<Button variant="ghost" size="xs" disabled={busy} onclick={retract}>
						{$_('engage.remove_vote')}
					</Button>
				</span>
			{:else if !me && !closed}
				<a
					class="ms-auto font-medium text-primary hover:underline"
					href={href(`/login?next=${encodeURIComponent(threadUrl(thread))}`)}
				>
					{$_('engage.sign_in_to_vote')}
				</a>
			{/if}
		</footer>
	</section>
{/if}
