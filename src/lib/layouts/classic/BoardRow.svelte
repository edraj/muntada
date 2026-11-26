<!--
  One forum row of Classic's boards (spec §6.5): an icon square (the category's colour with a
  white icon when its last post is new to you, muted otherwise), the name and description, "Read
  only", the sub-forums line (a dot on each one with a new last post), the numbers and the last
  post. Under 760px the numbers hide, the last post wraps under the name, and the name, sub-forum
  and last-post links are 44px tall (touch targets). Also the category page's sub-forum rows.
  A label row (a parent the reader can't open) shows its name unlinked, with its sub-forums' numbers.
  Props: row (a ForumRow), numbers (its rolled-up ForumNumbers), lit, litSubs (keys of sub-forums
  with a new last post), chip ("Read only", "Replies only" or none).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { categoryIcon } from '$lib/components/forum/categoryIcons';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import UserLink from '$lib/components/forum/UserLink.svelte';
	import { formatNumber, formatRelative, pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import { parsePostSubpath, threadUrl } from '$lib/model/paths';
	import type { Category } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { cn } from '$lib/utils';
	import type { AccessChip } from './accessChip';
	import { iconInk } from './iconInk';
	import type { ForumNumbers } from './rollup';
	import type { ForumRow } from './sections';

	interface Props {
		row: ForumRow;
		numbers: ForumNumbers;
		lit: boolean;
		litSubs: ReadonlySet<string>;
		chip: AccessChip | null;
	}
	let { row, numbers, lit, litSubs, chip }: Props = $props();

	const category = $derived(row.category);
	const Icon = $derived(categoryIcon(category.icon));
	const name = (c: Category) => pickText(c.name, i18n.locale) || c.key;
	const description = $derived(pickText(category.description, i18n.locale));
	const num = (n: number) => formatNumber(n, i18n.locale);
	const last = $derived(numbers.last);
	const lastUrl = $derived.by(() => {
		if (!last) return null;
		const at = parsePostSubpath(last.thread.subpath);
		return at ? threadUrl({ category: at.category, shortname: last.thread.shortname }) : null;
	});
</script>

<li
	class="grid grid-cols-[2.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 border-b border-border px-4 py-3 last:border-b-0 hover:bg-muted/40 min-[760px]:grid-cols-[2.5rem_minmax(0,1fr)_5rem_5rem_15rem] min-[760px]:items-center"
	data-testid="category-row"
>
	<span
		class={cn(
			'flex size-10 items-center justify-center rounded-md',
			lit
				? category.color
					? iconInk(category.color) === 'dark'
						? 'text-black'
						: 'text-white'
					: 'bg-primary text-primary-foreground'
				: 'bg-muted text-muted-foreground'
		)}
		style:background-color={lit && category.color ? category.color : null}
		data-lit={lit ? '' : undefined}
		aria-hidden="true"
	>
		<Icon class="size-5" />
	</span>

	<div class="min-w-0">
		<div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
			{#if row.label}
				<!-- a parent the reader can't open: its name only -->
				<bdi class="py-3 text-[15px] leading-snug font-semibold break-words min-[760px]:py-0">
					{name(category)}
				</bdi>
			{:else}
				<a
					href={href(`/c/${encodeURIComponent(category.key)}`)}
					class="py-3 text-[15px] leading-snug font-semibold break-words hover:underline min-[760px]:py-0"
				>
					<bdi>{name(category)}</bdi>
					{#if lit}<span class="sr-only">{$_('classic.lists.legend_new')}</span>{/if}
				</a>
			{/if}
			{#if chip}
				<span
					class="rounded-sm border border-border px-1.5 py-px text-[11px] text-muted-foreground"
				>
					{$_('classic.lists.' + chip)}
				</span>
			{/if}
		</div>
		{#if description}
			<p class="mt-0.5 text-[13px] text-muted-foreground" dir="auto">{description}</p>
		{/if}
		{#if row.subs.length}
			<p class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px]">
				<span class="text-muted-foreground">{$_('classic.lists.subforums')}</span>
				{#each row.subs as sub (sub.key)}
					<a
						href={href(`/c/${encodeURIComponent(sub.key)}`)}
						class="inline-flex min-h-11 items-center gap-1 hover:underline min-[760px]:min-h-0"
					>
						{#if litSubs.has(sub.key)}
							<span
								class="size-1.5 rounded-full bg-primary"
								data-testid="sub-new"
								aria-hidden="true"
							></span>
							<span class="sr-only">{$_('classic.lists.legend_new')}</span>
						{/if}
						<bdi>{name(sub)}</bdi>
					</a>
				{/each}
			</p>
		{/if}
	</div>

	<span class="hidden text-end text-[14px] tabular-nums min-[760px]:block">
		{num(numbers.threads)}
		<span class="sr-only">{$_('classic.lists.col_threads')}</span>
	</span>
	<span class="hidden text-end text-[14px] tabular-nums min-[760px]:block">
		{num(numbers.replies)}
		<span class="sr-only">{$_('lists.col_replies')}</span>
	</span>

	<div class="col-start-2 min-w-0 text-[12.5px] min-[760px]:col-start-auto">
		{#if last}
			{#if lastUrl}
				<a
					href={href(lastUrl as `/${string}`)}
					class="block truncate py-3 leading-5 font-medium hover:underline min-[760px]:py-0 min-[760px]:leading-normal"
				>
					<bdi>{last.title}</bdi>
				</a>
			{:else}
				<span class="block truncate font-medium"><bdi>{last.title}</bdi></span>
			{/if}
			<div class="mt-0.5 flex min-w-0 items-center gap-1.5 text-muted-foreground">
				<Avatar user={last.author} size="sm" />
				<UserLink user={last.author} class="truncate text-foreground" />
				<span class="shrink-0">{formatRelative(last.at, i18n.locale)}</span>
			</div>
		{:else}
			<span class="text-muted-foreground">{$_('classic.lists.no_last_post')}</span>
		{/if}
	</div>
</li>
