<!--
  Jawab's right column on list pages (spec §7.1): on the home page a new member's welcome
  checklist first (from 1100px; it goes above the list below that), "Your activity" for members (their questions
  and answers) and "Categories": the top-level categories the reader can read, each with its
  colour, its thread count and, where it takes a Q&A post type, its solved share. Below the
  content under 1100px (the shell decides). Props: none.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import WelcomeChecklist from '$lib/components/forum/welcome/WelcomeChecklist.svelte';
	import { formatNumber, pickText } from '$lib/format';
	import { cachedThreadCounts } from '$lib/forum/categoryCounts';
	import {
		cachedQaActivity,
		cachedQaCategoryCounts,
		qaSchemas,
		solvedShare
	} from '$lib/forum/qaCounts';
	import { i18n } from '$lib/i18n';
	import { categoryPath } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { topLevel } from '../shape';

	const settings = $derived(forum.settings);
	const num = (n: number) => formatNumber(n, i18n.locale);
	const top = $derived(topLevel(forum.visibleCategories()));

	const scopes = $derived(settings ? session.access.scopes : []);
	const schemas = $derived(qaSchemas(settings));
	// The categories table's entry for the thread counts.
	const threads = $derived(scopes.length ? cachedThreadCounts(scopes) : null);
	const qa = $derived(
		scopes.length && schemas.length ? cachedQaCategoryCounts(scopes, schemas) : null
	);
	const me = $derived(session.user?.shortname ?? null);
	const activity = $derived(
		session.isMember && me && scopes.length ? cachedQaActivity(me, scopes, schemas) : null
	);

	const solved = (key: string): number | null => {
		const c = qa?.data?.get(key);
		return c ? solvedShare(c) : null;
	};
</script>

<aside class="flex flex-col gap-4" aria-label={$_('jawab.shell.about')} data-testid="jawab-side">
	<WelcomeChecklist spot="side" />
	{#if session.isMember}
		<section class="rounded-xl border border-border bg-card p-4" data-testid="jawab-activity">
			<h2 class="mb-2 text-sm font-semibold">{$_('jawab.shell.your_activity')}</h2>
			{#if activity?.data}
				<ul class="m-0 flex list-none flex-col gap-1 p-0 text-sm tabular-nums">
					<li>
						{$_('jawab.shell.your_questions', {
							values: { count: activity.data.questions, n: num(activity.data.questions) }
						})}
					</li>
					<li>
						{$_('jawab.shell.your_answers', {
							values: { count: activity.data.answers, n: num(activity.data.answers) }
						})}
					</li>
				</ul>
			{:else}
				<span class="block h-4 w-24 animate-pulse rounded bg-muted" aria-hidden="true"></span>
			{/if}
		</section>
	{/if}

	<section class="rounded-xl border border-border bg-card p-4" data-testid="jawab-categories">
		<h2 class="mb-2 text-sm font-semibold">{$_('jawab.shell.categories')}</h2>
		<ul class="m-0 flex list-none flex-col gap-1 p-0">
			{#each top as c (c.key)}
				{@const n = threads?.data?.get(categoryPath(c.tier, c.key))}
				{@const share = forum.postTypesFor(c).some((pt) => pt.qa) ? solved(c.key) : null}
				<li>
					<a
						href={href(`/c/${encodeURIComponent(c.key)}`)}
						class="flex min-h-11 items-center gap-2 rounded-md px-1 text-sm hover:bg-muted md:min-h-9"
					>
						<span
							class="size-2.5 shrink-0 rounded-[2px] bg-muted-foreground"
							style:background-color={c.color || null}
							aria-hidden="true"
						></span>
						<bdi class="min-w-0 flex-1 truncate">{pickText(c.name, i18n.locale) || c.key}</bdi>
						<span class="flex flex-col items-end text-xs text-muted-foreground tabular-nums">
							{#if n !== undefined}
								<span>{$_('jawab.shell.threads', { values: { count: n, n: num(n) } })}</span>
							{/if}
							{#if share !== null}
								<span>{$_('jawab.shell.solved', { values: { n: num(share) } })}</span>
							{/if}
						</span>
					</a>
				</li>
			{/each}
		</ul>
	</section>
</aside>
