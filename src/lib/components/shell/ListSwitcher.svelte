<!--
  The phone list switcher (spec §6.1): the layout puts it in the phone top row of list pages (a
  list, the categories index or a category). It names the page and opens a menu of the lists
  (with the page links after them: nav.ts pageLinks) and of the categories (names only, no counts, as the rail). A private category carries its lock
  marker in both.
  Props: at (the list page, from navAt).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import LockIcon from '@lucide/svelte/icons/lock';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { pickText } from '$lib/format';
	import { i18n } from '$lib/i18n';
	import {
		href,
		listUrl,
		listsFor,
		PAGE_LINK_LABELS,
		PAGE_URLS,
		forumPageLinks,
		pageLinks,
		type ListTarget,
		type NavAt
	} from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';
	import { cn } from '$lib/utils';

	interface Props {
		at: NavAt;
	}

	let { at }: Props = $props();

	const settings = $derived(forum.settings);
	const lists = $derived(listsFor(session.isMember));
	const pages = $derived([
		...pageLinks({ member: session.isMember, settings }),
		...forumPageLinks(settings)
	]);
	const categories = $derived(forum.visibleCategories());
	const catName = (key: string) => {
		const c = forum.category(key);
		return c ? pickText(c.name, i18n.locale) || c.key : key;
	};
	/** On a private category's page: the title carries its lock marker, as on wider screens. */
	const privateHere = $derived('category' in at && forum.category(at.category)?.tier === 'priv');
	const title = $derived.by(() => {
		if ('category' in at) return catName(at.category);
		return at.list === 'categories' ? $_('shell.categories') : $_(`shell.list_${at.list}`);
	});

	const onList = (k: ListTarget) => 'list' in at && at.list === k;
	const onCategory = (key: string) => 'category' in at && at.category === key;
	const current = (yes: boolean) => (yes ? ('page' as const) : undefined);

	const link = 'min-h-10 aria-[current=page]:font-semibold';
</script>

<DropdownMenu.Root dir={i18n.dir}>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				class="-ms-2 flex min-h-10 min-w-0 items-center gap-1.5 rounded-lg px-2 text-lg font-semibold outline-none hover:bg-card focus-visible:ring-3 focus-visible:ring-ring/50"
				data-testid="list-switcher"
			>
				<bdi class="truncate">{title}</bdi>
				{#if privateHere}
					<LockIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
					<span class="sr-only">{$_('front.private_category')}</span>
				{/if}
				<ChevronDownIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
				<span class="sr-only">, {$_('shell.switch_list')}</span>
			</button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="start" class="w-72 max-w-[calc(100vw-2rem)]">
		<DropdownMenu.Group>
			<DropdownMenu.GroupHeading>{$_('shell.lists')}</DropdownMenu.GroupHeading>
			{#each lists as key (key)}
				<DropdownMenu.Item>
					{#snippet child({ props })}
						<a
							{...props}
							href={href(listUrl(key, settings))}
							aria-current={current(onList(key))}
							class={cn(props.class as string, link)}
						>
							<span class="truncate">{$_(`shell.list_${key}`)}</span>
						</a>
					{/snippet}
				</DropdownMenu.Item>
			{/each}
			{#each pages as key (key)}
				<DropdownMenu.Item>
					{#snippet child({ props })}
						<a
							{...props}
							href={href(PAGE_URLS[key])}
							class={cn(props.class as string, link)}
							data-testid="nav-{key}"
						>
							<span class="truncate">{$_(PAGE_LINK_LABELS[key])}</span>
						</a>
					{/snippet}
				</DropdownMenu.Item>
			{/each}
		</DropdownMenu.Group>
		<DropdownMenu.Separator />
		<DropdownMenu.Group>
			<DropdownMenu.GroupHeading>{$_('shell.categories')}</DropdownMenu.GroupHeading>
			<DropdownMenu.Item>
				{#snippet child({ props })}
					<a
						{...props}
						href={href(listUrl('categories', settings))}
						aria-current={current(onList('categories'))}
						class={cn(props.class as string, link)}
					>
						{$_('shell.all_categories')}
					</a>
				{/snippet}
			</DropdownMenu.Item>
			{#each categories as c (c.key)}
				<DropdownMenu.Item>
					{#snippet child({ props })}
						<a
							{...props}
							href={href(`/c/${encodeURIComponent(c.key)}`)}
							aria-current={current(onCategory(c.key))}
							class={cn(props.class as string, link, c.parent && 'ps-5')}
						>
							<span
								class="size-2.5 shrink-0 rounded-[2px] bg-muted-foreground"
								style:background-color={c.color || null}
								aria-hidden="true"
							></span>
							<bdi class="truncate">{pickText(c.name, i18n.locale) || c.key}</bdi>
							{#if c.tier === 'priv'}
								<LockIcon class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
								<span class="sr-only">{$_('front.private_category')}</span>
							{/if}
						</a>
					{/snippet}
				</DropdownMenu.Item>
			{/each}
		</DropdownMenu.Group>
	</DropdownMenu.Content>
</DropdownMenu.Root>
