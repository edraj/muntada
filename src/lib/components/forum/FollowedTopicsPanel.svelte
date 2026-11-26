<!--
  "Followed categories and tags" on the Following page (round 2), above its list in every layout
  (ListPage's children): the categories and tags the member follows, each linking to its page,
  with an Unfollow button, or how to follow one when there are none. Members only, once "Update
  forum" brought category and tag follows; before it a forum admin sees the "Update forum" hint
  and everyone else nothing. No props.
-->
<script lang="ts">
	import { get } from 'svelte/store';
	import { _ } from 'svelte-i18n';
	import { toast } from 'svelte-sonner';
	import HashIcon from '@lucide/svelte/icons/hash';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import XIcon from '@lucide/svelte/icons/x';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { pickText } from '$lib/format';
	import { isolate } from '$lib/forum/badges/display';
	import {
		cachedFollowTopicsState,
		cachedTopicFollows,
		unfollowTopic
	} from '$lib/forum/followTopics';
	import { i18n } from '$lib/i18n';
	import { tagPath } from '$lib/model/tags';
	import type { TopicFollow } from '$lib/model/types';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { session } from '$lib/state/session.svelte';

	const me = $derived(session.isMember ? (session.user?.shortname ?? null) : null);
	// each cached read in a derived of its own (see mutes.svelte.ts #query)
	const stateQ = $derived(me ? cachedFollowTopicsState() : null);
	const ready = $derived(stateQ?.data === 'ready');
	const followsQ = $derived(me && ready ? cachedTopicFollows(me) : null);
	const follows = $derived(followsQ?.data);
	const categories = $derived((follows ?? []).filter((f) => f.kind === 'category'));
	const tags = $derived((follows ?? []).filter((f) => f.kind === 'tag'));
	/** The follows being removed (their rows stay, disabled, until the list is read again). */
	let leaving = $state<string[]>([]);

	const categoryName = (key: string) => {
		const c = forum.category(key);
		return c ? pickText(c.name, i18n.locale) || key : key;
	};
	const nameOf = (f: TopicFollow) => (f.kind === 'category' ? categoryName(f.target) : f.target);

	async function unfollow(f: TopicFollow): Promise<void> {
		const user = me;
		if (!user || leaving.includes(f.key)) return;
		leaving = [...leaving, f.key];
		const t = get(_);
		try {
			await unfollowTopic(user, f.kind, f.target);
			await followsQ?.refresh();
			toast.success(t('followtopics.unfollowed', { values: { name: isolate(nameOf(f)) } }));
		} catch (e) {
			toast.error(t('followtopics.failed'), {
				description: e instanceof Error ? e.message : undefined
			});
		} finally {
			leaving = leaving.filter((k) => k !== f.key);
		}
	}

	const item =
		'inline-flex min-h-9 max-w-full items-center gap-1 rounded-lg border border-border bg-background ps-2.5 pe-1';
</script>

{#if me && ready}
	<section
		class="flex flex-col gap-2.5 rounded-[10px] border border-border bg-card p-3.5"
		aria-labelledby="followed-topics-title"
		data-testid="followed-topics"
	>
		<div class="flex flex-col gap-0.5">
			<h2 id="followed-topics-title" class="text-sm font-semibold">
				{$_('followtopics.panel_title')}
			</h2>
			{#if follows?.length}
				<p class="text-xs text-muted-foreground">{$_('followtopics.panel_hint')}</p>
			{/if}
		</div>
		{#if !follows && !followsQ?.error}
			<div class="flex gap-2" aria-busy="true">
				<Skeleton class="h-9 w-28 rounded-lg" />
				<Skeleton class="h-9 w-20 rounded-lg" />
			</div>
		{:else if !follows?.length}
			<p class="text-sm text-muted-foreground">{$_('followtopics.panel_empty')}</p>
		{:else}
			{#each [{ label: 'followtopics.categories', list: categories }, { label: 'followtopics.tags', list: tags }] as group (group.label)}
				{#if group.list.length}
					<div class="flex flex-col gap-1.5">
						<h3 class="text-xs font-medium text-muted-foreground">{$_(group.label)}</h3>
						<ul class="m-0 flex list-none flex-wrap gap-2 p-0">
							{#each group.list as f (f.key)}
								{@const path = f.kind === 'tag' ? tagPath(f.target) : null}
								<li class={item} data-testid="followed-topic">
									{#if f.kind === 'category'}
										<CategoryChip category={forum.category(f.target) ?? f.target} />
									{:else if path}
										<a
											href={href(path)}
											class="inline-flex min-w-0 items-center gap-1 text-sm text-muted-foreground hover:text-foreground hover:underline"
										>
											<HashIcon class="size-3.5 shrink-0" aria-hidden="true" />
											<bdi class="truncate">{f.target}</bdi>
										</a>
									{/if}
									<Button
										variant="ghost"
										size="icon-sm"
										class="shrink-0"
										disabled={leaving.includes(f.key)}
										aria-label={$_('followtopics.unfollow_named', { values: { name: nameOf(f) } })}
										title={$_('followtopics.unfollow')}
										onclick={() => unfollow(f)}
									>
										<XIcon aria-hidden="true" />
									</Button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			{/each}
		{/if}
	</section>
{:else if me && session.isAdmin && stateQ?.data === 'needs_update'}
	<!-- the usual "Update forum" hint (MemberTagsUpdateHint's look, with this feature's words) -->
	<p
		class="flex items-start gap-2 text-sm text-muted-foreground"
		data-testid="followed-topics-needs-update"
	>
		<WrenchIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
		<span>
			{$_('followtopics.needs_update')}
			<a href={href('/setup')} class="text-primary underline-offset-4 hover:underline">
				{$_('followtopics.needs_update_link')}
			</a>
		</span>
	</p>
{/if}
