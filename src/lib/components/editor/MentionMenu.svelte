<!--
  @mention suggestions for the editor: profiles whose username starts with, or whose display
  name contains, `query` (searched in /profiles, debounced). Focus stays in the editor, so the
  editor drives it: `move(±1)`, `choose()` (false when nothing is highlighted).
  Props: query (text after "@"), id (listbox id, options are `<id>-<i>`), onpick(user),
  active ($bindable highlighted index), count ($bindable number of suggestions shown),
  top? (px from its positioned parent; without it, it sits under that parent).
-->
<script lang="ts">
	import { _ } from 'svelte-i18n';
	import Avatar from '$lib/components/forum/Avatar.svelte';
	import { suggestUsers } from '$lib/forum/posting';
	import type { Profile } from '$lib/model/types';

	interface Props {
		query: string;
		id: string;
		onpick: (user: string) => void;
		active?: number;
		count?: number;
		top?: number;
	}

	let { query, id, onpick, active = $bindable(0), count = $bindable(0), top }: Props = $props();

	let results = $state.raw<Profile[]>([]);
	let loading = $state(false);
	let seq = 0;

	$effect(() => {
		const q = query;
		const mine = ++seq;
		loading = true;
		const timer = setTimeout(async () => {
			let found: Profile[] = [];
			try {
				found = await suggestUsers(q);
			} catch (e) {
				console.warn('montada: mention search failed', e);
			}
			if (mine !== seq) return;
			results = found;
			active = 0;
			loading = false;
		}, 150);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		count = results.length;
	});

	export function move(delta: number): void {
		if (!results.length) return;
		active = (active + delta + results.length) % results.length;
	}

	export function choose(): boolean {
		const p = results[active];
		if (!p) return false;
		onpick(p.shortname);
		return true;
	}
</script>

{#if results.length}
	<ul
		{id}
		role="listbox"
		aria-label={$_('post.mention_suggestions')}
		aria-busy={loading}
		class={[
			'absolute start-0 z-50 max-h-64 w-72 max-w-full overflow-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md',
			top === undefined && 'top-full mt-1'
		]}
		style:top={top === undefined ? undefined : `${top}px`}
	>
		{#each results as p, i (p.shortname)}
			<li
				id="{id}-{i}"
				role="option"
				aria-selected={i === active}
				class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground"
				onmousedown={(e) => {
					e.preventDefault();
					onpick(p.shortname);
				}}
				onmouseenter={() => (active = i)}
			>
				<Avatar user={p.shortname} profile={p} size="sm" />
				<span class="min-w-0 truncate font-medium"><bdi>{p.displayname || p.shortname}</bdi></span>
				<span class="ms-auto shrink-0 text-xs text-muted-foreground" dir="auto">@{p.shortname}</span
				>
			</li>
		{/each}
	</ul>
{/if}
