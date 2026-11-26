<!--
  The member's own mutes on their profile (quick wins §3), where their other preferences are
  (Edit profile): the members they ignore and the categories they mute, each with its undo (Stop
  ignoring, Unmute), and how to add one when a list is empty. Only the member sees it. Hidden
  once dmart refused a change because the forum predates mutes (mutes.refused). No props.
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import CategoryChip from '$lib/components/forum/CategoryChip.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { pickText } from '$lib/format';
	import { cachedProfile } from '$lib/forum/profiles';
	import { i18n } from '$lib/i18n';
	import { userUrl } from '$lib/model/paths';
	import { href } from '$lib/nav';
	import { forum } from '$lib/state/forum.svelte';
	import { mutes } from '$lib/state/mutes.svelte';

	const list = $derived(mutes.list);
	const nameOf = (user: string) => cachedProfile(user).data?.displayname || user;
	const categoryName = (key: string) => {
		const c = forum.category(key);
		return c ? pickText(c.name, i18n.locale) || key : key;
	};
	const row = 'flex min-h-12 items-center gap-3 border-b border-border px-1 py-2 last:border-b-0';
</script>

{#if !mutes.refused}
	<section
		class="flex flex-col gap-4 rounded-[10px] border border-border bg-card p-4"
		aria-labelledby="mutes-title"
		data-testid="mutes-panel"
	>
		<div class="flex flex-col gap-1">
			<h2 id="mutes-title" class="text-base font-semibold">{$_('mutes.prefs_title')}</h2>
			<p class="text-sm text-muted-foreground">{$_('mutes.prefs_hint')}</p>
		</div>

		{#if !list}
			<div class="flex flex-col gap-2" aria-busy="true">
				<Skeleton class="h-10 rounded-lg" />
				<Skeleton class="h-10 rounded-lg" />
			</div>
		{:else}
			<div class="flex flex-col gap-1.5">
				<h3 class="text-sm font-medium">{$_('mutes.ignored_members')}</h3>
				{#if list.members.length}
					<ul class="m-0 list-none p-0">
						{#each list.members as user (user)}
							<li class={row}>
								<a
									href={href(userUrl(user) as `/${string}`)}
									class="flex min-w-0 flex-1 items-center gap-2.5 text-sm text-foreground hover:underline"
								>
									<Avatar {user} class="size-7" />
									<bdi class="truncate">{nameOf(user)}</bdi>
								</a>
								<Button
									variant="outline"
									size="sm"
									onclick={() => mutes.setIgnored(user, false, nameOf(user))}
								>
									{$_('mutes.stop_ignoring')}
								</Button>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-sm text-muted-foreground">{$_('mutes.none_ignored')}</p>
				{/if}
			</div>

			<div class="flex flex-col gap-1.5">
				<h3 class="text-sm font-medium">{$_('mutes.muted_categories')}</h3>
				{#if list.categories.length}
					<ul class="m-0 list-none p-0">
						{#each list.categories as key (key)}
							<li class={row}>
								<span class="flex min-w-0 flex-1">
									<CategoryChip category={forum.category(key) ?? key} />
								</span>
								<Button
									variant="outline"
									size="sm"
									onclick={() => mutes.setMuted(key, false, categoryName(key))}
								>
									{$_('mutes.unmute_category')}
								</Button>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-sm text-muted-foreground">{$_('mutes.none_muted')}</p>
				{/if}
			</div>
		{/if}
	</section>
{/if}
