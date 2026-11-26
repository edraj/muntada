<!--
  Jawab's right column on a thread page (spec §7.3; the shell leaves it to the thread view): the
  category's card (its colour, name, description and, for a category that takes a Q&A post type,
  "N questions · S% solved" over it and the categories below it, as its page's heading counts
  them), then "Related questions": up to four other threads sharing a significant word with the
  title (relatedQuestions: one query per scope, best match first), each a link to the thread with,
  for a question, its answers (one cachedMainReplyCounts for them all). Hidden when the title has
  no word worth looking for, when nothing is found, or when the read fails. The view puts it
  beside the posts from 1100px, below them otherwise.
  Props: cat, thread, class?.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { formatNumber, pickText } from '$lib/format';
	import {
		cachedMainReplyCounts,
		cachedQaCategoryCounts,
		qaSchemas,
		solvedShare
	} from '$lib/forum/qaCounts';
	import { i18n } from '$lib/i18n';
	import { repliesSubpath, threadUrl } from '$lib/model/paths';
	import type { Category, Thread } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import { isQa } from '../shape';
	import { relatedQuestions } from './related';
	import { categoryTree, qaTotal } from './threadMeta';

	interface Props {
		cat: Category;
		thread: Thread;
		class?: string;
	}

	let { cat, thread, class: className }: Props = $props();

	const settings = $derived(forum.settings);
	const num = (n: number) => formatNumber(n, i18n.locale);
	const name = $derived(pickText(cat.name, i18n.locale) || cat.key);
	const description = $derived(pickText(cat.description, i18n.locale));

	const scopes = $derived(settings ? session.access.scopes : []);
	const schemas = $derived(qaSchemas(settings));
	const takesQa = $derived(forum.postTypesFor(cat).some((pt) => pt.qa));
	const qa = $derived(
		takesQa && scopes.length && schemas.length ? cachedQaCategoryCounts(scopes, schemas) : null
	);
	const total = $derived(qaTotal(qa?.data, categoryTree(cat.key, forum.visibleCategories())));
	const share = $derived(qa?.data ? solvedShare(total) : null);

	const relatedQ = $derived(scopes.length ? relatedQuestions(thread, scopes) : null);
	const related = $derived(relatedQ?.data ?? null);
	/** A thread of a Q&A post type: its answers show. */
	const isQuestion = (t: Thread) => isQa(t, settings);
	const questions = $derived(related ? related.filter(isQuestion) : []);
	// Their answers: one entry for them all.
	const answersQ = $derived(
		questions.length && scopes.length ? cachedMainReplyCounts(questions, scopes) : null
	);
	const answersOf = (t: Thread): number | null =>
		isQuestion(t) ? (answersQ?.data?.get(repliesSubpath(t.ref)) ?? null) : null;

	const card = 'rounded-xl border border-border bg-card p-4 text-card-foreground';
	const bar = 'block h-4 animate-pulse rounded bg-muted';
</script>

<aside
	class={cn('flex flex-col gap-4', className)}
	aria-label={$_('jawab.thread.side')}
	data-testid="jawab-thread-side"
>
	<section class={card}>
		<h2 class="flex min-w-0 items-center gap-2 text-base font-semibold">
			<span
				class="size-3 shrink-0 rounded-[3px] bg-muted-foreground"
				style:background-color={cat.color || null}
				aria-hidden="true"
			></span>
			<a
				href={href(`/c/${encodeURIComponent(cat.key)}`)}
				class="inline-flex min-h-11 min-w-0 items-center hover:underline md:min-h-0"
			>
				<bdi class="truncate">{name}</bdi>
			</a>
		</h2>
		{#if description}
			<p class="mt-1 text-sm text-muted-foreground" dir="auto">{description}</p>
		{/if}
		{#if share !== null}
			<p class="mt-2 text-sm tabular-nums" data-testid="jawab-side-counts">
				{$_('jawab.lists.questions', {
					values: { count: total.questions, n: num(total.questions) }
				})}
				·
				{$_('jawab.shell.solved', { values: { n: num(share) } })}
			</p>
		{:else if qa && !qa.data && !qa.error}
			<span class={cn(bar, 'mt-2 w-32')} aria-hidden="true"></span>
		{/if}
	</section>

	{#if relatedQ && !(relatedQ.error && !related) && !(related && !related.length)}
		<!-- a failed read, or nothing found, leaves the card out: nothing here is needed to read -->
		<section class={card} data-testid="jawab-related">
			<h2 class="mb-2 text-sm font-semibold">{$_('jawab.thread.related')}</h2>
			{#if related}
				<ul class="m-0 -mx-2 flex list-none flex-col p-0">
					{#each related as r (repliesSubpath(r.ref))}
						{@const n = answersOf(r)}
						<li>
							<a
								href={href(threadUrl(r) as `/${string}`)}
								class="flex min-h-11 flex-col justify-center gap-0.5 rounded-md px-2 py-1.5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
							>
								<span class="line-clamp-2 text-sm font-medium break-words" dir="auto"
									>{r.body.title}</span
								>
								{#if n !== null}
									<span class="text-xs text-muted-foreground tabular-nums">
										{$_('jawab.lists.answers', { values: { count: n, n: num(n) } })}
									</span>
								{/if}
							</a>
						</li>
					{/each}
				</ul>
			{:else}
				<div class="flex flex-col gap-3" aria-hidden="true">
					{#each { length: 3 }, i (i)}
						<span class={cn(bar, 'w-full')}></span>
					{/each}
				</div>
			{/if}
		</section>
	{/if}
</aside>
