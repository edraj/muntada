<!--
  What a Saha card adds once it is in view, below the excerpt: the poll's results (an option per
  row with its share as a bar, "Your vote", then the votes and when it closes) or a solved Q&A
  thread's accepted answer. Display only. Mounted by the card once seen, so nothing is read before;
  a failed read renders nothing (the card stays as it is). Props: thread, kind ('poll' | 'answer'),
  me (the viewer's shortname or null).
  Contrast (AA in every preset, light and dark: saha/contrast.test.ts): "Your vote" is the
  foreground with a tick, as the success green over the bar's tint isn't; the answer's box is the
  opaque page background, so its green label reads the same on a card tinted by focus or hover.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import CheckIcon from '@lucide/svelte/icons/check';
	import { formatNumber, formatRelative } from '$lib/format';
	import { pollClosed, pollClosesAt } from '$lib/forum/polls';
	import { cachedProfile } from '$lib/forum/profiles';
	import { excerpt } from '$lib/markdown';
	import { i18n } from '$lib/i18n';
	import type { Thread } from '$lib/model/types';
	import { cardAnswer, cardVotes } from '../cardData';
	import { pollShares } from './cardView';

	interface Props {
		thread: Thread;
		kind: 'poll' | 'answer';
		me: string | null;
	}
	let { thread, kind, me }: Props = $props();

	const poll = $derived(thread.body.poll);
	const votesQ = $derived(kind === 'poll' && poll ? cardVotes(thread) : null);
	const shares = $derived(
		poll && votesQ?.data && !votesQ.error ? pollShares(poll, votesQ.data, me) : null
	);
	const voters = $derived(new Set(votesQ?.data?.map((v) => v.owner)).size);
	const closes = $derived(poll ? pollClosesAt(poll) : null);
	const closed = $derived(!!poll && (pollClosed(poll) || !!thread.body.locked));

	const answerQ = $derived(kind === 'answer' ? cardAnswer(thread) : null);
	const answer = $derived(answerQ?.data && !answerQ.error ? answerQ.data : null);
	const answerName = $derived(
		answer ? (cachedProfile(answer.owner).data?.displayname ?? answer.owner) : ''
	);
</script>

{#if shares && poll}
	<div class="space-y-1.5" data-testid="card-poll">
		<p class="m-0 text-sm font-semibold break-words" dir="auto">{poll.question}</p>
		<ul class="m-0 list-none space-y-1 p-0">
			{#each shares as s (s.key)}
				<li class="relative overflow-hidden rounded-md bg-muted px-2.5 py-1 text-[13px]">
					<span
						class="absolute inset-y-0 inset-s-0 bg-primary/15"
						style:width="{s.share}%"
						aria-hidden="true"
					></span>
					<span class="relative flex items-center justify-between gap-2">
						<span class="min-w-0 truncate" dir="auto">
							{s.label}
							{#if s.mine}
								<span class="ms-1 inline-flex items-center gap-0.5 font-semibold text-foreground">
									<CheckIcon class="size-3.5 shrink-0" aria-hidden="true" />{$_('engage.your_vote')}
								</span>
							{/if}
						</span>
						<span class="shrink-0 tabular-nums">
							{formatNumber(s.share, i18n.locale)}%
						</span>
					</span>
				</li>
			{/each}
		</ul>
		<p class="m-0 text-xs text-muted-foreground">
			{$_('saha.lists.poll_meta', {
				values: {
					votes: $_('engage.votes_total', {
						values: { count: voters, n: formatNumber(voters, i18n.locale) }
					}),
					state: closed
						? $_('engage.poll_closed')
						: closes
							? $_('engage.poll_closes', { values: { when: formatRelative(closes, i18n.locale) } })
							: $_('saha.lists.poll_open')
				}
			})}
		</p>
	</div>
{:else if answer}
	<div class="rounded-md border border-border bg-background px-3 py-2" data-testid="card-answer">
		<p class="m-0 text-xs font-semibold text-success">
			{$_('saha.lists.answer_by', { values: { name: answerName } })}
		</p>
		<p class="m-0 mt-0.5 line-clamp-2 text-[13px] break-words" dir="auto">
			{excerpt(answer.body.body, 200)}
		</p>
	</div>
{/if}
