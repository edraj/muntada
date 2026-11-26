<!--
  Jawab's list heading: the title ("All questions" on the Questions list, Latest wherever it
  lives; with the category's colour and lock on a category page), "N questions · S% solved" on
  the Questions list and category pages only, over the categories the list covers (a category
  page: it and its sub-categories; else every readable one; only when there are questions), Ask a
  question (newHref) after a category's Follow and Mute for members, then the intro;
  the order tabs (Active, Top this week: the lists that are not per-member, the current one
  marked) and a category select that goes to that category's page (or the home list).
  Props: title, category, newHref, children.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { _ } from 'svelte-i18n';
	import LockIcon from '@lucide/svelte/icons/lock';
	import FollowTopicButton from '$lib/components/forum/FollowTopicButton.svelte';
	import MuteCategoryButton from '$lib/components/forum/MuteCategoryButton.svelte';
	import { Button } from '$lib/components/ui/button';
	import { formatNumber, pickText } from '$lib/format';
	import { cachedQaCategoryCounts, qaSchemas, solvedShare } from '$lib/forum/qaCounts';
	import { i18n } from '$lib/i18n';
	import { href, listUrl, listsFor, navAt } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { mutes } from '$lib/state/mutes.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';
	import type { ListHeadingProps } from '../types';
	import { categoryTree, qaTotal } from './threadMeta';

	let { title, category, newHref, children }: ListHeadingProps = $props();

	const settings = $derived(forum.settings);
	const at = $derived(navAt(page.url.pathname, settings));
	// Tabs only on the list pages, and never the per-member lists.
	const tabs = $derived(at && 'list' in at ? listsFor(false) : []);
	// The Questions list (Latest, at / or /latest): all the questions, with their counts.
	const questionsList = $derived(!!at && 'list' in at && at.list === 'latest');
	const heading = $derived(questionsList ? $_('jawab.lists.all_questions') : title);
	const num = (n: number) => formatNumber(n, i18n.locale);
	const visible = $derived(forum.visibleCategories());
	const canMute = $derived(!!category && session.isMember && !mutes.refused);

	// The categories the list covers: the category and everything below it, or all readable ones.
	const covered = $derived(
		category ? categoryTree(category.key, visible) : visible.map((c) => c.key)
	);

	const scopes = $derived(settings ? session.access.scopes : []);
	const schemas = $derived(qaSchemas(settings));
	const qa = $derived(
		(questionsList || category) && scopes.length && schemas.length
			? cachedQaCategoryCounts(scopes, schemas)
			: null
	);
	const total = $derived(qaTotal(qa?.data, covered));
	const share = $derived(qa ? solvedShare(total) : null);

	const tabLabel = (k: string) =>
		k === 'latest' ? $_('jawab.lists.active') : $_(`shell.list_${k}`);
	const nameOf = (c: { key: string; name: Record<string, string> }) =>
		pickText(c.name, i18n.locale) || c.key;

	function pick(e: Event) {
		const key = (e.currentTarget as HTMLSelectElement).value;
		void goto(href(key ? `/c/${encodeURIComponent(key)}` : listUrl('latest', settings)));
	}
</script>

<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
	<div class="min-w-0">
		<h1 class="flex min-w-0 items-center gap-2.5 text-[22px] leading-tight font-semibold">
			{#if category}
				<span
					class="size-3 shrink-0 rounded-[3px] bg-muted-foreground"
					style:background-color={category.color || null}
					aria-hidden="true"
				></span>
			{/if}
			<bdi>{heading}</bdi>
			{#if category?.tier === 'priv'}
				<LockIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
				<span class="sr-only">{$_('front.private_category')}</span>
			{/if}
		</h1>
		{#if share !== null}
			<p class="m-0 mt-1 text-sm text-muted-foreground tabular-nums" data-testid="jawab-counts">
				{$_('jawab.lists.questions', {
					values: { count: total.questions, n: num(total.questions) }
				})}
				·
				{$_('jawab.shell.solved', { values: { n: num(share) } })}
			</p>
		{/if}
	</div>
	{#if canMute && category}
		<div class="ms-auto flex items-center gap-2">
			<FollowTopicButton kind="category" target={category.key} name={title} class="h-11 md:h-10" />
			<MuteCategoryButton {category} class="h-11 md:h-10" />
		</div>
	{/if}
	{#if newHref}
		<Button
			href={newHref}
			class={cn('h-11 px-4 md:h-10', !canMute && 'ms-auto')}
			aria-keyshortcuts="n"
		>
			{$_('jawab.shell.ask')}
		</Button>
	{/if}
</div>

{@render children?.()}

{#if tabs.length || visible.length}
	<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
		{#if tabs.length}
			<nav aria-label={$_('jawab.lists.order')} data-testid="jawab-order">
				<ul class="m-0 flex list-none gap-1 p-0">
					{#each tabs as k (k)}
						{@const here = !!at && 'list' in at && at.list === k}
						<li>
							<a
								href={href(listUrl(k, settings))}
								aria-current={here ? 'page' : undefined}
								class={cn(
									'inline-flex min-h-11 items-center rounded-lg px-3 text-sm text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:min-h-9',
									here && 'bg-muted font-semibold'
								)}
							>
								{tabLabel(k)}
							</a>
						</li>
					{/each}
				</ul>
			</nav>
		{/if}
		{#if visible.length}
			<select
				class="ms-auto h-11 max-w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:h-9"
				aria-label={$_('jawab.lists.category')}
				value={category?.key ?? ''}
				onchange={pick}
				data-testid="jawab-category-select"
			>
				<option value="">{$_('jawab.lists.all_categories')}</option>
				{#each visible as c (c.key)}
					<option value={c.key}>{nameOf(c)}</option>
				{/each}
			</select>
		{/if}
	</div>
{/if}
